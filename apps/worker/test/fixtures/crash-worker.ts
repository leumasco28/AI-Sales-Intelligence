import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { prisma } from '@ai-sales/database';
import type { ResearchJobData } from '@ai-sales/workflows';

/**
 * Worker hijo usado por la prueba de terminación abrupta.
 *
 * Procesa un trabajo REAL de la cola `research` pero con un proveedor de fuentes
 * que se bloquea (señal `PROCESSING` por stdout) hasta que el proceso es matado.
 * Así se reproduce la muerte del worker a mitad del trabajo.
 *
 * Uso: tsx test/fixtures/crash-worker.ts <queueName> <researchRunId>
 */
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

const [queueName, researchRunId] = process.argv.slice(2);
if (!queueName || !researchRunId) {
  console.error('Faltan argumentos: <queueName> <researchRunId>');
  process.exit(2);
}

const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });

const worker = new Worker<ResearchJobData>(
  queueName,
  async (job) => {
    const run = await prisma.researchRun.findFirstOrThrow({
      where: { id: job.data.researchRunId, organizationId: job.data.organizationId },
      include: { prospect: true },
    });

    // La ejecución pasa a RUNNING y luego se "cuelga" (simula un trabajo largo).
    await prisma.researchRun.update({
      where: { id: run.id },
      data: { status: 'RUNNING', startedAt: new Date(), attempts: { increment: 1 } },
    });
    console.log('PROCESSING');

    // Nunca resuelve: el proceso será matado con SIGKILL.
    await new Promise(() => {});
  },
  { connection, concurrency: 1, lockDuration: 5_000, stalledInterval: 1_000, maxStalledCount: 5 },
);

worker.on('error', (error) => console.error('worker error', error.message));

process.on('SIGTERM', () => void worker.close().then(() => process.exit(0)));
