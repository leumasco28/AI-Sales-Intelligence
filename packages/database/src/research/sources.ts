import { createHash } from 'node:crypto';
import {
  buildSourceKey,
  computeRetentionUntil,
  DEFAULT_RAW_CONTENT_RETENTION_DAYS,
  shortHash,
} from '@ai-sales/shared';
import type { ResearchSourceLike, ResearchTx, SourceUpsertResult } from './types.js';

/** Hash SHA-256 del contenido de una fuente (para trazabilidad e idempotencia). */
export function hashSourceContent(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export interface UpsertSourceInput {
  organizationId: string;
  prospectId: string;
  source: ResearchSourceLike;
  /** Días de retención del contenido bruto (D6: 180 por defecto, ajuste operativo). */
  rawContentDays?: number;
}

/**
 * Registra una fuente una sola vez por prospecto.
 *
 * - `sourceKey` es una clave TÉCNICA (`providerId:urlNormalizada` o `note:<hash>`),
 *   no una prueba de que dos URLs sean la misma fuente de negocio.
 * - En conflicto se actualizan SOLO título, extracto y hash: `accessedAt`, la URL
 *   original y la fecha de primera consulta se conservan (evidencia intacta).
 * - `excerpt` guarda un extracto acotado, nunca el contenido completo.
 */
export async function upsertResearchSource(
  tx: ResearchTx,
  input: UpsertSourceInput,
): Promise<SourceUpsertResult> {
  // Defensa en profundidad: el prospecto debe pertenecer a la organización.
  // La FK de Source solo valida el prospecto, no que su organización coincida.
  const prospect = await tx.prospect.findFirst({
    where: { id: input.prospectId, organizationId: input.organizationId },
    select: { id: true },
  });
  if (!prospect) {
    throw new Error('NOT_FOUND: prospecto no encontrado en la organización');
  }

  const { source } = input;
  const sourceKey = buildSourceKey(source.providerId, source.url, shortHash(`${input.prospectId}:${source.content}`));
  const contentHash = hashSourceContent(source.content);
  const retrievedAt = new Date(source.retrievedAt);

  const data = {
    organizationId: input.organizationId,
    prospectId: input.prospectId,
    url: source.url ?? `note:${shortHash(`${input.prospectId}:${source.content}`)}`,
    providerId: source.providerId,
    sourceKey,
    sourceKind: source.kind as never,
    title: source.title,
    excerpt: source.content.slice(0, 2000),
    contentHash,
    retentionUntil: computeRetentionUntil(
      Number.isNaN(retrievedAt.getTime()) ? new Date() : retrievedAt,
      input.rawContentDays ?? DEFAULT_RAW_CONTENT_RETENTION_DAYS,
    ),
    accessedAt: Number.isNaN(retrievedAt.getTime()) ? new Date() : retrievedAt,
  };

  const existing = await tx.source.findUnique({
    where: { prospectId_sourceKey: { prospectId: input.prospectId, sourceKey } },
    select: { id: true, sourceKey: true },
  });

  if (existing) {
    const updated = await tx.source.update({
      where: { id: existing.id },
      // Nunca se sobrescribe accessedAt ni la evidencia original.
      data: { title: data.title, excerpt: data.excerpt, contentHash: data.contentHash },
      select: { id: true, sourceKey: true },
    });
    return { source: updated, created: false };
  }

  const created = await tx.source.create({ data, select: { id: true, sourceKey: true } });
  return { source: created, created: true };
}
