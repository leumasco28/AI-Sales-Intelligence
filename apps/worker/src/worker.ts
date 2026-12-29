import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import {
  DISCOVERY_JOB,
  DISCOVERY_QUEUE,
  RESEARCH_JOB,
  RESEARCH_QUEUE,
  createRedisConnection,
  type DiscoveryJobData,
  type ResearchJobData,
} from '@ai-sales/workflows';
import { JOBS, QUEUES } from './jobs/types.js';
import { processRunAgent } from './processors/agent-run.js';
import { processDiscoveryRun } from './processors/discovery-run.js';
import { processResearchRun } from './processors/research-run.js';

/**
 * Worker de colas. Requiere Redis (`docker compose up -d`).
 * Las tareas largas (IA y Discovery) corren aquí, nunca en el hilo de la API.
 */

// Carga el .env del monorepo buscando hacia arriba desde el directorio actual.
function loadDotEnv(): void {
  let dir = process.cwd();
  for (let depth = 0; depth < 5; depth += 1) {
    const candidate = resolve(dir, '.env');
    if (existsSync(candidate)) {
      loadEnv({ path: candidate });
      return;
    }
    const parent = dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}

loadDotEnv();

/**
 * Validación del entorno al arrancar: el worker falla con un mensaje claro si
 * falta una variable esencial (nunca arranca a medias).
 */
function requireEnv(): { redisUrl: string } {
  const problems: string[] = [];
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    problems.push('DATABASE_URL (cadena de conexión de PostgreSQL)');
  } else if (!/^postgres(ql)?:\/\//.test(databaseUrl)) {
    problems.push('DATABASE_URL debe ser una URL de PostgreSQL');
  }

  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    problems.push('REDIS_URL (cadena de conexión de Redis)');
  } else if (!/^rediss?:\/\//.test(redisUrl)) {
    problems.push('REDIS_URL debe ser una URL de Redis');
  }

  if (problems.length > 0) {
    console.error(`[worker] Configuración incompleta: falta o es inválida ${problems.join(', ')}.`);
    console.error('[worker] Revise .env (ver .env.example) antes de iniciar el worker.');
    process.exit(1);
  }

  return { redisUrl: redisUrl as string };
}

const { redisUrl } = requireEnv();

// Cada Worker usa su propia conexión (requisito de las conexiones bloqueantes de BullMQ).
const agentConnection = new Redis(redisUrl, { maxRetriesPerRequest: null });
const discoveryConnection = createRedisConnection(redisUrl, 'worker');
const researchConnection = createRedisConnection(redisUrl, 'worker');

const agentWorker = new Worker(
  QUEUES.AGENT_RUNS,
  async (job) => {
    if (job.name === JOBS.RUN_AGENT) {
      await processRunAgent(job);
      return;
    }
    throw new Error(`Trabajo no soportado: ${job.name}`);
  },
  { connection: agentConnection, concurrency: 2 },
);

const discoveryWorker = new Worker<DiscoveryJobData>(
  DISCOVERY_QUEUE,
  async (job) => {
    if (job.name !== DISCOVERY_JOB) {
      throw new Error(`Trabajo no soportado: ${job.name}`);
    }
    await processDiscoveryRun(job);
  },
  {
    connection: discoveryConnection,
    concurrency: 1,
    // Un run puede tardar más que el lock por defecto (30 s): se renueva y,
    // si el worker muere, BullMQ lo marca stalled y lo reintenta.
    lockDuration: 120_000,
    stalledInterval: 30_000,
    maxStalledCount: 2,
  },
);

const researchWorker = new Worker<ResearchJobData>(
  RESEARCH_QUEUE,
  async (job) => {
    if (job.name !== RESEARCH_JOB) {
      throw new Error(`Trabajo no soportado: ${job.name}`);
    }
    await processResearchRun(job);
  },
  {
    connection: researchConnection,
    concurrency: 1,
    // Mismo criterio que Discovery: lock renovable y recuperación de trabajos stalled
    // tras un reinicio del worker.
    lockDuration: 120_000,
    stalledInterval: 30_000,
    maxStalledCount: 2,
  },
);

for (const worker of [agentWorker, discoveryWorker, researchWorker]) {
  worker.on('completed', (job) => {
    console.log(`[worker] completado ${job.id} (${job.name})`);
  });
  worker.on('failed', (job, error) => {
    console.error(`[worker] falló ${job?.id ?? '?'} (${job?.name ?? '?'}): ${error.message}`);
  });
  worker.on('stalled', (jobId) => {
    console.warn(`[worker] trabajo stalled detectado: ${jobId}`);
  });
}

/**
 * Cierre ordenado: deja de aceptar trabajos, espera a los activos y desconecta.
 * Con tiempo límite para que una parada nunca quede colgada (los trabajos en
 * curso quedan reservados y BullMQ los recupera como stalled al reiniciar).
 */
const shutdown = async (signal: string): Promise<void> => {
  console.log(`[worker] ${signal} recibido: cerrando ordenadamente…`);
  const timeout = new Promise<void>((done) => setTimeout(done, 15_000));
  try {
    await Promise.race([
      Promise.all([agentWorker.close(), discoveryWorker.close(), researchWorker.close()]),
      timeout,
    ]);
  } catch (error) {
    console.error(`[worker] error al cerrar: ${error instanceof Error ? error.message : 'desconocido'}`);
  } finally {
    agentConnection.disconnect();
    discoveryConnection.disconnect();
    researchConnection.disconnect();
    process.exit(0);
  }
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

console.log(
  `[worker] escuchando las colas "${QUEUES.AGENT_RUNS}", "${DISCOVERY_QUEUE}" y "${RESEARCH_QUEUE}" en ${redisUrl}`,
);
