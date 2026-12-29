import type { AssessmentItem } from '../services/research';

/**
 * Comparación de dos evaluaciones de un mismo prospecto.
 *
 * Reglas:
 * - Nunca se comparan puntuaciones de rúbricas incompatibles como si fueran equivalentes:
 *   si cambian la rúbrica o su versión se marca `comparable: false` y se explica.
 * - Se distingue información NUEVA, MODIFICADA, CORREGIDA y FALTANTE.
 * - Un criterio sin datos (null) nunca se trata como 0.
 */

export type CriterionChange = 'NEW' | 'MODIFIED' | 'CORRECTED' | 'REMOVED' | 'UNCHANGED' | 'MISSING_DATA';

export interface CriterionDiff {
  key: string;
  name: string;
  change: CriterionChange;
  beforeScore: number | null;
  afterScore: number | null;
  beforeJustification: string | null;
  afterJustification: string | null;
  detail: string;
}

export interface AssessmentComparison {
  comparable: boolean;
  warnings: string[];
  scoreBefore: number | null;
  scoreAfter: number | null;
  scoreDelta: number | null;
  fitBefore: string | null;
  fitAfter: string | null;
  rubricBefore: { id: string; version: number };
  rubricAfter: { id: string; version: number };
  researchBefore: string | null;
  researchAfter: string | null;
  criteria: CriterionDiff[];
  summary: { added: number; modified: number; corrected: number; removed: number; unchanged: number; missing: number };
}

export function compareAssessments(before: AssessmentItem, after: AssessmentItem): AssessmentComparison {
  const warnings: string[] = [];

  const sameRubric = before.rubricId === after.rubricId && before.rubricVersion === after.rubricVersion;
  if (!sameRubric) {
    warnings.push(
      `Rúbricas distintas (v${before.rubricVersion} → v${after.rubricVersion}): las puntuaciones no son directamente equivalentes.`,
    );
  }
  if (before.businessProfileId !== after.businessProfileId) {
    warnings.push(
      `Negocios distintos (${before.businessProfile.name} → ${after.businessProfile.name}): es una comparación orientativa, no una evolución.`,
    );
  }
  if (before.researchRunId !== after.researchRunId) {
    warnings.push('Investigaciones distintas: parte de la diferencia puede deberse a fuentes nuevas.');
  }
  if (before.score === null || after.score === null) {
    warnings.push('Alguna evaluación no tiene puntuación (datos insuficientes): la diferencia no es fiable.');
  }

  const beforeByKey = new Map((before.criteria ?? []).map((criterion) => [criterion.key, criterion]));
  const afterByKey = new Map((after.criteria ?? []).map((criterion) => [criterion.key, criterion]));
  const keys = [...new Set([...beforeByKey.keys(), ...afterByKey.keys()])];

  const criteria: CriterionDiff[] = keys.map((key) => {
    const previous = beforeByKey.get(key);
    const current = afterByKey.get(key);
    const beforeScore = previous?.score ?? null;
    const afterScore = current?.score ?? null;

    if (!previous) {
      return {
        key, name: current?.name ?? key, change: 'NEW',
        beforeScore: null, afterScore,
        beforeJustification: null, afterJustification: current?.justification ?? null,
        detail: 'Criterio nuevo en esta evaluación',
      };
    }
    if (!current) {
      return {
        key, name: previous.name, change: 'REMOVED',
        beforeScore, afterScore: null,
        beforeJustification: previous.justification, afterJustification: null,
        detail: 'El criterio ya no existe en la rúbrica nueva',
      };
    }
    if (beforeScore === null && afterScore !== null) {
      return {
        key, name: current.name, change: 'CORRECTED',
        beforeScore, afterScore,
        beforeJustification: previous.justification, afterJustification: current.justification,
        detail: 'Antes faltaban datos y ahora está puntuado',
      };
    }
    if (beforeScore !== null && afterScore === null) {
      return {
        key, name: current.name, change: 'MISSING_DATA',
        beforeScore, afterScore,
        beforeJustification: previous.justification, afterJustification: current.justification,
        detail: 'Ahora faltan datos (no se interpreta como 0)',
      };
    }
    if (beforeScore !== afterScore || previous.justification !== current.justification) {
      return {
        key, name: current.name, change: 'MODIFIED',
        beforeScore, afterScore,
        beforeJustification: previous.justification, afterJustification: current.justification,
        detail: beforeScore === afterScore ? 'Cambió la justificación' : 'Cambió la puntuación',
      };
    }
    return {
      key, name: current.name, change: 'UNCHANGED',
      beforeScore, afterScore,
      beforeJustification: previous.justification, afterJustification: current.justification,
      detail: 'Sin cambios',
    };
  });

  const count = (change: CriterionChange) => criteria.filter((criterion) => criterion.change === change).length;
  const scoreDelta =
    before.score !== null && after.score !== null ? Math.round((after.score - before.score) * 100) / 100 : null;

  return {
    comparable: sameRubric && before.businessProfileId === after.businessProfileId,
    warnings,
    scoreBefore: before.score,
    scoreAfter: after.score,
    scoreDelta,
    fitBefore: before.fitLevel,
    fitAfter: after.fitLevel,
    rubricBefore: { id: before.rubricId, version: before.rubricVersion },
    rubricAfter: { id: after.rubricId, version: after.rubricVersion },
    researchBefore: before.researchRunId,
    researchAfter: after.researchRunId,
    criteria,
    summary: {
      added: count('NEW'),
      modified: count('MODIFIED'),
      corrected: count('CORRECTED'),
      removed: count('REMOVED'),
      unchanged: count('UNCHANGED'),
      missing: count('MISSING_DATA'),
    },
  };
}
