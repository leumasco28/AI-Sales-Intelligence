import type { Job } from 'bullmq';
import { prisma } from '@ai-sales/database';
import {
  CsvDiscoveryProvider,
  DiscoveryProviderRegistry,
  MockDiscoveryProvider,
  type DiscoveryQuery,
  type NormalizedCompany,
} from '@ai-sales/integrations';
import {
  campaignLimitsSchema,
  normalizeCompanyName,
  searchConfigSchema,
  type CampaignLimits,
  type SearchConfig,
} from '@ai-sales/shared';
import type { DiscoveryJobData } from '@ai-sales/workflows';
import {
  aggregateRunOutcome,
  buildSourceKey,
  candidateDedupeKey,
  computeEffectiveLimit,
  decideCandidate,
  dedupeBatch,
  filterExcluded,
  mergeDiscoveryMeta,
  withTimeout,
  type ExistingProspect,
  type ProviderStat,
} from './discovery-pipeline.js';

/**
 * Procesador de una ejecución de Discovery.
 *
 * Garantías:
 * - La organización se toma del registro persistido y se valida que campaña,
 *   ejecución y prospectos pertenezcan a ella; los ids del job no se confían.
 * - Un reintento no duplica prospectos, asociaciones, fuentes ni estadísticas:
 *   todo se apoya en claves únicas y upserts, y las estadísticas se escriben una vez.
 * - El contenido de CSV/proveedores es texto no confiable: se almacena como dato,
 *   nunca se interpreta ni ejecuta.
 */

const PROVIDER_TIMEOUT_MS = 60_000;
const CANCEL_CHECK_EVERY = 5;

/** Error que no debe reintentarse (configuración, límites, tenancy, estado). */
export class NonRetryableError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'NonRetryableError';
  }
}

interface RunCounters {
  foundCount: number;
  createdCount: number;
  enrichedCount: number;
  duplicateCount: number;
  invalidCount: number;
}

export async function processDiscoveryRun(job: Job<DiscoveryJobData>): Promise<void> {
  const { discoveryRunId, organizationId } = job.data;

  const run = await prisma.discoveryRun.findFirst({
    where: { id: discoveryRunId, organizationId },
    include: { campaign: true },
  });
  if (!run) {
    throw new NonRetryableError('Ejecución no encontrada para la organización', 'DISCOVERY_RUN_NOT_FOUND');
  }

  // Idempotencia: una ejecución ya cerrada no se reprocesa.
  if (['SUCCEEDED', 'PARTIAL', 'CANCELLED'].includes(run.status)) return;

  if (run.cancelRequestedAt) {
    await closeRun(run.id, 'CANCELLED', null, [], emptyCounters());
    return;
  }

  // La campaña debe pertenecer a la misma organización que la ejecución.
  if (run.campaign.organizationId !== run.organizationId) {
    throw new NonRetryableError('La campaña no pertenece a la organización de la ejecución', 'CAMPAIGN_ORGANIZATION_MISMATCH');
  }

  switch (run.campaign.status) {
    case 'READY':
    case 'RUNNING':
      break;
    case 'DRAFT':
      throw new NonRetryableError('La campaña aún no está lista para ejecutarse', 'CAMPAIGN_NOT_READY');
    case 'PAUSED':
      throw new NonRetryableError('La campaña está pausada', 'CAMPAIGN_PAUSED');
    case 'COMPLETED':
      throw new NonRetryableError('La campaña está archivada o completada', 'CAMPAIGN_ARCHIVED');
    default:
      throw new NonRetryableError(`Estado de campaña desconocido: ${run.campaign.status}`, 'INVALID_CAMPAIGN_STATUS');
  }

  const searchConfigResult = searchConfigSchema.safeParse(run.campaign.searchConfig ?? {});
  if (!searchConfigResult.success) {
    throw new NonRetryableError('La configuración de búsqueda de la campaña es inválida', 'INVALID_SEARCH_CONFIG');
  }
  const limitsResult = campaignLimitsSchema.safeParse(run.campaign.limits ?? {});
  if (!limitsResult.success) {
    throw new NonRetryableError('Los límites de la campaña son inválidos', 'INVALID_CAMPAIGN_LIMITS');
  }

  const searchConfig: SearchConfig = searchConfigResult.data;
  const limits: CampaignLimits = limitsResult.data;

  // Límites de consumo antes de ejecutar proveedores.
  const [previousRuns, currentProspects] = await Promise.all([
    prisma.discoveryRun.count({ where: { campaignId: run.campaignId, id: { not: run.id } } }),
    prisma.campaignProspect.count({ where: { campaignId: run.campaignId } }),
  ]);

  if (previousRuns >= limits.maxDiscoveryRuns) {
    throw new NonRetryableError(
      `Límite de ejecuciones de la campaña alcanzado (${limits.maxDiscoveryRuns})`,
      'CAMPAIGN_LIMIT_EXCEEDED',
    );
  }

  const effectiveLimit = computeEffectiveLimit({
    maxResultsPerProvider: searchConfig.maxResultsPerProvider,
    maxCandidatesPerRun: limits.maxCandidatesPerRun,
    maxProspects: limits.maxProspects,
    currentProspects,
  });
  if (effectiveLimit === 0) {
    throw new NonRetryableError('Límite de prospectos de la campaña alcanzado', 'CAMPAIGN_LIMIT_EXCEEDED');
  }

  const registry = new DiscoveryProviderRegistry()
    .register(new MockDiscoveryProvider())
    .register(new CsvDiscoveryProvider(run.inputCsv ?? ''));

  const { selected, unknown } = registry.select(run.providers);
  if (selected.length === 0) {
    throw new NonRetryableError(
      `Ningún proveedor habilitado (${unknown.join(', ') || 'sin selección'})`,
      'PROVIDER_NOT_CONFIGURED',
    );
  }

  const query: DiscoveryQuery = {
    industries: run.campaign.targetIndustries,
    locations: parseLocations(run.campaign.targetLocations),
    customerProfile: searchConfig.includeCustomerProfile
      ? ((run.campaign.customerProfile as Record<string, unknown> | null) ?? undefined)
      : undefined,
    keywords: searchConfig.keywords,
    limit: effectiveLimit,
  };

  await prisma.discoveryRun.update({
    where: { id: run.id },
    data: {
      status: 'RUNNING',
      startedAt: run.startedAt ?? new Date(),
      attempts: { increment: 1 },
      query: toJson(query),
    },
  });

  const stats: ProviderStat[] = [];
  const candidates: NormalizedCompany[] = [];
  let cancelled = false;

  try {
    for (const provider of selected) {
      const fresh = await prisma.discoveryRun.findUnique({
        where: { id: run.id },
        select: { cancelRequestedAt: true },
      });
      if (fresh?.cancelRequestedAt) {
        cancelled = true;
        break;
      }

      const start = Date.now();
      try {
        const found = await withTimeout(provider.discover(query), PROVIDER_TIMEOUT_MS, provider.id);
        stats.push({ providerId: provider.id, found: found.length, durationMs: Date.now() - start });
        candidates.push(...found);
      } catch (error) {
        stats.push({
          providerId: provider.id,
          found: 0,
          durationMs: Date.now() - start,
          error: error instanceof Error ? error.message : 'Error desconocido',
        });
      }
    }

    const counters = emptyCounters();
    counters.foundCount = candidates.length;

    if (!cancelled && candidates.length > 0) {
      cancelled = await persistCandidates(
        run.id,
        run.campaignId,
        organizationId,
        candidates,
        effectiveLimit,
        searchConfig.excludedKeywords,
        counters,
      );
    }

    await closeRun(run.id, cancelled ? 'CANCELLED' : aggregateRunOutcome(stats), null, stats, counters);
  } catch (error) {
    const nonRetryable = error instanceof NonRetryableError;
    const attempts = job.opts.attempts ?? 1;
    const isLastAttempt = job.attemptsMade + 1 >= attempts;
    const message = error instanceof Error ? error.message.slice(0, 4000) : 'Error desconocido';

    await prisma.discoveryRun.update({
      where: { id: run.id },
      data: {
        status: nonRetryable || isLastAttempt ? 'FAILED' : 'RUNNING',
        errorMessage: message,
        providerStats: toJson(stats),
        finishedAt: nonRetryable || isLastAttempt ? new Date() : null,
      },
    });

    if (nonRetryable) job.discard();
    throw error;
  }
}

function emptyCounters(): RunCounters {
  return { foundCount: 0, createdCount: 0, enrichedCount: 0, duplicateCount: 0, invalidCount: 0 };
}

async function closeRun(
  id: string,
  status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED' | 'CANCELLED',
  errorMessage: string | null,
  stats: ProviderStat[],
  counters: RunCounters,
): Promise<void> {
  await prisma.discoveryRun.update({
    where: { id },
    data: {
      status,
      errorMessage,
      providerStats: toJson(stats),
      foundCount: counters.foundCount,
      createdCount: counters.createdCount,
      enrichedCount: counters.enrichedCount,
      duplicateCount: counters.duplicateCount,
      invalidCount: counters.invalidCount,
      finishedAt: new Date(),
    },
  });
}

/**
 * Persiste candidatos deduplicados con upserts idempotentes.
 * Devuelve true si se detectó cancelación durante el procesamiento.
 */
async function persistCandidates(
  runId: string,
  campaignId: string,
  organizationId: string,
  candidates: NormalizedCompany[],
  limit: number,
  excludedKeywords: string[],
  counters: RunCounters,
): Promise<boolean> {
  // Términos excluidos: se descartan antes de deduplicar y se cuentan como descartados.
  const { kept, excluded } = filterExcluded(candidates, excludedKeywords);
  counters.invalidCount += excluded;

  const { unique, duplicatedInBatch } = dedupeBatch(kept);
  counters.duplicateCount += duplicatedInBatch;

  const batch = unique.slice(0, limit);
  counters.duplicateCount += Math.max(0, unique.length - batch.length);

  const dedupeKeys = batch.map((candidate) => candidateDedupeKey(candidate));
  const normalizedNames = [...new Set(batch.map((candidate) => normalizeCompanyName(candidate.companyName)))];
  // Se consultan por clave Y por nombre normalizado: permite marcar posibles
  // duplicados (empresa sin dominio que ya existe con dominio) sin fusionarlos.
  const existing = await prisma.prospect.findMany({
    where: {
      organizationId,
      OR: [{ dedupeKey: { in: dedupeKeys } }, { normalizedName: { in: normalizedNames } }],
    },
    select: { id: true, dedupeKey: true, domain: true, normalizedName: true },
  });
  const byKey = new Map<string, ExistingProspect>(existing.map((row) => [row.dedupeKey, row]));
  const byName = new Map<string, ExistingProspect>(existing.map((row) => [row.normalizedName, row]));

  for (let index = 0; index < batch.length; index += 1) {
    if (index % CANCEL_CHECK_EVERY === 0) {
      const fresh = await prisma.discoveryRun.findUnique({
        where: { id: runId },
        select: { cancelRequestedAt: true },
      });
      if (fresh?.cancelRequestedAt) return true;
    }

    const candidate = batch[index] as NormalizedCompany;
    if (!candidate.companyName.trim()) {
      counters.invalidCount += 1;
      continue;
    }

    const decision = decideCandidate(candidate, byKey, byName);

    const outcome = await prisma.$transaction(async (tx) => {
      const current = await tx.prospect.findUnique({
        where: { organizationId_dedupeKey: { organizationId, dedupeKey: decision.dedupeKey } },
      });

      let prospectId: string;
      let enriched = false;

      if (current) {
        const meta = mergeDiscoveryMeta(current.discoveryMeta, {
          sources: [
            { providerId: candidate.providerId, url: candidate.sourceUrl, retrievedAt: candidate.retrievedAt },
          ],
        });
        const data = {
          companyName: current.companyName.trim() ? current.companyName : candidate.companyName,
          domain: current.domain ?? candidate.domain,
          website: current.website ?? candidate.website,
          industry: current.industry ?? candidate.industry,
          description: current.description ?? candidate.description,
          city: current.city ?? candidate.city,
          country: current.country || candidate.country || 'Colombia',
          discoveryMeta: toJson(meta),
        };
        enriched =
          data.companyName !== current.companyName ||
          data.domain !== current.domain ||
          data.website !== current.website ||
          data.industry !== current.industry ||
          data.description !== current.description ||
          data.city !== current.city;

        await tx.prospect.update({ where: { id: current.id }, data });
        prospectId = current.id;
      } else {
        const created = await tx.prospect.create({
          data: {
            organizationId,
            companyName: candidate.companyName,
            normalizedName: normalizeCompanyName(candidate.companyName),
            dedupeKey: decision.dedupeKey,
            domain: candidate.domain,
            website: candidate.website,
            industry: candidate.industry,
            description: candidate.description,
            city: candidate.city,
            country: candidate.country ?? 'Colombia',
            discoveryMeta: toJson({
              sources: [
                { providerId: candidate.providerId, url: candidate.sourceUrl, retrievedAt: candidate.retrievedAt },
              ],
            }),
          },
        });
        prospectId = created.id;
      }

      // Evidencia: idempotente por (prospect_id, source_key).
      const sourceKey = buildSourceKey(candidate.providerId, candidate.sourceUrl);
      if (sourceKey) {
        await tx.source.upsert({
          where: { prospectId_sourceKey: { prospectId, sourceKey } },
          create: {
            organizationId,
            prospectId,
            url: candidate.sourceUrl as string,
            providerId: candidate.providerId,
            sourceKey,
            title: candidate.companyName.slice(0, 300),
            sourceType: 'discovery',
            accessedAt: new Date(candidate.retrievedAt),
          },
          update: {},
        });
      }

      // Asociación idempotente: no se resetea la revisión existente.
      await tx.campaignProspect.upsert({
        where: { campaignId_prospectId: { campaignId, prospectId } },
        create: {
          campaignId,
          prospectId,
          sourceUrl: candidate.sourceUrl,
          retrievedAt: new Date(candidate.retrievedAt),
          discoveryProvider: candidate.providerId,
          discoveryRunId: runId,
          reviewStatus: 'PENDING',
          reviewNote: decision.reviewNote,
        },
        update: {
          sourceUrl: candidate.sourceUrl,
          retrievedAt: new Date(candidate.retrievedAt),
          discoveryProvider: candidate.providerId,
          discoveryRunId: runId,
        },
      });

      return { prospectId, created: !current, enriched };
    });

    if (outcome.created) counters.createdCount += 1;
    else if (outcome.enriched) counters.enrichedCount += 1;
    else counters.duplicateCount += 1;

    byKey.set(decision.dedupeKey, {
      id: outcome.prospectId,
      dedupeKey: decision.dedupeKey,
      domain: candidate.domain,
      normalizedName: normalizeCompanyName(candidate.companyName),
    });
  }

  return false;
}

function parseLocations(value: unknown): DiscoveryQuery['locations'] {
  if (!Array.isArray(value)) return undefined;
  const locations = value
    .filter((item): item is { country?: unknown; city?: unknown } => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      country: String(item.country ?? ''),
      city: item.city === undefined || item.city === null ? undefined : String(item.city),
    }))
    .filter((item) => item.country.length > 0);
  return locations.length > 0 ? locations : undefined;
}

function toJson(value: unknown) {
  return JSON.parse(JSON.stringify(value)) as object;
}
