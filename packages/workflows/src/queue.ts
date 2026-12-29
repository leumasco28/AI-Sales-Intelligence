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
 * - producer: `maxRetriesPerRequest: 1` y timeout de conexión corto para fallar
 *   rápido si Redis no responde, sin deshabilitar la cola offline (evita carreras
 *   durante el establecimiento de la conexión).
 */
export function createRedisConnection(redisUrl: string, role: 'worker' | 'producer' = 'worker'): Redis {
  return role === 'worker'
    ? new Redis(redisUrl, { maxRetriesPerRequest: null })
    : new Redis(redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 3_000 });
}

export function createDiscoveryQueue(redisUrl: string): Queue<DiscoveryJobData> {
  return new Queue<DiscoveryJobData>(DISCOVERY_QUEUE, {
    connection: createRedisConnection(redisUrl, 'producer'),
  });
}

// ---------------------------------------------------------------------------
// Research (Sprint 03): mismo patrón. El worker que la consume llega en la Fase 5.
// ---------------------------------------------------------------------------

export const RESEARCH_QUEUE = 'research';
export const RESEARCH_JOB = 'research-run';

export interface ResearchJobData {
  organizationId: string;
  researchRunId: string;
}

export function createResearchQueue(redisUrl: string): Queue<ResearchJobData> {
  return new Queue<ResearchJobData>(RESEARCH_QUEUE, {
    connection: createRedisConnection(redisUrl, 'producer'),
  });
}

/** Encola una ejecución; `jobId = researchRunId` evita ejecuciones duplicadas. */
export async function enqueueResearchRun(
  queue: Queue<ResearchJobData>,
  data: ResearchJobData,
): Promise<string> {
  const job = await queue.add(RESEARCH_JOB, data, {
    ...DISCOVERY_JOB_OPTIONS,
    jobId: data.researchRunId,
  });
  return job.id ?? data.researchRunId;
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
