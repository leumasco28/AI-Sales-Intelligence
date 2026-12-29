import { z } from 'zod';

/**
 * Evaluación comercial por negocio (Sprint 04).
 *
 * Lógica PURA y determinista: no llama a la IA ni escribe en la base de datos.
 * La IA solo puede proponer las puntuaciones de cada criterio con su justificación;
 * el total y las reglas se calculan aquí.
 *
 * Garantías:
 * - Una evaluación por negocio: nunca se mezclan rúbricas de El Regio y KMuffis.
 * - Rúbrica VERSIONADA: cada evaluación guarda `rubricId` + `rubricVersion`.
 * - Nunca una puntuación opaca: cada criterio lleva justificación y evidencias.
 * - Siempre termina en revisión humana (`REVISAR_HUMANO`).
 * - No inventa productos: se validan contra el catálogo del negocio.
 */

export const RUBRIC_CRITERION_TYPES = z.enum(['PRESENCE', 'COUNT_BAND', 'SECTOR_MATCH', 'BOOLEAN', 'CUSTOM']);
export type RubricCriterionType = z.infer<typeof RUBRIC_CRITERION_TYPES>;

export const rubricCriterionSchema = z.object({
  key: z.string().min(2).max(60),
  name: z.string().min(3).max(150),
  type: RUBRIC_CRITERION_TYPES,
  /**
   * Peso relativo del criterio. Las rúbricas comerciales usan pesos que suman 100;
   * la puntuación se normaliza por el peso total, así que cualquier peso positivo es válido.
   */
  weight: z.number().min(0).max(100),
  /** Si es imprescindible y no tiene evidencia, el total no se calcula (null). */
  required: z.boolean().default(false),
  description: z.string().max(500).nullable().default(null),
});

export const rubricSchema = z.object({
  id: z.string().uuid(),
  businessProfileId: z.string().uuid(),
  name: z.string().min(3).max(150),
  version: z.number().int().positive(),
  active: z.boolean().default(true),
  criteria: z.array(rubricCriterionSchema).min(1).max(30),
});
export type Rubric = z.infer<typeof rubricSchema>;

export const criterionScoreSchema = z.object({
  criterionKey: z.string(),
  /** 0-5, o null si no hay información suficiente. */
  score: z.number().min(0).max(5).nullable(),
  justification: z.string().min(5).max(1000),
  evidenceIds: z.array(z.string()).default([]),
  uncertainty: z.string().max(300).nullable().default(null),
});

export const assessmentProposalSchema = z.object({
  criteria: z.array(criterionScoreSchema).max(30),
  rationale: z.string().min(10).max(2000),
  missingInfo: z.array(z.string().max(300)).max(20),
  recommendedProductIds: z.array(z.string()).max(10),
  confidence: z.number().min(0).max(1).nullable(),
});
export type AssessmentProposal = z.infer<typeof assessmentProposalSchema>;

export interface AssessmentComputation {
  score: number | null;
  maxScore: number;
  weightedSum: number | null;
  criteria: Array<{ key: string; name: string; weight: number; score: number | null; weightedScore: number | null; justification: string; evidenceIds: string[]; uncertainty: string | null }>;
  missingCriteria: string[];
  fitLevel: 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';
  recommendation: 'REVISAR_HUMANO';
  rubricId: string;
  rubricVersion: number;
}

/**
 * Calcula la puntuación de una evaluación.
 *
 * Reglas:
 * - Cada criterio de la rúbrica debe aparecer (o declararse como faltante).
 * - Un criterio `required` sin puntuación ⇒ `score = null` (no se decide con datos incompletos).
 * - El total es una media ponderada normalizada a 0-100.
 * - `fitLevel` es una BANDA descriptiva, no una verificación.
 */
export function computeAssessment(
  rubric: Rubric,
  proposal: AssessmentProposal,
  options: { catalogProductIds?: readonly string[] } = {},
): AssessmentComputation {
  const byKey = new Map(proposal.criteria.map((item) => [item.criterionKey, item]));

  const criteria = rubric.criteria.map((criterion) => {
    const given = byKey.get(criterion.key);
    const score = given?.score ?? null;
    return {
      key: criterion.key,
      name: criterion.name,
      weight: criterion.weight,
      score,
      weightedScore: score === null ? null : score * criterion.weight,
      justification: given?.justification ?? 'Sin información para este criterio.',
      evidenceIds: given?.evidenceIds ?? [],
      uncertainty: given?.uncertainty ?? (score === null ? 'Sin evidencia' : null),
    };
  });

  const missingCriteria = rubric.criteria
    .filter((criterion) => byKey.get(criterion.key)?.score == null)
    .map((criterion) => criterion.key);

  const requiredMissing = rubric.criteria.some(
    (criterion) => criterion.required && byKey.get(criterion.key)?.score == null,
  );

  const totalWeight = rubric.criteria.reduce((total, criterion) => total + criterion.weight, 0);
  const scoredWeight = criteria.reduce((total, item) => total + (item.weightedScore === null ? 0 : item.weight), 0);
  const anyScored = criteria.some((item) => item.score !== null);

  // Sin NINGUNA puntuación el resultado es desconocido (null), no 0: un 0 aparentaría
  // "mal encaje" cuando en realidad no hay información.
  const weightedSum = requiredMissing || !anyScored
    ? null
    : criteria.reduce((total, item) => total + (item.weightedScore ?? 0), 0);

  // Media ponderada 0-5 → escala 0-100, solo sobre el peso realmente puntuado.
  const score =
    weightedSum === null || totalWeight === 0 || scoredWeight === 0
      ? null
      : Math.round((weightedSum / scoredWeight / 5) * 10_000) / 100;

  const fitLevel: AssessmentComputation['fitLevel'] =
    score === null ? 'UNKNOWN' : score >= 70 ? 'HIGH' : score >= 40 ? 'MEDIUM' : 'LOW';

  if (options.catalogProductIds) {
    const invalid = proposal.recommendedProductIds.filter((id) => !options.catalogProductIds!.includes(id));
    if (invalid.length > 0) {
      throw new Error(`VALIDATION: producto recomendado inexistente en el catálogo del negocio: ${invalid.join(', ')}`);
    }
  }

  return {
    score,
    maxScore: 100,
    weightedSum,
    criteria,
    missingCriteria,
    fitLevel,
    recommendation: 'REVISAR_HUMANO',
    rubricId: rubric.id,
    rubricVersion: rubric.version,
  };
}

/** Dos negocios nunca comparten rúbrica: se rechaza una evaluación cruzada. */
export function assertRubricBelongsToBusiness(rubric: Rubric, businessProfileId: string): void {
  if (rubric.businessProfileId !== businessProfileId) {
    throw new Error('La rúbrica no pertenece al negocio evaluado');
  }
}
