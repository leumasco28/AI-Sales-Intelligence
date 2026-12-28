import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { JOBS, QUEUES } from './jobs/types.js';
import { processRunAgent } from './processors/agent-run.js';

/**
 * Worker de colas. Requiere Redis (`docker compose up -d`).
 * Las tareas de IA corren aquí, nunca en el hilo de la API.
 */
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });

const worker = new Worker(
  QUEUES.AGENT_RUNS,
  async (job) => {
    if (job.name === JOBS.RUN_AGENT) {
      await processRunAgent(job);
      return;
    }
    throw new Error(`Trabajo no soportado: ${job.name}`);
  },
  { connection, concurrency: 2 },
);

worker.on('completed', (job) => {
  console.log(`[worker] completado ${job.id} (${job.name})`);
});

worker.on('failed', (job, error) => {
  console.error(`[worker] falló ${job?.id ?? '?'} (${job?.name ?? '?'}): ${error.message}`);
});

const shutdown = async (): Promise<void> => {
  await worker.close();
  connection.disconnect();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

console.log(`[worker] escuchando la cola "${QUEUES.AGENT_RUNS}" en ${redisUrl}`);
