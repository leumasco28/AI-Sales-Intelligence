import { assertFindingInvariants, type FindingKind } from '@ai-sales/shared';
import type { CorrectionChanges, ResearchTx } from './types.js';

/**
 * Revisión humana de hallazgos.
 *
 * Reglas:
 * - Nunca se sobrescribe el hallazgo original: una corrección crea un hallazgo NUEVO
 *   (fila inmutable) enlazado con `supersedesId` y marca el original como CORRECTED.
 * - Cada corrección registra cambios anterior/nuevo, motivo, usuario y fecha.
 * - Solo un humano (con rol suficiente) puede producir VERIFIED_FACT.
 */

export interface ReviewDecisionInput {
  organizationId: string;
  findingId: string;
  userId: string;
  decision: 'ACCEPTED' | 'REJECTED' | 'CORRECTED';
  note?: string;
  corrections?: {
    claim?: string;
    kind?: FindingKind;
    confidence?: number;
    category?: string;
  };
  correctionReason?: string;
  /** El rol permite elevar a VERIFIED_FACT (MANAGER o superior). */
  canVerify?: boolean;
}

export interface ReviewDecisionResult {
  findingId: string;
  reviewStatus: string;
  verificationStatus: string;
  supersededFindingId: string | null;
  correctionId: string | null;
  changes: CorrectionChanges[];
}

export async function reviewFinding(
  tx: ResearchTx,
  input: ReviewDecisionInput,
): Promise<ReviewDecisionResult> {
  const finding = await tx.researchFinding.findFirst({
    where: { id: input.findingId, organizationId: input.organizationId },
  });
  if (!finding) throw new Error('NOT_FOUND: hallazgo no encontrado en la organización');
  if (finding.reviewStatus === 'CORRECTED') {
    throw new Error('CONFLICT: el hallazgo ya fue corregido');
  }

  if (input.decision === 'ACCEPTED' || input.decision === 'REJECTED') {
    const verificationStatus = input.decision === 'ACCEPTED' ? 'HUMAN_VERIFIED' : 'REJECTED';
    assertFindingInvariants({
      kind: finding.kind,
      verificationStatus,
      reviewStatus: input.decision,
      extractionMethod: finding.extractionMethod,
      hasCorrection: false,
      producer: 'HUMAN',
    });

    const updated = await tx.researchFinding.update({
      where: { id: finding.id },
      data: {
        reviewStatus: input.decision,
        verificationStatus,
        reviewedBy: input.userId,
        reviewedAt: new Date(),
        reviewNote: input.note ?? null,
      },
      select: { id: true, reviewStatus: true, verificationStatus: true },
    });

    return {
      findingId: updated.id,
      reviewStatus: updated.reviewStatus,
      verificationStatus: updated.verificationStatus,
      supersededFindingId: null,
      correctionId: null,
      changes: [],
    };
  }

  // --- CORRECTED: nueva fila + historial -------------------------------------
  const corrections = input.corrections;
  if (!corrections || Object.keys(corrections).length === 0) {
    throw new Error('VALIDATION: CORRECTED requiere correcciones');
  }

  const nextKind = (corrections.kind ?? finding.kind) as FindingKind;
  if (nextKind === 'VERIFIED_FACT' && !input.canVerify) {
    throw new Error('FORBIDDEN: se requiere rol MANAGER para marcar un hecho como verificado');
  }

  const changes: CorrectionChanges[] = [];
  const push = (field: string, previousValue: unknown, newValue: unknown): void => {
    if (newValue !== undefined && previousValue !== newValue) changes.push({ field, previousValue, newValue });
  };
  push('claim', finding.claim, corrections.claim);
  push('kind', finding.kind, corrections.kind);
  push('confidence', finding.confidence, corrections.confidence);
  push('category', finding.category, corrections.category);

  if (changes.length === 0) throw new Error('CONFLICT: las correcciones no cambian ningún valor');

  const verificationStatus = nextKind === 'VERIFIED_FACT' ? 'HUMAN_VERIFIED' : finding.verificationStatus;
  // Si la corrección eleva a VERIFIED_FACT es porque una persona lo revisó: el
  // hallazgo nuevo nace ACCEPTED; en los demás casos queda pendiente de revisión.
  const replacementReviewStatus = nextKind === 'VERIFIED_FACT' ? 'ACCEPTED' : 'PENDING';

  assertFindingInvariants({
    kind: nextKind,
    verificationStatus,
    reviewStatus: replacementReviewStatus,
    extractionMethod: 'MANUAL',
    hasCorrection: false,
    producer: 'HUMAN',
  });

  const replacement = await tx.researchFinding.create({
    data: {
      organizationId: finding.organizationId,
      researchRunId: finding.researchRunId,
      prospectId: finding.prospectId,
      sourceId: finding.sourceId,
      // Clave nueva para no chocar con el original corregido.
      findingKey: `${finding.findingKey.slice(0, 48)}-c${Date.now().toString(36)}`,
      category: corrections.category ?? finding.category,
      claim: corrections.claim ?? finding.claim,
      kind: nextKind,
      confidence: corrections.confidence ?? finding.confidence,
      verificationStatus,
      extractionMethod: 'MANUAL',
      evidenceQuote: finding.evidenceQuote,
      reviewStatus: replacementReviewStatus,
      reviewedBy: replacementReviewStatus === 'ACCEPTED' ? input.userId : null,
      reviewedAt: replacementReviewStatus === 'ACCEPTED' ? new Date() : null,
      supersedesId: finding.id,
      metadata: { correctedFrom: finding.id, reason: input.correctionReason ?? null },
    },
    select: { id: true },
  });

  await tx.researchFinding.update({
    where: { id: finding.id },
    data: {
      reviewStatus: 'CORRECTED',
      reviewedBy: input.userId,
      reviewedAt: new Date(),
      reviewNote: input.note ?? null,
    },
  });

  const correction = await tx.researchFindingCorrection.create({
    data: {
      organizationId: finding.organizationId,
      findingId: finding.id,
      correctedBy: input.userId,
      changes: changes as unknown as object,
      reason: input.correctionReason ?? null,
    },
    select: { id: true },
  });

  return {
    findingId: replacement.id,
    reviewStatus: replacementReviewStatus,
    verificationStatus,
    supersededFindingId: finding.id,
    correctionId: correction.id,
    changes,
  };
}

/** Historial de correcciones de un hallazgo (solo de la organización indicada). */
export async function getCorrectionHistory(
  tx: ResearchTx,
  organizationId: string,
  findingId: string,
): Promise<Array<{ id: string; changes: unknown; reason: string | null; createdAt: Date; user: { email: string } | null }>> {
  const finding = await tx.researchFinding.findFirst({
    where: { id: findingId, organizationId },
    select: { id: true },
  });
  if (!finding) throw new Error('NOT_FOUND: hallazgo no encontrado en la organización');

  return tx.researchFindingCorrection.findMany({
    where: { findingId, organizationId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, changes: true, reason: true, createdAt: true, user: { select: { email: true } } },
  });
}
