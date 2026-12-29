import {
  assertRubricBelongsToBusiness,
  computeAssessment,
  rubricSchema,
  assessmentProposalSchema,
  type AssessmentProposal,
  type Rubric,
} from './assessment.js';
import type { ResearchDb, ResearchTx } from './types.js';

/**
 * Persistencia de rúbricas y evaluaciones comerciales.
 *
 * Garantías:
 * - Cada evaluación es una fila nueva: nunca se sobrescribe la anterior.
 * - Conserva `rubricId`, `rubricVersion` y `researchRunId` (reproducible).
 * - Valida que la rúbrica, el prospecto y el negocio pertenezcan a la organización.
 * - Los productos recomendados deben existir en el catálogo del negocio.
 * - La IA nunca aprueba: el estado máximo automático es COMPLETED y la decisión es humana.
 */

export async function createRubric(
  tx: ResearchTx,
  input: { organizationId: string; businessProfileId: string; name: string; criteria: unknown; createdBy?: string | null },
): Promise<{ id: string; version: number }> {
  const businessProfile = await tx.businessProfile.findFirst({
    where: { id: input.businessProfileId, organizationId: input.organizationId },
    select: { id: true },
  });
  if (!businessProfile) throw new Error('NOT_FOUND: perfil de negocio no encontrado en la organización');

  const last = await tx.businessAssessmentRubric.findFirst({
    where: { businessProfileId: input.businessProfileId },
    orderBy: { version: 'desc' },
    select: { version: true },
  });
  const version = (last?.version ?? 0) + 1;

  const created = await tx.businessAssessmentRubric.create({
    data: {
      organizationId: input.organizationId,
      businessProfileId: input.businessProfileId,
      name: input.name,
      version,
      criteria: input.criteria as object,
      createdBy: input.createdBy ?? null,
    },
    select: { id: true, version: true },
  });

  return created;
}

/** Rúbrica activa (la de versión mayor) de un negocio. */
export async function getActiveRubric(
  tx: ResearchTx,
  organizationId: string,
  businessProfileId: string,
): Promise<Rubric | null> {
  const row = await tx.businessAssessmentRubric.findFirst({
    where: { organizationId, businessProfileId, active: true },
    orderBy: { version: 'desc' },
  });
  if (!row) return null;
  return rubricSchema.parse({
    id: row.id,
    businessProfileId: row.businessProfileId,
    name: row.name,
    version: row.version,
    active: row.active,
    criteria: row.criteria,
  });
}

export interface RunAssessmentInput {
  organizationId: string;
  prospectId: string;
  businessProfileId: string;
  researchRunId?: string | null;
  rubricId: string;
  proposal: AssessmentProposal;
  createdBy?: string | null;
}

/**
 * Ejecuta y guarda una evaluación. La puntuación se calcula de forma determinista
 * (la IA solo propone puntuaciones por criterio).
 */
export async function runBusinessAssessment(
  db: ResearchDb,
  input: RunAssessmentInput,
): Promise<{ id: string; score: number | null; fitLevel: string; rubricVersion: number }> {
  const proposal = assessmentProposalSchema.parse(input.proposal);

  return db.$transaction(async (tx) => {
    const prospect = await tx.prospect.findFirst({
      where: { id: input.prospectId, organizationId: input.organizationId },
      select: { id: true },
    });
    if (!prospect) throw new Error('NOT_FOUND: prospecto no encontrado en la organización');

    if (input.researchRunId) {
      const run = await tx.researchRun.findFirst({
        where: { id: input.researchRunId, organizationId: input.organizationId, prospectId: input.prospectId },
        select: { id: true },
      });
      if (!run) throw new Error('NOT_FOUND: ejecución de investigación no encontrada para el prospecto');
    }

    const rubricRow = await tx.businessAssessmentRubric.findFirst({
      where: { id: input.rubricId, organizationId: input.organizationId },
    });
    if (!rubricRow) throw new Error('NOT_FOUND: rúbrica no encontrada en la organización');

    const rubric = rubricSchema.parse({
      id: rubricRow.id,
      businessProfileId: rubricRow.businessProfileId,
      name: rubricRow.name,
      version: rubricRow.version,
      active: rubricRow.active,
      criteria: rubricRow.criteria,
    });
    assertRubricBelongsToBusiness(rubric, input.businessProfileId);

    // Catálogo real del negocio: nunca se recomienda un producto inexistente.
    const products = await tx.product.findMany({
      where: { businessProfileId: input.businessProfileId, organizationId: input.organizationId, active: true },
      select: { id: true },
    });
    const catalogIds = products.map((product) => product.id);

    const computation = computeAssessment(rubric, proposal, { catalogProductIds: catalogIds });

    // Una evaluación por (prospecto, negocio, ejecución) salvo que sea una nueva versión de rúbrica:
    // se guarda siempre una fila nueva para conservar el historial.
    const created = await tx.prospectBusinessAssessment.create({
      data: {
        organizationId: input.organizationId,
        prospectId: input.prospectId,
        businessProfileId: input.businessProfileId,
        researchRunId: input.researchRunId ?? null,
        rubricId: rubric.id,
        rubricVersion: rubric.version,
        status: 'COMPLETED',
        fitLevel: computation.fitLevel,
        score: computation.score,
        confidence: proposal.confidence,
        rationale: proposal.rationale,
        criteria: computation.criteria as unknown as object,
        matchedSignals: (proposal as unknown as { matchedSignals?: unknown }).matchedSignals as object | undefined,
        recommendedProducts: proposal.recommendedProductIds as unknown as object,
        missingInfo: [...proposal.missingInfo, ...computation.missingCriteria.map((key) => `Criterio sin datos: ${key}`)] as unknown as object,
      },
      select: { id: true, score: true, fitLevel: true, rubricVersion: true },
    });

    return {
      id: created.id,
      score: created.score,
      fitLevel: created.fitLevel ?? 'UNKNOWN',
      rubricVersion: created.rubricVersion,
    };
  });
}

/**
 * Revisión humana de una evaluación.
 * Aprobar o rechazar es SIEMPRE una acción de una persona con rol suficiente.
 */
export async function reviewAssessment(
  tx: ResearchTx,
  input: {
    organizationId: string;
    assessmentId: string;
    userId: string;
    decision: 'APPROVED' | 'REJECTED';
    note?: string;
  },
): Promise<{ id: string; status: string }> {
  const assessment = await tx.prospectBusinessAssessment.findFirst({
    where: { id: input.assessmentId, organizationId: input.organizationId },
    select: { id: true, status: true },
  });
  if (!assessment) throw new Error('NOT_FOUND: evaluación no encontrada en la organización');

  const updated = await tx.prospectBusinessAssessment.update({
    where: { id: assessment.id },
    data: {
      status: input.decision,
      reviewedBy: input.userId,
      reviewedAt: new Date(),
      reviewNote: input.note ?? null,
    },
    select: { id: true, status: true },
  });
  return updated;
}

/** Evaluaciones de un prospecto, separadas por negocio y sin sobrescribir el historial. */
export async function listAssessments(
  tx: ResearchTx,
  organizationId: string,
  prospectId: string,
): Promise<Array<Record<string, unknown>>> {
  return tx.prospectBusinessAssessment.findMany({
    where: { organizationId, prospectId },
    orderBy: [{ createdAt: 'desc' }],
    select: {
      id: true,
      businessProfileId: true,
      researchRunId: true,
      rubricId: true,
      rubricVersion: true,
      status: true,
      fitLevel: true,
      score: true,
      confidence: true,
      rationale: true,
      // Se devuelven para explicar la puntuación criterio a criterio.
      criteria: true,
      recommendedProducts: true,
      missingInfo: true,
      reviewedBy: true,
      reviewedAt: true,
      createdAt: true,
      businessProfile: { select: { id: true, name: true } },
    },
  });
}
