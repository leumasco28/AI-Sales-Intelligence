import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Campaign } from '@ai-sales/database';
import { DiscoveryProviderRegistry, CsvDiscoveryProvider, MockDiscoveryProvider } from '@ai-sales/integrations';
import {
  campaignLimitsSchema,
  searchConfigSchema,
  type CampaignLimits,
  type CreateDiscoveryRunInput,
  type SearchConfig,
} from '@ai-sales/shared';
import { enqueueDiscoveryRun, type DiscoveryJobData } from '@ai-sales/workflows';
import type { Queue } from 'bullmq';
import { BadRequestError, ConflictError, NotFoundError, ServiceUnavailableError } from '../../lib/errors.js';

export type DiscoveryDb = Pick<FastifyInstance, 'prisma'>;
export type DiscoveryQueue = Queue<DiscoveryJobData> | null;

/**
 * Reglas puras de la Discovery API: se prueban unitariamente sin base de datos.
 * Las campañas archivadas, pausadas o en borrador no pueden ejecutar discovery.
 */
export function assertCampaignRunnable(campaign: Pick<Campaign, 'status'>): void {
  switch (campaign.status) {
    case 'READY':
    case 'RUNNING':
      return;
    case 'DRAFT':
      throw new ConflictError('La campaña debe estar en estado READY para ejecutar discovery', 'CAMPAIGN_NOT_READY');
    case 'PAUSED':
      throw new ConflictError('La campaña está pausada', 'CAMPAIGN_PAUSED');
    case 'COMPLETED':
      throw new ConflictError('La campaña está archivada o completada', 'CAMPAIGN_ARCHIVED');
    default:
      throw new ConflictError(`Estado de campaña desconocido: ${campaign.status}`, 'INVALID_CAMPAIGN_STATUS');
  }
}

/** Valida `searchConfig`/`limits` persistidos (objetos independientes). */
export function parseCampaignConfig(campaign: Pick<Campaign, 'searchConfig' | 'limits'>): {
  searchConfig: SearchConfig;
  limits: CampaignLimits;
} {
  const searchConfig = searchConfigSchema.safeParse(campaign.searchConfig ?? {});
  if (!searchConfig.success) {
    throw new BadRequestError('La configuración de búsqueda de la campaña es inválida', searchConfig.error.flatten());
  }
  const limits = campaignLimitsSchema.safeParse(campaign.limits ?? {});
  if (!limits.success) {
    throw new BadRequestError('Los límites de la campaña son inválidos', limits.error.flatten());
  }
  return { searchConfig: searchConfig.data, limits: limits.data };
}

/**
 * Resuelve los proveedores a ejecutar y valida que estén habilitados.
 * Los externos solo existen si se configuraron; `csv` requiere contenido CSV.
 */
export function resolveProviders(
  requested: string[] | undefined,
  searchConfig: SearchConfig,
  csv: string | undefined,
): string[] {
  const registry = new DiscoveryProviderRegistry()
    .register(new MockDiscoveryProvider())
    .register(new CsvDiscoveryProvider(csv ?? ''));

  const ids = requested ?? searchConfig.providers;
  if (ids.includes('csv') && !csv) {
    throw new BadRequestError('El proveedor csv requiere el contenido CSV');
  }

  const { selected, unknown } = registry.select(ids);
  if (unknown.length > 0 || selected.length !== new Set(ids).size) {
    throw new ConflictError(
      `Proveedor(es) no habilitado(s): ${unknown.join(', ') || ids.join(', ')}`,
      'PROVIDER_NOT_CONFIGURED',
    );
  }
  return selected.map((provider) => provider.id);
}

export async function createDiscoveryRun(
  app: DiscoveryDb,
  queue: DiscoveryQueue,
  organizationId: string,
  campaignId: string,
  input: CreateDiscoveryRunInput,
  createdBy: string,
  headerIdempotencyKey?: string,
): Promise<{ run: { id: string; status: string }; replayed: boolean }> {
  const campaign = await app.prisma.campaign.findFirst({ where: { id: campaignId, organizationId } });
  if (!campaign) throw new NotFoundError('Campaña no encontrada');

  assertCampaignRunnable(campaign);
  const { searchConfig, limits } = parseCampaignConfig(campaign);
  const providers = resolveProviders(input.providers, searchConfig, input.csv);

  const [runs, prospects] = await Promise.all([
    app.prisma.discoveryRun.count({ where: { campaignId } }),
    app.prisma.campaignProspect.count({ where: { campaignId } }),
  ]);
  if (runs >= limits.maxDiscoveryRuns) {
    throw new ConflictError(
      `Límite de ejecuciones alcanzado (${limits.maxDiscoveryRuns})`,
      'CAMPAIGN_LIMIT_EXCEEDED',
    );
  }
  if (prospects >= limits.maxProspects) {
    throw new ConflictError(`Límite de prospectos alcanzado (${limits.maxProspects})`, 'CAMPAIGN_LIMIT_EXCEEDED');
  }

  const idempotencyKey = input.idempotencyKey ?? headerIdempotencyKey ?? randomUUID();

  const existing = await app.prisma.discoveryRun.findUnique({
    where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
    select: { id: true, status: true },
  });
  if (existing) {
    return { run: existing, replayed: true };
  }

  const query = {
    industries: campaign.targetIndustries,
    locations: campaign.targetLocations,
    keywords: searchConfig.keywords,
    limit: Math.min(searchConfig.maxResultsPerProvider, limits.maxCandidatesPerRun),
  };

  const run = await app.prisma.discoveryRun.create({
    data: {
      organizationId,
      campaignId,
      idempotencyKey,
      providers,
      query: JSON.parse(JSON.stringify(query)) as object,
      inputCsv: input.csv ?? null,
      createdBy,
    },
  });

  await app.prisma.activity.create({
    data: {
      organizationId,
      userId: createdBy,
      activityType: 'DISCOVERY_RUN_CREATED',
      description: `Ejecución de discovery creada para la campaña "${campaign.name}"`,
      metadata: { discoveryRunId: run.id, campaignId, providers },
    },
  });

  if (!queue) {
    await app.prisma.discoveryRun.update({
      where: { id: run.id },
      data: { status: 'FAILED', errorMessage: 'QUEUE_UNAVAILABLE', finishedAt: new Date() },
    });
    throw new ServiceUnavailableError('La cola de trabajos no está disponible (Redis no configurado)');
  }

  try {
    const jobId = await enqueueDiscoveryRun(queue, { organizationId, campaignId, discoveryRunId: run.id });
    await app.prisma.discoveryRun.update({ where: { id: run.id }, data: { bullJobId: jobId } });
  } catch {
    await app.prisma.discoveryRun.update({
      where: { id: run.id },
      data: { status: 'FAILED', errorMessage: 'QUEUE_UNAVAILABLE', finishedAt: new Date() },
    });
    throw new ServiceUnavailableError('No fue posible encolar la ejecución');
  }

  return { run: { id: run.id, status: run.status }, replayed: false };
}

/**
 * Cancela una ejecución.
 * - PENDING: se retira el job de la cola (si existe) y queda CANCELLED.
 * - RUNNING: se marca `cancelRequestedAt`; el worker la detecta entre operaciones.
 * - Terminada: no hay cancelación retroactiva.
 */
export async function cancelDiscoveryRun(
  app: DiscoveryDb,
  queue: DiscoveryQueue,
  organizationId: string,
  runId: string,
  userId: string,
): Promise<{ status: string; cancelRequested: boolean }> {
  const run = await app.prisma.discoveryRun.findFirst({ where: { id: runId, organizationId } });
  if (!run) throw new NotFoundError('Ejecución no encontrada');

  const terminal = ['SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'];
  if (terminal.includes(run.status)) {
    throw new ConflictError(`La ejecución ya terminó (${run.status})`, 'RUN_NOT_TERMINABLE');
  }

  // El estado de la base puede ir por detrás de la cola (el worker ya lo tomó):
  // se consulta el estado REAL del job antes de decidir.
  let jobIsRemovable = false;
  const job = run.bullJobId && queue ? await queue.getJob(run.bullJobId) : undefined;
  if (run.status === 'PENDING' && job) {
    const state = await job.getState();
    jobIsRemovable = state === 'waiting' || state === 'delayed';
  }

  let removedFromQueue = false;
  if (run.status === 'PENDING' && job && jobIsRemovable) {
    try {
      await job.remove();
      removedFromQueue = true;
    } catch {
      // Otra instancia lo tomó entre la consulta y la eliminación:
      // se degrada a cancelación cooperativa en vez de fallar con 500.
      jobIsRemovable = false;
    }
  }

  if (removedFromQueue) {
    await app.prisma.discoveryRun.update({
      where: { id: run.id },
      data: { status: 'CANCELLED', finishedAt: new Date(), cancelRequestedAt: new Date() },
    });
  } else {
    // Job activo o no removible: el worker detecta cancelRequestedAt entre operaciones.
    await app.prisma.discoveryRun.update({
      where: { id: run.id },
      data: { cancelRequestedAt: run.cancelRequestedAt ?? new Date() },
    });
  }

  await app.prisma.activity.create({
    data: {
      organizationId,
      userId,
      activityType: 'DISCOVERY_RUN_CANCELLED',
      description: removedFromQueue
        ? 'Ejecución de discovery cancelada antes de procesarse'
        : 'Cancelación solicitada para la ejecución de discovery',
      metadata: { discoveryRunId: run.id, beforeStatus: run.status, removedFromQueue },
    },
  });

  return {
    status: removedFromQueue ? 'CANCELLED' : run.status === 'PENDING' ? 'RUNNING' : run.status,
    cancelRequested: true,
  };
}