import { Queue, type JobsOptions } from 'bullmq';
import { Redis } from 'ioredis';

/**
 * Definición única de la cola de Discovery (la comparten API y worker).
 * Ningún módulo debe declarar nombres propios: se importan de aquí.
 */

export const DISCOVERY_QUEUE = 'discovery';
export const DISCOVERY_JOB = 'discovery-run';

export interface DiscoveryJobData {
  organizationId: string;
  campaignId: string;
  discoveryRunId: string;
}

/** Opciones del trabajo: reintentos con backoff exponencial e idempotencia por jobId. */
export const DISCOVERY_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: 100,
  removeOnFail: 100,
} satisfies JobsOptions;

/**
 * Conexión Redis para BullMQ.
 * - worker: `maxRetriesPerRequest: null` (requisito de las conexiones bloqueantes).
 * - producer: falla rápido si Redis no responde (`enableOfflineQueue: false`).
 */
export function createRedisConnection(redisUrl: string, role: 'worker' | 'producer' = 'worker'): Redis {
  return new Redis(redisUrl, {
    maxRetriesPerRequest: role === 'worker' ? null : 1,
    enableOfflineQueue: role === 'worker',
  });
}

export function createDiscoveryQueue(redisUrl: string): Queue<DiscoveryJobData> {
  return new Queue<DiscoveryJobData>(DISCOVERY_QUEUE, {
    connection: createRedisConnection(redisUrl, 'producer'),
  });
}

/**
 * Encola una ejecución. `jobId = discoveryRunId` garantiza que BullMQ nunca
 * procese dos trabajos para la misma ejecución.
 */
export async function enqueueDiscoveryRun(
  queue: Queue<DiscoveryJobData>,
  data: DiscoveryJobData,
): Promise<string> {
  const job = await queue.add(DISCOVERY_JOB, data, {
    ...DISCOVERY_JOB_OPTIONS,
    jobId: data.discoveryRunId,
  });
  return job.id ?? data.discoveryRunId;
}
