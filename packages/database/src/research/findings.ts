import { createHash } from 'node:crypto';
import { assertFindingInvariants, normalizeCompanyName } from '@ai-sales/shared';
import type {
  ExtractionFindingLike,
  PersistExtractionInput,
  PersistExtractionResult,
  ResearchTx,
} from './types.js';

/**
 * Persistencia de hallazgos de investigación.
 *
 * Garantías:
 * - Idempotencia: `findingKey` es determinista y `@@unique([researchRunId, findingKey])`
 *   evita duplicados si el worker reintenta.
 * - La misma afirmación desde otra fuente no crea otra fila: se añade evidencia.
 * - La IA nunca puede persistir VERIFIED_FACT ni HYPOTHESIS (se rechaza aquí, aunque
 *   el contrato ya lo limite: defensa en profundidad).
 */

const AI_ALLOWED_KINDS = new Set(['SOURCE_REPORTED', 'AI_INTERPRETATION', 'MISSING', 'HYPOTHESIS']);

/** Clave determinista de un hallazgo dentro de una ejecución. */
export function buildFindingKey(input: {
  category: string;
  claim: string;
  sourceUrl: string | null;
}): string {
  const normalized = normalizeCompanyName(input.claim);
  return createHash('sha256')
    .update(`${input.category}|${normalized}|${input.sourceUrl ?? 'none'}`, 'utf8')
    .digest('hex')
    .slice(0, 64);
}

function assertAiFindingAllowed(finding: ExtractionFindingLike): void {
  if (!AI_ALLOWED_KINDS.has(finding.kind)) {
    throw new Error(`La IA no puede persistir hallazgos de tipo ${finding.kind}`);
  }
  if (finding.confidence < 0 || finding.confidence > 1) {
    throw new Error(`Confianza fuera de rango [0,1]: ${finding.confidence}`);
  }
  if (finding.kind === 'SOURCE_REPORTED' && finding.sourceIndex === null) {
    throw new Error('SOURCE_REPORTED requiere una fuente');
  }
}

/**
 * Guarda los hallazgos de una extracción y actualiza informes del run.
 * Debe ejecutarse dentro de una transacción.
 */
export async function persistExtraction(
  tx: ResearchTx,
  input: PersistExtractionInput,
): Promise<PersistExtractionResult> {
  const result: PersistExtractionResult = { created: 0, duplicates: 0, evidenceAdded: 0, missing: 0 };

  // Se resuelven las URLs reales de las fuentes referenciadas para la clave.
  const sourceIndexes = [...new Set(input.output.findings.map((finding) => finding.sourceIndex))].filter(
    (index): index is number => index !== null,
  );
  const sources = await tx.source.findMany({
    where: {
      id: { in: sourceIndexes.map((index) => input.sourceIdByIndex.get(index)).filter((id): id is string => Boolean(id)) },
      organizationId: input.organizationId,
      prospectId: input.prospectId,
    },
    select: { id: true, url: true },
  });
  const urlBySourceId = new Map(sources.map((source) => [source.id, source.url]));

  for (const finding of input.output.findings) {
    assertAiFindingAllowed(finding);

    const sourceId = finding.sourceIndex === null ? null : (input.sourceIdByIndex.get(finding.sourceIndex) ?? null);
    if (finding.sourceIndex !== null && !sourceId) {
      throw new Error(`sourceIndex ${finding.sourceIndex} no corresponde a una fuente de esta organización`);
    }
    const sourceUrl = sourceId ? (urlBySourceId.get(sourceId) ?? null) : null;

    const findingKey = buildFindingKey({
      category: finding.category,
      claim: finding.claim,
      sourceUrl,
    });

    // Invariantes de origen IA: sin verificación humana ni correcciones.
    assertFindingInvariants({
      kind: finding.kind,
      verificationStatus: 'UNVERIFIED',
      reviewStatus: 'PENDING',
      extractionMethod: 'AI_EXTRACTION',
      hasCorrection: false,
      producer: 'AI',
    });

    const existing = await tx.researchFinding.findUnique({
      where: { researchRunId_findingKey: { researchRunId: input.researchRunId, findingKey } },
      select: { id: true },
    });

    if (existing) {
      result.duplicates += 1;
      if (sourceId) {
        const evidence = await tx.researchFindingEvidence.upsert({
          where: { findingId_sourceId: { findingId: existing.id, sourceId } },
          create: {
            findingId: existing.id,
            sourceId,
            quote: finding.evidenceQuote,
            contentHash: input.contentHashByIndex?.get(finding.sourceIndex as number) ?? null,
          },
          update: {},
          select: { id: true },
        });
        if (evidence) result.evidenceAdded += 1;
      }
      continue;
    }

    const created = await tx.researchFinding.create({
      data: {
        organizationId: input.organizationId,
        researchRunId: input.researchRunId,
        prospectId: input.prospectId,
        sourceId,
        findingKey,
        category: finding.category,
        claim: finding.claim,
        kind: finding.kind,
        confidence: finding.confidence,
        verificationStatus: 'UNVERIFIED',
        extractionMethod: 'AI_EXTRACTION',
        evidenceQuote: finding.evidenceQuote,
        reviewStatus: 'PENDING',
        evidence: sourceId
          ? {
              create: {
                sourceId,
                quote: finding.evidenceQuote,
                contentHash: input.contentHashByIndex?.get(finding.sourceIndex as number) ?? null,
              },
            }
          : undefined,
      },
      select: { id: true, kind: true },
    });

    if (created.kind === 'MISSING') result.missing += 1;
    else result.created += 1;
  }

  return result;
}

/**
 * Añade evidencia de otra fuente a un hallazgo existente y recalcula su
 * estado de verificación (CORROBORATED con ≥ 2 fuentes distintas).
 */
export async function addCorroboratingEvidence(
  tx: ResearchTx,
  findingId: string,
  sourceId: string,
  quote: string | null,
): Promise<{ verificationStatus: string }> {
  await tx.researchFindingEvidence.upsert({
    where: { findingId_sourceId: { findingId, sourceId } },
    create: { findingId, sourceId, quote },
    update: {},
  });

  const distinctSources = await tx.researchFindingEvidence.findMany({
    where: { findingId, sourceId: { not: null } },
    select: { sourceId: true },
    distinct: ['sourceId'],
  });

  const finding = await tx.researchFinding.findUniqueOrThrow({
    where: { id: findingId },
    select: { verificationStatus: true },
  });

  // No se degrada ni se sobrescribe una verificación humana.
  if (finding.verificationStatus === 'HUMAN_VERIFIED' || finding.verificationStatus === 'REJECTED') {
    return { verificationStatus: finding.verificationStatus };
  }

  const verificationStatus = distinctSources.length >= 2 ? 'CORROBORATED' : 'UNVERIFIED';
  await tx.researchFinding.update({ where: { id: findingId }, data: { verificationStatus } });
  return { verificationStatus };
}
