import { buildDedupeKey, IDENTITY_FIELDS, type ReviewCandidateInput } from '@ai-sales/shared';
import { ConflictError, NotFoundError } from '../../lib/errors.js';
import type { DiscoveryDb } from './discovery.service.js';

interface FieldChange {
  field: string;
  previousValue: unknown;
  newValue: unknown;
}

/**
 * Revisión humana de un candidato: aceptar/descartar y, opcionalmente, corregir datos.
 *
 * Garantías:
 * - Los datos del proveedor (`discoveryMeta`) y las evidencias (`Source`) no se tocan.
 * - Cada corrección queda en `ProspectCorrection` con usuario, fecha y valores anterior/nuevo.
 * - Si la corrección cambia la identidad se recalcula `dedupeKey`; una colisión responde
 *   409 sin modificar nada (nunca fusiona registros).
 * - No se crea contacto ni se inicia comunicación alguna.
 */
export async function reviewCandidate(
  app: DiscoveryDb,
  organizationId: string,
  campaignId: string,
  prospectId: string,
  userId: string,
  input: ReviewCandidateInput,
): Promise<{ reviewStatus: string; correctionId: string | null }> {
  const campaign = await app.prisma.campaign.findFirst({
    where: { id: campaignId, organizationId },
    select: { id: true },
  });
  if (!campaign) throw new NotFoundError('Campaña no encontrada');

  const link = await app.prisma.campaignProspect.findUnique({
    where: { campaignId_prospectId: { campaignId, prospectId } },
    include: { prospect: true },
  });
  if (!link || link.prospect.organizationId !== organizationId) {
    throw new NotFoundError('Candidato no encontrado');
  }

  const corrections = input.corrections;
  const correctionId = corrections
    ? await applyCorrections(app, organizationId, prospectId, userId, corrections, input.correctionReason)
    : null;

  await app.prisma.$transaction(async (tx) => {
    await tx.campaignProspect.update({
      where: { campaignId_prospectId: { campaignId, prospectId } },
      data: {
        reviewStatus: input.reviewStatus,
        reviewNote: input.note ?? link.reviewNote,
        reviewedBy: userId,
        reviewedAt: new Date(),
      },
    });

    await tx.activity.create({
      data: {
        organizationId,
        prospectId,
        userId,
        activityType: 'PROSPECT_REVIEWED',
        description:
          input.reviewStatus === 'ACCEPTED'
            ? 'Candidato aceptado (sin contacto ni comunicación)'
            : 'Candidato descartado',
        metadata: { campaignId, reviewStatus: input.reviewStatus, correctionId },
      },
    });
  });

  return { reviewStatus: input.reviewStatus, correctionId };
}

async function applyCorrections(
  app: DiscoveryDb,
  organizationId: string,
  prospectId: string,
  userId: string,
  corrections: NonNullable<ReviewCandidateInput['corrections']>,
  reason: string | undefined,
): Promise<string> {
  const prospect = await app.prisma.prospect.findFirst({
    where: { id: prospectId, organizationId },
  });
  if (!prospect) throw new NotFoundError('Prospecto no encontrado');

  const changes: FieldChange[] = [];
  const data: Record<string, unknown> = {};

  for (const [field, value] of Object.entries(corrections)) {
    if (value === undefined) continue;
    const previous = (prospect as unknown as Record<string, unknown>)[field] ?? null;
    if (previous === value) continue;
    changes.push({ field, previousValue: previous, newValue: value });
    data[field] = value;
  }

  if (changes.length === 0) {
    throw new ConflictError('Las correcciones no cambian ningún valor', 'NO_CHANGES');
  }

  const changesIdentity = changes.some((change) =>
    (IDENTITY_FIELDS as readonly string[]).includes(change.field),
  );

  if (changesIdentity) {
    const next = {
      companyName: (data.companyName as string | undefined) ?? prospect.companyName,
      domain: data.domain !== undefined ? (data.domain as string | null) : prospect.domain,
      city: data.city !== undefined ? (data.city as string | null) : prospect.city,
      country: (data.country as string | undefined) ?? prospect.country,
    };
    const dedupeKey = buildDedupeKey(next);

    const collision = await app.prisma.prospect.findFirst({
      where: { organizationId, dedupeKey, id: { not: prospectId } },
      select: { id: true },
    });
    if (collision) {
      throw new ConflictError(
        `La corrección generaría un duplicado con el prospecto ${collision.id}; revise manualmente`,
        'DUPLICATE_PROSPECT',
      );
    }

    data.dedupeKey = dedupeKey;
    data.normalizedName = next.companyName.trim().replace(/\s+/g, ' ').toLowerCase();
  }

  return app.prisma.$transaction(async (tx) => {
    await tx.prospect.update({ where: { id: prospectId }, data });

    const correction = await tx.prospectCorrection.create({
      data: {
        organizationId,
        prospectId,
        correctedBy: userId,
        changes: JSON.parse(JSON.stringify(changes)) as object,
        reason: reason ?? null,
      },
    });

    await tx.activity.create({
      data: {
        organizationId,
        prospectId,
        userId,
        activityType: 'PROSPECT_CORRECTED',
        description: `Datos corregidos: ${changes.map((change) => change.field).join(', ')}`,
        metadata: { correctionId: correction.id, fields: changes.map((change) => change.field) },
      },
    });

    return correction.id;
  });
}
