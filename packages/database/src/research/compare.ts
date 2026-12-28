import type { RunComparison } from './types.js';

/** Hallazgo mínimo para comparar ejecuciones (clave estable + estado). */
export interface ComparableFinding {
  findingKey: string;
  claim: string;
  kind: string;
  confidence: number;
  reviewStatus: string;
  verificationStatus: string;
}

export function toComparable(finding: {
  findingKey: string;
  claim: string;
  kind: string;
  confidence: number;
  reviewStatus: string;
  verificationStatus: string;
}): ComparableFinding {
  return {
    findingKey: finding.findingKey,
    claim: finding.claim,
    kind: finding.kind,
    confidence: finding.confidence,
    reviewStatus: finding.reviewStatus,
    verificationStatus: finding.verificationStatus,
  };
}

/**
 * Compara dos ejecuciones del MISMO prospecto por `findingKey`:
 * - added: solo en la nueva;
 * - changed: misma clave pero cambió la afirmación, el tipo o la confianza;
 * - corrected: la nueva está corregida o verificada y la anterior no;
 * - removed: existía antes y ya no aparece (información expirada o retirada);
 * - unchanged: idéntica en los campos relevantes.
 *
 * Nada se sobrescribe: sirve para mostrar el historial al usuario.
 */
export function compareRuns(previous: ComparableFinding[], current: ComparableFinding[]): RunComparison {
  const previousByKey = new Map(previous.map((finding) => [finding.findingKey, finding]));
  const currentKeys = new Set(current.map((finding) => finding.findingKey));

  const result: RunComparison = { added: [], changed: [], corrected: [], removed: [], unchanged: 0 };

  for (const finding of current) {
    const before = previousByKey.get(finding.findingKey);
    if (!before) {
      result.added.push(finding.findingKey);
      continue;
    }
    const wasReviewed = before.reviewStatus !== 'PENDING' || before.verificationStatus === 'HUMAN_VERIFIED';
    const isReviewed = finding.reviewStatus !== 'PENDING' || finding.verificationStatus === 'HUMAN_VERIFIED';

    if (isReviewed && !wasReviewed) {
      result.corrected.push(finding.findingKey);
    } else if (
      before.claim !== finding.claim ||
      before.kind !== finding.kind ||
      before.confidence !== finding.confidence
    ) {
      result.changed.push(finding.findingKey);
    } else {
      result.unchanged += 1;
    }
  }

  for (const finding of previous) {
    if (!currentKeys.has(finding.findingKey)) result.removed.push(finding.findingKey);
  }

  return result;
}
