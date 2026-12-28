import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  DISCOVERY_JOB,
  DISCOVERY_JOB_OPTIONS,
  DISCOVERY_QUEUE,
  createRedisConnection,
} from '@ai-sales/workflows';

/**
 * Pruebas reales de BullMQ contra Redis (Memurai en Windows).
 * Si Redis no está disponible se OMITEN con el motivo; nunca se usan mocks
 * para declararlas exitosas.
 */
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

async function redisAvailable(): Promise<boolean> {
  // Cliente dedicado: espera la conexión antes de hacer ping.
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 2_000, lazyConnect: true });
  try {
    await connection.connect();
    return (await connection.ping()) === 'PONG';
  } catch {
    return false;
  } finally {
    connection.disconnect();
  }
}

const up = await redisAvailable();
const skip = 'Redis no disponible: se requiere un servidor Redis en REDIS_URL';

function queueTest(name: string, fn: () => Promise<void>): void {
  if (!up) {
    test(name, { skip }, () => {});
    return;
  }
  test(name, fn);
}

function uniqueKey(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

queueTest('encola, procesa y completa un trabajo real', async () => {
  const queueName = `${DISCOVERY_QUEUE}-test-${uniqueKey('q')}`;
  const connection = createRedisConnection(redisUrl, 'worker');
  const producerConnection = createRedisConnection(redisUrl, 'producer');
  const queue = new Queue(queueName, { connection: producerConnection });
  const processed: string[] = [];

  const worker = new Worker(
    queueName,
    async (job) => {
      processed.push(job.data.discoveryRunId as string);
      return 'ok';
    },
    { connection },
  );

  try {
    const job = await queue.add(DISCOVERY_JOB, { discoveryRunId: 'run-1' }, { jobId: 'run-1' });
    assert.equal(job.id, 'run-1');

    const completed = await waitFor(() => processed.length === 1, 15_000);
    assert.equal(completed, true);
    assert.deepEqual(processed, ['run-1']);
  } finally {
    await worker.close();
    connection.disconnect();
    await queue.obliterate({ force: true }).catch(() => {});
    await queue.close();
    producerConnection.disconnect();
    connection.disconnect();
  }
});

queueTest('jobId evita ejecuciones duplicadas (idempotencia de cola)', async () => {
  const queueName = `${DISCOVERY_QUEUE}-test-${uniqueKey('idem')}`;
  const producerConnection = createRedisConnection(redisUrl, 'producer');
  const queue = new Queue(queueName, { connection: producerConnection });

  try {
    const first = await queue.add(DISCOVERY_JOB, { discoveryRunId: 'run-x' }, { jobId: 'run-x' });
    const second = await queue.add(DISCOVERY_JOB, { discoveryRunId: 'run-x' }, { jobId: 'run-x' });
    assert.equal(first.id, second.id);
    assert.equal(await queue.count(), 1, 'BullMQ no debe crear un segundo trabajo con el mismo jobId');
  } finally {
    await queue.obliterate({ force: true }).catch(() => {});
    await queue.close();
    producerConnection.disconnect();
  }
});

queueTest('un trabajo que falla se reintenta con backoff y termina fallido', async () => {
  const queueName = `${DISCOVERY_QUEUE}-test-${uniqueKey('retry')}`;
  const connection = createRedisConnection(redisUrl, 'worker');
  const producerConnection = createRedisConnection(redisUrl, 'producer');
  const queue = new Queue(queueName, { connection: producerConnection });
  let attempts = 0;

  const worker = new Worker(
    queueName,
    async () => {
      attempts += 1;
      throw new Error('fallo recuperable simulado');
    },
    { connection },
  );

  try {
    const job = await queue.add(
      DISCOVERY_JOB,
      { discoveryRunId: 'run-retry' },
      { jobId: 'run-retry', attempts: 2, backoff: { type: 'fixed', delay: 100 } },
    );
    const failed = await new Promise<boolean>((resolve) => {
      worker.on('failed', (failedJob) => {
        if (failedJob && failedJob.id === job.id && failedJob.attemptsMade >= 2) resolve(true);
      });
      setTimeout(() => resolve(false), 20_000);
    });

    assert.equal(failed, true);
    assert.equal(attempts, 2, 'debe intentarse exactamente dos veces');
    const stored = await queue.getJob('run-retry');
    assert.equal(await stored?.getState(), 'failed');
  } finally {
    await worker.close();
    await queue.obliterate({ force: true }).catch(() => {});
    await queue.close();
    producerConnection.disconnect();
    connection.disconnect();
  }
});

queueTest('las opciones por defecto del proyecto configuran 3 intentos con backoff exponencial', async () => {
  assert.equal(DISCOVERY_JOB_OPTIONS.attempts, 3);
  assert.deepEqual(DISCOVERY_JOB_OPTIONS.backoff, { type: 'exponential', delay: 5_000 });
});

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return predicate();
}
