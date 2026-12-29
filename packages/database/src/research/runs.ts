import { isResearchRunTerminal, type ResearchRunStatus } from '@ai-sales/shared';
import type { ResearchDb, ResearchTx } from './types.js';

/**
 * Ciclo de vida de ResearchRun.
 *
 * Garantías:
 * - La organización se valida en cada operación (ninguna escritura por id sin organización).
 * - El estado terminal se escribe una sola vez: `closeResearchRun` no sobrescribe un run
 *   ya terminado (evita estados finales contradictorios ante reintentos).
 * - La cancelación es cooperativa: la API marca `cancelRequestedAt` y el worker la detecta
 *   entre operaciones. El registro histórico nunca se elimina.
 */

export interface CreatePendingRunInput {
  organizationId: string;
  prospectId: string;
  campaignId?: string | null;
  idempotencyKey: string;
  providers: string[];
  config?: unknown;
  inputNotes?: string | null;
  inputCsv?: string | null;
  createdBy?: string | null;
}

export interface ResearchRunSummary {
  id: string;
  status: ResearchRunStatus;
  organizationId: string;
  prospectId: string;
  campaignId: string | null;
  createdAt: Date;
}

/** Crea el run en PENDING o devuelve el existente con la misma clave (idempotencia). */
export async function createPendingResearchRun(
  db: ResearchDb,
  input: CreatePendingRunInput,
): Promise<{ run: ResearchRunSummary; replayed: boolean }> {
  const existing = await db.researchRun.findUnique({
    where: { organizationId_idempotencyKey: { organizationId: input.organizationId, idempotencyKey: input.idempotencyKey } },
    select: { id: true, status: true, organizationId: true, prospectId: true, campaignId: true, createdAt: true },
  });
  if (existing) {
    return { run: { ...existing, status: existing.status as ResearchRunStatus }, replayed: true };
  }

  // El prospecto debe pertenecer a la organización (no se confía en el id del cuerpo).
  const prospect = await db.prospect.findFirst({
    where: { id: input.prospectId, organizationId: input.organizationId },
    select: { id: true },
  });
  if (!prospect) throw new Error('NOT_FOUND: prospecto no encontrado en la organización');

  if (input.campaignId) {
    // La campaña debe ser de la organización y contener al prospecto.
    const campaign = await db.campaign.findFirst({
      where: { id: input.campaignId, organizationId: input.organizationId },
      select: { id: true },
    });
    if (!campaign) throw new Error('NOT_FOUND: campaña no encontrada en la organización');

    const linked = await db.campaignProspect.findUnique({
      where: { campaignId_prospectId: { campaignId: input.campaignId, prospectId: input.prospectId } },
      select: { campaignId: true },
    });
    if (!linked) {
      throw new Error('CONFLICT: el prospecto no pertenece a la campaña indicada');
    }
  }

  const created = await db.researchRun.create({
    data: {
      organizationId: input.organizationId,
      prospectId: input.prospectId,
      campaignId: input.campaignId ?? null,
      idempotencyKey: input.idempotencyKey,
      providers: input.providers,
      config: (input.config ?? undefined) as object | undefined,
      inputNotes: input.inputNotes ?? null,
      inputCsv: input.inputCsv ?? null,
      createdBy: input.createdBy ?? null,
    },
    select: { id: true, status: true, organizationId: true, prospectId: true, campaignId: true, createdAt: true },
  });

  return { run: { ...created, status: created.status as ResearchRunStatus }, replayed: false };
}

/**
 * Reserva una ejecución verificando las cuotas de forma atómica.
 *
 * Seguridad ante concurrencia: se bloquea la fila de la organización
 * (`SELECT ... FOR UPDATE`) dentro de una transacción, de modo que dos solicitudes
 * simultáneas se evalúan en serie y no pueden superar la cuota.
 *
 * Cuotas independientes (no se reutilizan las de Discovery):
 * - `maxResearchRunsPerProspect`: por prospecto.
 * - `maxResearchRunsTotal`: global de la organización.
 */
export async function reserveResearchRunWithinQuota(
  db: ResearchDb,
  input: CreatePendingRunInput,
): Promise<{ run: ResearchRunSummary; replayed: boolean }> {
  return db.$transaction(async (tx) => {
    const existing = await tx.researchRun.findUnique({
      where: { organizationId_idempotencyKey: { organizationId: input.organizationId, idempotencyKey: input.idempotencyKey } },
      select: { id: true, status: true, organizationId: true, prospectId: true, campaignId: true, createdAt: true },
    });
    if (existing) {
      return { run: { ...existing, status: existing.status as ResearchRunStatus }, replayed: true };
    }

    const prospect = await tx.prospect.findFirst({
      where: { id: input.prospectId, organizationId: input.organizationId },
      select: { id: true },
    });
    if (!prospect) throw new Error('NOT_FOUND: prospecto no encontrado en la organización');

    // Bloqueo de la organización: serializa las comprobaciones de cuota.
    const quota = await tx.$queryRaw<
      Array<{ max_research_runs_per_prospect: number; max_research_runs_total: number }>
    >`SELECT max_research_runs_per_prospect, max_research_runs_total
        FROM organizations WHERE id = ${input.organizationId}::uuid FOR UPDATE`;
    const limits = quota[0];
    if (!limits) throw new Error('NOT_FOUND: organización no encontrada');

    const [forProspect, total] = await Promise.all([
      tx.researchRun.count({ where: { organizationId: input.organizationId, prospectId: input.prospectId } }),
      tx.researchRun.count({ where: { organizationId: input.organizationId } }),
    ]);

    if (forProspect >= limits.max_research_runs_per_prospect) {
      throw new Error(`QUOTA_EXCEEDED: límite de ejecuciones por prospecto alcanzado (${limits.max_research_runs_per_prospect})`);
    }
    if (total >= limits.max_research_runs_total) {
      throw new Error(`QUOTA_EXCEEDED: límite global de ejecuciones alcanzado (${limits.max_research_runs_total})`);
    }

    const created = await tx.researchRun.create({
      data: {
        organizationId: input.organizationId,
        prospectId: input.prospectId,
        campaignId: input.campaignId ?? null,
        idempotencyKey: input.idempotencyKey,
        providers: input.providers,
        config: (input.config ?? undefined) as object | undefined,
        inputNotes: input.inputNotes ?? null,
        inputCsv: input.inputCsv ?? null,
        createdBy: input.createdBy ?? null,
      },
      select: { id: true, status: true, organizationId: true, prospectId: true, campaignId: true, createdAt: true },
    });

    return { run: { ...created, status: created.status as ResearchRunStatus }, replayed: false };
  });
}

/**
 * Marca el run como RUNNING y suma un intento.
 *
 * Acepta `PENDING` o `FAILED` (reintento normal) y también `RUNNING`: tras una muerte
 * abrupta del worker el run queda en RUNNING huérfano, y el reintento de BullMQ debe
 * poder reanudarlo. Los estados terminales nunca se aceptan (se excluyen explícitamente).
 */
export async function markResearchRunRunning(
  tx: ResearchTx,
  organizationId: string,
  runId: string,
): Promise<{ started: boolean }> {
  const updated = await tx.researchRun.updateMany({
    where: {
      id: runId,
      organizationId,
      status: { in: ['PENDING', 'FAILED', 'RUNNING'] },
      finishedAt: null,
    },
    data: { status: 'RUNNING', startedAt: new Date(), attempts: { increment: 1 } },
  });
  return { started: updated.count === 1 };
}

export interface CloseRunInput {
  organizationId: string;
  runId: string;
  status: Exclude<ResearchRunStatus, 'PENDING' | 'RUNNING'>;
  errorMessage?: string | null;
  providerStats?: unknown;
  sourcesCount?: number;
  findingsCount?: number;
  missingCount?: number;
}

/**
 * Cierra el run con un estado terminal.
 * Si ya estaba terminado no lo modifica y devuelve `closed: false`.
 */
export async function closeResearchRun(
  tx: ResearchTx,
  input: CloseRunInput,
): Promise<{ closed: boolean; status: ResearchRunStatus }> {
  const current = await tx.researchRun.findFirst({
    where: { id: input.runId, organizationId: input.organizationId },
    select: { status: true },
  });
  if (!current) throw new Error('NOT_FOUND: ejecución no encontrada en la organización');

  const status = current.status as ResearchRunStatus;
  if (isResearchRunTerminal(status)) {
    return { closed: false, status };
  }

  const updated = await tx.researchRun.updateMany({
    where: { id: input.runId, organizationId: input.organizationId, status: { in: ['PENDING', 'RUNNING'] } },
    data: {
      status: input.status,
      errorMessage: input.errorMessage ?? null,
      providerStats: (input.providerStats ?? undefined) as object | undefined,
      sourcesCount: input.sourcesCount ?? 0,
      findingsCount: input.findingsCount ?? 0,
      missingCount: input.missingCount ?? 0,
      finishedAt: new Date(),
    },
  });

  return { closed: updated.count === 1, status: input.status };
}

/** Cancela un run no terminado. Devuelve el estado tras la operación. */
export async function requestResearchRunCancellation(
  tx: ResearchTx,
  organizationId: string,
  runId: string,
): Promise<{ status: ResearchRunStatus; cancelRequested: boolean }> {
  const run = await tx.researchRun.findFirst({
    where: { id: runId, organizationId },
    select: { id: true, status: true, cancelRequestedAt: true },
  });
  if (!run) throw new Error('NOT_FOUND: ejecución no encontrada en la organización');

  if (isResearchRunTerminal(run.status as ResearchRunStatus)) {
    throw new Error(`RUN_NOT_TERMINABLE: la ejecución ya terminó (${run.status})`);
  }

  const updated = await tx.researchRun.update({
    where: { id: run.id },
    data: { cancelRequestedAt: run.cancelRequestedAt ?? new Date() },
    select: { status: true },
  });
  return { status: updated.status as ResearchRunStatus, cancelRequested: true };
}

/** ¿Debe el worker abandonar? Se consulta entre operaciones (cancelación cooperativa). */
export async function isCancellationRequested(
  tx: ResearchTx,
  organizationId: string,
  runId: string,
): Promise<boolean> {
  const run = await tx.researchRun.findFirst({
    where: { id: runId, organizationId },
    select: { cancelRequestedAt: true },
  });
  return Boolean(run?.cancelRequestedAt);
}

/**
 * Estadísticas derivadas de los registros persistidos (no de contadores a ciegas).
 *
 * Semántica explícita (ver docs/database/research-counters.md):
 * - `findingsTotal`: todas las filas de la ejecución (IA + MISSING + correcciones).
 * - `extractedFindings`: no MISSING, sin correcciones humanas (lo que la IA propuso).
 * - `missingFindings`: solo MISSING.
 * - `corrections`: filas nacidas de una corrección humana (`supersedesId`).
 * - Los contadores almacenados del run se devuelven aparte como `storedCounters`.
 */
export async function computeResearchRunStats(
  tx: ResearchTx,
  organizationId: string,
  runId: string,
): Promise<{
  sources: number;
  findingsTotal: number;
  extractedFindings: number;
  missingFindings: number;
  corrections: number;
  verified: number;
  pendingReview: number;
  findingsByKind: Record<string, number>;
  storedCounters: { findingsCount: number; missingCount: number; sourcesCount: number };
  tokensInput: number | null;
  tokensOutput: number | null;
}> {
  const run = await tx.researchRun.findFirst({
    where: { id: runId, organizationId },
    select: {
      id: true,
      sourcesCount: true,
      findingsCount: true,
      missingCount: true,
      tokensInput: true,
      tokensOutput: true,
    },
  });
  if (!run) throw new Error('NOT_FOUND: ejecución no encontrada en la organización');

  const findings = await tx.researchFinding.findMany({
    where: { researchRunId: runId, organizationId },
    select: { kind: true, verificationStatus: true, reviewStatus: true, supersedesId: true },
  });

  const byKind: Record<string, number> = {};
  for (const finding of findings) byKind[finding.kind] = (byKind[finding.kind] ?? 0) + 1;

  return {
    sources: run.sourcesCount,
    findingsTotal: findings.length,
    extractedFindings: findings.filter((f) => f.kind !== 'MISSING' && f.supersedesId === null).length,
    missingFindings: findings.filter((f) => f.kind === 'MISSING').length,
    corrections: findings.filter((f) => f.supersedesId !== null).length,
    verified: findings.filter((f) => f.verificationStatus === 'HUMAN_VERIFIED').length,
    pendingReview: findings.filter((f) => f.reviewStatus === 'PENDING').length,
    findingsByKind: byKind,
    storedCounters: {
      findingsCount: run.findingsCount,
      missingCount: run.missingCount,
      sourcesCount: run.sourcesCount,
    },
    tokensInput: run.tokensInput,
    tokensOutput: run.tokensOutput,
  };
}
