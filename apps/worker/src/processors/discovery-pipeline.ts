import { buildDedupeKey, normalizeCompanyName } from '@ai-sales/shared';
import type { NormalizedCompany } from '@ai-sales/integrations';

/**
 * Lógica pura del procesamiento de Discovery.
 * Sin base de datos ni red: se prueba unitariamente y el procesador la aplica.
 */

export interface ExistingProspect {
  id: string;
  dedupeKey: string;
  domain: string | null;
  normalizedName: string;
}

export type CandidateAction = 'create' | 'duplicate' | 'possible-duplicate';

export interface CandidateDecision {
  candidate: NormalizedCompany;
  dedupeKey: string;
  action: CandidateAction;
  matchedProspectId: string | null;
  /** Nota para la revisión humana; nunca implica fusión automática. */
  reviewNote: string | null;
}

/** Clave de deduplicación de un candidato (misma regla aprobada en todo el sistema). */
export function candidateDedupeKey(candidate: NormalizedCompany): string {
  return buildDedupeKey({
    companyName: candidate.companyName,
    domain: candidate.domain,
    city: candidate.city,
    country: candidate.country,
  });
}

/**
 * Decide qué hacer con un candidato frente a los prospectos existentes.
 * - Misma dedupeKey: duplicado (solo se enriquece).
 * - Sin dominio pero mismo nombre normalizado: posible duplicado; se marca para
 *   revisión y NO se fusiona.
 * - Resto: se crea.
 */
export function decideCandidate(
  candidate: NormalizedCompany,
  byDedupeKey: ReadonlyMap<string, ExistingProspect>,
  byNormalizedName: ReadonlyMap<string, ExistingProspect>,
): CandidateDecision {
  const dedupeKey = candidateDedupeKey(candidate);

  const exact = byDedupeKey.get(dedupeKey);
  if (exact) {
    return { candidate, dedupeKey, action: 'duplicate', matchedProspectId: exact.id, reviewNote: null };
  }

  if (!candidate.domain) {
    const byName = byNormalizedName.get(normalizeCompanyName(candidate.companyName));
    if (byName) {
      return {
        candidate,
        dedupeKey,
        action: 'possible-duplicate',
        matchedProspectId: byName.id,
        reviewNote: `Coincide por nombre con ${byName.id} (sin dominio). Revisar manualmente; no se fusiona.`,
      };
    }
  }

  return { candidate, dedupeKey, action: 'create', matchedProspectId: null, reviewNote: null };
}

/**
 * Descarta candidatos que contengan algún término excluido en nombre, sector o
 * descripción (comparación normalizada, sin acentos). Los términos vienen de la
 * configuración de la campaña; el contenido del proveedor es texto no confiable.
 */
export function filterExcluded(
  candidates: NormalizedCompany[],
  excludedKeywords: readonly string[],
): { kept: NormalizedCompany[]; excluded: number } {
  const terms = excludedKeywords.map((term) => normalizeCompanyName(term)).filter(Boolean);
  if (terms.length === 0) return { kept: candidates, excluded: 0 };

  const kept: NormalizedCompany[] = [];
  let excluded = 0;
  for (const candidate of candidates) {
    const haystack = normalizeCompanyName(
      [candidate.companyName, candidate.industry ?? '', candidate.description ?? ''].join(' '),
    );
    if (terms.some((term) => haystack.includes(term))) {
      excluded += 1;
      continue;
    }
    kept.push(candidate);
  }
  return { kept, excluded };
}

/** Deduplica el lote conservando la primera aparición de cada clave. */
export function dedupeBatch(candidates: NormalizedCompany[]): {
  unique: NormalizedCompany[];
  duplicatedInBatch: number;
} {
  const seen = new Set<string>();
  const unique: NormalizedCompany[] = [];
  let duplicatedInBatch = 0;

  for (const candidate of candidates) {
    const key = candidateDedupeKey(candidate);
    if (seen.has(key)) {
      duplicatedInBatch += 1;
      continue;
    }
    seen.add(key);
    unique.push(candidate);
  }

  return { unique, duplicatedInBatch };
}

export interface LimitInput {
  maxResultsPerProvider: number;
  maxCandidatesPerRun: number;
  maxProspects: number;
  currentProspects: number;
}

/** Límite efectivo de candidatos: nunca negativo. */
export function computeEffectiveLimit(input: LimitInput): number {
  const remaining = input.maxProspects - input.currentProspects;
  return Math.max(0, Math.min(input.maxResultsPerProvider, input.maxCandidatesPerRun, remaining));
}

/** Clave de idempotencia de una fuente: proveedor + URL normalizada (máx. 300). */
export function buildSourceKey(providerId: string, sourceUrl: string | null): string | null {
  if (!sourceUrl) return null;
  return `${providerId}:${sourceUrl.trim()}`.slice(0, 300);
}

export interface DiscoveryMeta {
  sources?: Array<{ providerId: string; url: string | null; retrievedAt: string }>;
  [key: string]: unknown;
}

/**
 * Combina la metadata original con la nueva fuente sin perder evidencias previas.
 * Los datos originales del proveedor se conservan siempre.
 */
export function mergeDiscoveryMeta(existing: unknown, incoming: DiscoveryMeta): DiscoveryMeta {
  const base: DiscoveryMeta =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? (existing as DiscoveryMeta)
      : {};

  const sources = [...(base.sources ?? [])];
  for (const source of incoming.sources ?? []) {
    const already = sources.some(
      (current) => current.providerId === source.providerId && current.url === source.url,
    );
    if (!already) sources.push(source);
  }

  return { ...base, ...incoming, sources };
}

export interface ProviderStat {
  providerId: string;
  found: number;
  durationMs: number;
  error?: string;
}

export type RunOutcome = 'SUCCEEDED' | 'PARTIAL' | 'FAILED';

/** Estado final derivado de las estadísticas por proveedor. */
export function aggregateRunOutcome(stats: ProviderStat[]): RunOutcome {
  if (stats.length === 0) return 'FAILED';
  const succeeded = stats.filter((stat) => !stat.error).length;
  if (succeeded === stats.length) return 'SUCCEEDED';
  if (succeeded > 0) return 'PARTIAL';
  return 'FAILED';
}

/** ¿El usuario solicitó cancelar la ejecución? */
export function isCancellationRequested(run: { cancelRequestedAt: Date | null }): boolean {
  return run.cancelRequestedAt !== null;
}

/** Promesa con límite de tiempo (evita que un proveedor cuelgue el worker). */
export async function withTimeout<T>(promise: Promise<T>, ms: number, label = 'operación'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Tiempo agotado en ${label} (${ms} ms)`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
