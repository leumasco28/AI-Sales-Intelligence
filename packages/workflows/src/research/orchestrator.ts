import { createHash } from 'node:crypto';
import {
  persistExtraction,
  upsertResearchReport,
  recordInvocation,
  sumInvocationUsage,
  findCachedInvocation,
  closeResearchRun,
  markResearchRunRunning,
  isCancellationRequested,
  upsertResearchSource,
  type ResearchDb,
  type ExtractionResultLike,
  type ResearchSourceLike,
} from '@ai-sales/database';
import type { AiProvider } from '@ai-sales/ai-core';
import {
  researchAgentInputSchema,
  runResearchAgentWithMeta,
  type ResearchAgentInput,
  type ResearchExtractionOutput,
} from '@ai-sales/agents';
import type { ResearchSourceProvider, ResearchContext } from '@ai-sales/integrations';

/**
 * Orquestación de una ejecución de investigación.
 *
 * Separación de responsabilidades (Fase 3):
 * - `agents`: razona y estructura la extracción (`extractResearchFindings`).
 * - `shared`: contratos Zod.
 * - `workflows` (este archivo): orquesta el proceso y decide qué persistir.
 * - `database`: persistencia, auditoría e historial.
 *
 * `agents` no importa `database` ni `workflows`: la dependencia va en un solo sentido.
 */

/**
 * Ejecuta el agente de investigación de `agents` (única implementación del razonamiento).
 * El contrato de entrada y salida es el canónico y ya está validado con Zod dentro del agente.
 */
export async function extractResearchFindings(
  aiProvider: AiProvider,
  agentInput: ResearchAgentInput,
): Promise<{
  output: ResearchExtractionOutput;
  meta: { provider: string | null; model: string | null; tokensInput: number | null; tokensOutput: number | null; totalTokens: number | null; usageAvailable: boolean };
}> {
  const parsedInput = researchAgentInputSchema.parse(agentInput);
  return runResearchAgentWithMeta(aiProvider, parsedInput);
}

/**
 * Orquestación de una ejecución de investigación (lógica de dominio pura respecto de HTTP/cola).
 *
 * Flujo: proveedores → fuentes normalizadas → extracción IA validada → persistencia idempotente
 * → informe → cierre. La cancelación se comprueba entre operaciones.
 *
 * Restricciones:
 * - Nunca cambia Prospect.status (D5).
 * - La IA propone; el humano verifica.
 * - Contenido externo tratado como dato no confiable.
 */

export interface ProviderStat {
  providerId: string;
  sources: number;
  durationMs: number;
  error?: string;
}

export interface ExecuteResearchInput {
  db: ResearchDb;
  aiProvider: AiProvider;
  organizationId: string;
  researchRunId: string;
  prospectId: string;
  businessProfile: { name: string; description: string | null; valueProposition: string | null };
  prospect: ResearchContext['prospect'];
  sourcesProviders: ResearchSourceProvider[];
  inputs: ResearchContext['inputs'];
  config: { maxSources: number; providers: string[]; aiEnabled?: boolean; focusAreas?: string[] };
  rawContentDays?: number;
}

export interface ExecuteResearchResult {
  status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED' | 'CANCELLED';
  sourcesSaved: number;
  findingsCreated: number;
  missingCount: number;
  providerStats: ProviderStat[];
}

const PROVIDER_TIMEOUT_MS = 60_000;

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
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

/** Hash estable de la entrada del modelo (para caché por organización). */
export function buildAiInputHash(input: unknown): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

export async function executeResearch(input: ExecuteResearchInput): Promise<ExecuteResearchResult> {
  const { db, organizationId, researchRunId } = input;

  const started = await db.$transaction((tx) => markResearchRunRunning(tx, organizationId, researchRunId));
  if (!started.started) {
    return { status: 'FAILED', sourcesSaved: 0, findingsCreated: 0, missingCount: 0, providerStats: [] };
  }

  const providerStats: ProviderStat[] = [];
  const collected: ResearchSourceLike[] = [];
  const context: ResearchContext = {
    organizationId,
    prospect: input.prospect,
    config: { maxSources: input.config.maxSources, providers: input.config.providers },
    inputs: input.inputs,
  };

  // 1. Recolección por proveedor (timeout + cancelación entre proveedores).
  for (const provider of input.sourcesProviders) {
    if (await db.$transaction((tx) => isCancellationRequested(tx, organizationId, researchRunId))) {
      const closed = await db.$transaction((tx) =>
        closeResearchRun(tx, { organizationId, runId: researchRunId, status: 'CANCELLED', providerStats }),
      );
      return { status: closed.status as 'CANCELLED', sourcesSaved: 0, findingsCreated: 0, missingCount: 0, providerStats };
    }

    const start = Date.now();
    try {
      const sources = await withTimeout(provider.collect(context), PROVIDER_TIMEOUT_MS, provider.id);
      providerStats.push({ providerId: provider.id, sources: sources.length, durationMs: Date.now() - start });
      collected.push(...sources);
    } catch (error) {
      providerStats.push({
        providerId: provider.id,
        sources: 0,
        durationMs: Date.now() - start,
        error: error instanceof Error ? error.message : 'Error desconocido',
      });
    }
  }

  // 2. Normalización: límite de fuentes y deduplicación por URL + hash de contenido.
  const seen = new Set<string>();
  const sources: ResearchSourceLike[] = [];
  for (const source of collected) {
    const hash = createHash('sha256').update(source.content).digest('hex');
    const key = `${source.url ?? 'note'}|${hash}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sources.push(source);
    if (sources.length >= input.config.maxSources) break;
  }

  // 3. Persistencia de fuentes y extracción.
  let sourcesSaved = 0;
  const sourceIds: string[] = [];
  const contentHashByIndex = new Map<number, string>();
  const sourceIdByIndex = new Map<number, string>();

  const persisted = await db.$transaction(async (tx) => {
    for (const source of sources) {
      const result = await upsertResearchSource(tx, {
        organizationId,
        prospectId: input.prospectId,
        source,
        rawContentDays: input.rawContentDays,
      });
      sourcesSaved += 1;
      sourceIds.push(result.source.id);
    }
    return sourceIds;
  });

  persisted.forEach((id, index) => {
    sourceIdByIndex.set(index, id);
    contentHashByIndex.set(index, createHash('sha256').update(sources[index]?.content ?? '').digest('hex'));
  });

  let findingsCreated = 0;
  let missingCount = 0;
  let extractionError: string | null = null;
  let summary = 'Sin extracción de IA: no hay fuentes.';
  let fit: { level: string; rationale: string } = { level: 'UNKNOWN', rationale: 'Sin fuentes.' };
  const missing: string[] = [];

  if (sources.length > 0 && (input.config.aiEnabled ?? true)) {
    const agentInput = {
      businessProfile: input.businessProfile,
      prospect: input.prospect,
      focusAreas: input.config.focusAreas ?? [],
      sources: sources.map((source, index) => ({ index, url: source.url, title: source.title, content: source.content })),
    };
    const inputHash = buildAiInputHash({ agent: 'RESEARCH', agentInput, provider: input.aiProvider.id, model: input.aiProvider.model });

    try {
      const cached = await db.$transaction((tx) => findCachedInvocation(tx, organizationId, inputHash, researchRunId));
      let output: ExtractionResultLike;
      let tokensInput: number | null = null;
      let tokensOutput: number | null = null;

      if (cached) {
        output = cached.outputJson as ExtractionResultLike;
      } else {
        // Razonamiento en `agents` (una sola implementación del agente).
        const extraction = await extractResearchFindings(input.aiProvider, agentInput as ResearchAgentInput);
        output = extraction.output as ExtractionResultLike;
        tokensInput = extraction.meta.tokensInput;
        tokensOutput = extraction.meta.tokensOutput;

        await db.$transaction((tx) =>
          recordInvocation(tx, {
            organizationId,
            researchRunId,
            provider: input.aiProvider.id,
            model: input.aiProvider.model,
            purpose: 'RESEARCH_EXTRACTION',
            inputHash,
            outputJson: output,
            status: 'SUCCEEDED',
            tokensInput,
            tokensOutput,
            durationMs: null,
            errorMessage: null,
          }),
        );
      }

      summary = output.summary;
      fit = output.fitAssessment;
      missing.push(...output.missing);

      const persistedFindings = await db.$transaction((tx) =>
        persistExtraction(tx, {
          organizationId,
          researchRunId,
          prospectId: input.prospectId,
          sourceIdByIndex: sourceIdByIndex,
          output,
          contentHashByIndex,
        }),
      );
      findingsCreated = persistedFindings.created;
      missingCount = persistedFindings.missing;
    } catch (error) {
      extractionError = error instanceof Error ? error.message : 'Error de extracción';
    }
  }

  // 4. Informe y cierre.
  const status: ExecuteResearchResult['status'] =
    providerStats.length > 0 && providerStats.every((stat) => stat.error)
      ? 'FAILED'
      : extractionError || providerStats.some((stat) => stat.error)
        ? 'PARTIAL'
        : 'SUCCEEDED';

  await db.$transaction(async (tx) => {
    await upsertResearchReport(tx, {
      organizationId,
      prospectId: input.prospectId,
      researchRunId,
      summary,
      fit: { level: fit.level, rationale: fit.rationale },
      potentialNeeds: [],
      uncertainties: extractionError ? [extractionError] : [],
      missingInfo: missing,
      confidence: null,
    });

    // Consumo real: solo llamadas al modelo (las recuperadas de caché no cuentan tokens).
    const usage = await sumInvocationUsage(tx, researchRunId);
    await tx.researchRun.update({
      where: { id: researchRunId },
      data: { aiCalls: usage.calls, tokensInput: usage.tokensInput, tokensOutput: usage.tokensOutput },
    });

    await closeResearchRun(tx, {
      organizationId,
      runId: researchRunId,
      status,
      errorMessage: extractionError,
      providerStats,
      sourcesCount: sourcesSaved,
      findingsCount: findingsCreated,
      missingCount,
    });
  });

  return { status, sourcesSaved, findingsCreated, missingCount, providerStats };
}
