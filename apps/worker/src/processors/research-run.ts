import type { Job } from 'bullmq';
import { prisma } from '@ai-sales/database';
import { createAiProvider, MockProvider } from '@ai-sales/ai-core';
import {
  createDefaultResearchRegistry,
  type ResearchSourceProvider,
} from '@ai-sales/integrations';
import { closeResearchRun } from '@ai-sales/database';
import { executeResearch, type ResearchJobData } from '@ai-sales/workflows';
import { researchConfigSchema } from '@ai-sales/shared';

/**
 * Worker de la cola `research` (Sprint 03, Fase 5).
 *
 * Reglas:
 * - La organización se toma del registro persistido (`ResearchRun`) y del job; nunca del
 *   cuerpo del cliente. Se valida la cadena ejecución → prospecto → organización → campaña.
 * - Un estado terminal no se reprocesa (idempotencia) ni se sobrescribe.
 * - Los errores definitivos se descartan (`job.discard()`); los recuperables se reintentan.
 * - La cancelación es cooperativa: el orquestador la comprueba entre operaciones.
 */

/** Error definitivo: no se debe reintentar. */
export class NonRetryableError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'NonRetryableError';
  }
}

const TERMINAL = ['SUCCEEDED', 'PARTIAL', 'CANCELLED'];

/** Política de reintentos documentada: 3 intentos con backoff exponencial (5 s). */
export const RESEARCH_ATTEMPTS = 3;

/** Marca el run como FAILED (solo tras validar organización), descarta el job y lanza. */
async function failRun(
  job: Job<ResearchJobData>,
  organizationId: string,
  runId: string,
  code: string,
  message: string,
): Promise<never> {
  await prisma.$transaction((tx) =>
    closeResearchRun(tx, {
      organizationId,
      runId,
      status: 'FAILED',
      errorMessage: `${code}: ${message}`.slice(0, 4000),
    }),
  );
  job.discard();
  throw new NonRetryableError(message, code);
}

export async function processResearchRun(job: Job<ResearchJobData>): Promise<void> {
  const { researchRunId, organizationId } = job.data;

  const run = await prisma.researchRun.findFirst({
    where: { id: researchRunId, organizationId },
    include: { prospect: true, campaign: true },
  });
  if (!run) {
    throw new NonRetryableError('Ejecución no encontrada para la organización', 'RESEARCH_RUN_NOT_FOUND');
  }

  // Idempotencia: ya terminó (o se canceló) → no se reprocesa.
  if (TERMINAL.includes(run.status)) return;

  // Validación de pertenencia (defensa en profundidad además del filtro anterior).
  if (run.prospect.organizationId !== run.organizationId) {
    throw new NonRetryableError('El prospecto no pertenece a la organización de la ejecución', 'PROSPECT_ORGANIZATION_MISMATCH');
  }
  if (run.campaign && run.campaign.organizationId !== run.organizationId) {
    throw new NonRetryableError('La campaña no pertenece a la organización de la ejecución', 'CAMPAIGN_ORGANIZATION_MISMATCH');
  }
  if (run.campaign && ['COMPLETED', 'PAUSED', 'DRAFT'].includes(run.campaign.status)) {
    // El run pertenece a la organización: se marca FAILED antes de descartar el job.
    await failRun(job, organizationId, run.id, 'CAMPAIGN_NOT_RUNNABLE', `La campaña no está disponible para investigación (${run.campaign.status})`);
  }

  // Cancelación pedida antes de empezar: no se procesa.
  if (run.cancelRequestedAt) {
    await prisma.$transaction((tx) =>
      closeResearchRun(tx, { organizationId, runId: run.id, status: 'CANCELLED' }),
    );
    return;
  }

  const config = researchConfigSchema.parse(run.config ?? {});
  // Perfil del negocio: el de la campaña si existe; si no, el primero de la organización.
  // (Se valida que la campaña pertenezca a la organización justo arriba.)
  // Si la organización no tiene perfiles, se continúa con un perfil neutro: la falta de
  // perfil no debe tumbar una investigación ni dejar el run en un estado inconsistente.
  const profile =
    (await prisma.businessProfile.findFirst({
      where: {
        organizationId,
        ...(run.campaignId ? { campaigns: { some: { id: run.campaignId } } } : {}),
      },
      select: { name: true, description: true, valueProposition: true },
    })) ??
    (await prisma.businessProfile.findFirst({
      where: { organizationId },
      select: { name: true, description: true, valueProposition: true },
    })) ?? { name: 'Perfil no configurado', description: null, valueProposition: null };

  const registry = createDefaultResearchRegistry({
    organizationId,
    prospect: {
      companyName: run.prospect.companyName,
      domain: run.prospect.domain,
      city: run.prospect.city,
      country: run.prospect.country,
      industry: run.prospect.industry,
    },
    config: { maxSources: config.maxSources, providers: config.providers },
    inputs: { notes: run.inputNotes ?? undefined, csv: run.inputCsv ?? undefined },
  });

  const { selected } = registry.select(run.providers.length > 0 ? run.providers : config.providers);
  const providers: ResearchSourceProvider[] = selected;
  if (providers.length === 0) {
    await failRun(job, organizationId, run.id, 'PROVIDER_NOT_CONFIGURED', 'Ningún proveedor habilitado');
  }

  const aiProvider =
    process.env.AI_PROVIDER && process.env.AI_PROVIDER !== 'mock'
      ? createAiProvider({
          provider: process.env.AI_PROVIDER as 'ollama' | 'openrouter' | 'freellmapi',
          model: process.env.AI_MODEL,
          baseUrl: process.env.OLLAMA_BASE_URL,
          apiKey: process.env.OPENROUTER_API_KEY,
        })
      : new MockProvider({ scenario: 'normal' });

  try {
    const result = await executeResearch({
      db: prisma,
      aiProvider,
      organizationId,
      researchRunId: run.id,
      prospectId: run.prospectId,
      businessProfile: {
        name: profile.name,
        description: profile.description,
        valueProposition: profile.valueProposition,
      },
      prospect: {
        companyName: run.prospect.companyName,
        domain: run.prospect.domain,
        city: run.prospect.city,
        country: run.prospect.country,
        industry: run.prospect.industry,
      },
      sourcesProviders: providers,
      inputs: { notes: run.inputNotes ?? undefined, csv: run.inputCsv ?? undefined },
      config,
      rawContentDays: 180,
    });

    if (result.status === 'FAILED') {
      throw new NonRetryableError('La investigación no pudo completarse', 'RESEARCH_FAILED');
    }
  } catch (error) {
    if (error instanceof NonRetryableError) {
      // Error definitivo: se marca y no se reintenta.
      await prisma.$transaction((tx) =>
        closeResearchRun(tx, {
          organizationId,
          runId: run.id,
          status: 'FAILED',
          errorMessage: `${error.code}: ${error.message}`.slice(0, 4000),
        }),
      );
      job.discard();
      throw error;
    }

    // Error recuperable: BullMQ reintenta con backoff. No se tocan resultados previos.
    const attempts = job.opts.attempts ?? RESEARCH_ATTEMPTS;
    const isLastAttempt = job.attemptsMade + 1 >= attempts;
    if (isLastAttempt) {
      await prisma.$transaction((tx) =>
        closeResearchRun(tx, {
          organizationId,
          runId: run.id,
          status: 'FAILED',
          errorMessage: (error instanceof Error ? error.message : 'Error desconocido').slice(0, 4000),
        }),
      );
    }
    throw error;
  }
}
