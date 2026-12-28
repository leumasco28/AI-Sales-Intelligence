import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@ai-sales/database';
import {
  canTransitionCampaign,
  type CampaignStatus,
  type CreateCampaignInput,
  type UpdateCampaignInput,
} from '@ai-sales/shared';
import { ConflictError, NotFoundError } from '../../lib/errors.js';
import { toJsonUpdate } from '../../lib/json.js';

/**
 * Reglas de negocio de campañas.
 * Toda consulta filtra por `organizationId` (defensa en profundidad además del
 * middleware de tenancy): un recurso de otra organización se comporta como inexistente.
 */

/** Dependencia mínima del servicio: permite probarlo sin levantar la API. */
export type CampaignDb = Pick<FastifyInstance, 'prisma'>;

export const CAMPAIGN_DETAIL_INCLUDE = {
  businessProfile: { select: { id: true, name: true } },
  products: { include: { product: { select: { id: true, name: true, active: true } } } },
  _count: { select: { prospects: true, discoveryRuns: true } },
} satisfies Prisma.CampaignInclude;

export interface CampaignCounts {
  prospects: number;
  discoveryRuns: number;
}

export function campaignSummary<T extends object>(
  campaign: T & { _count?: CampaignCounts },
): Omit<T, '_count'> & { prospectCount: number; discoveryRunCount: number } {
  const { _count, ...rest } = campaign;
  return {
    ...rest,
    prospectCount: _count?.prospects ?? 0,
    discoveryRunCount: _count?.discoveryRuns ?? 0,
  };
}

/** Verifica que el perfil comercial pertenezca a la organización. */
export async function assertProfileInOrganization(
  app: CampaignDb,
  organizationId: string,
  businessProfileId: string,
): Promise<void> {
  const profile = await app.prisma.businessProfile.findFirst({
    where: { id: businessProfileId, organizationId },
    select: { id: true },
  });
  if (!profile) throw new NotFoundError('Perfil comercial no encontrado');
}

/** Verifica que TODOS los productos pertenezcan a la organización; falla si alguno falta. */
export async function assertProductsInOrganization(
  app: CampaignDb,
  organizationId: string,
  productIds: string[],
): Promise<void> {
  if (productIds.length === 0) return;

  const unique = [...new Set(productIds)];
  const found = await app.prisma.product.findMany({
    where: { id: { in: unique }, organizationId },
    select: { id: true },
  });

  if (found.length !== unique.length) {
    const foundIds = new Set(found.map((product) => product.id));
    const missing = unique.filter((id) => !foundIds.has(id));
    throw new NotFoundError(`Producto(s) no encontrado(s) en la organización: ${missing.join(', ')}`);
  }
}

/** Recupera una campaña de la organización o lanza 404. `include` es opcional. */
export async function findCampaign(
  app: CampaignDb,
  organizationId: string,
  campaignId: string,
) {
  const campaign = await app.prisma.campaign.findFirst({
    where: { id: campaignId, organizationId },
    include: CAMPAIGN_DETAIL_INCLUDE,
  });
  if (!campaign) throw new NotFoundError('Campaña no encontrada');
  return campaign;
}

export async function createCampaign(
  app: CampaignDb,
  organizationId: string,
  input: CreateCampaignInput,
) {
  await assertProfileInOrganization(app, organizationId, input.businessProfileId);
  await assertProductsInOrganization(app, organizationId, input.productIds);

  return app.prisma.$transaction(async (tx) => {
    const campaign = await tx.campaign.create({
      data: {
        organizationId,
        businessProfileId: input.businessProfileId,
        name: input.name,
        objective: input.objective,
        targetIndustries: input.targetIndustries,
        targetLocations: toJsonUpdate(input.targetLocations),
        customerProfile: toJsonUpdate(input.customerProfile),
        searchConfig: toJsonUpdate(input.searchConfig),
        limits: toJsonUpdate(input.limits),
        products: input.productIds.length
          ? { create: [...new Set(input.productIds)].map((productId) => ({ productId })) }
          : undefined,
      },
      include: CAMPAIGN_DETAIL_INCLUDE,
    });

    await tx.activity.create({
      data: {
        organizationId,
        activityType: 'OTHER',
        description: `Campaña creada: ${campaign.name}`,
        metadata: { campaignId: campaign.id },
      },
    });

    return campaign;
  });
}

export async function updateCampaign(
  app: CampaignDb,
  organizationId: string,
  campaignId: string,
  input: UpdateCampaignInput,
) {
  const existing = await findCampaign(app, organizationId, campaignId);

  if (input.productIds !== undefined) {
    await assertProductsInOrganization(app, organizationId, input.productIds);
  }

  return app.prisma.$transaction(async (tx) => {
    // Los productos se reemplazan por completo solo si el campo viene en el cuerpo.
    if (input.productIds !== undefined) {
      await tx.campaignProduct.deleteMany({ where: { campaignId: existing.id } });
      if (input.productIds.length > 0) {
        await tx.campaignProduct.createMany({
          data: [...new Set(input.productIds)].map((productId) => ({ campaignId: existing.id, productId })),
          skipDuplicates: true,
        });
      }
    }

    const updated = await tx.campaign.update({
      where: { id: existing.id },
      data: {
        name: input.name,
        objective: input.objective,
        targetIndustries: input.targetIndustries,
        targetLocations: toJsonUpdate(input.targetLocations),
        customerProfile: toJsonUpdate(input.customerProfile),
        searchConfig: toJsonUpdate(input.searchConfig),
        limits: toJsonUpdate(input.limits),
      },
      include: CAMPAIGN_DETAIL_INCLUDE,
    });

    await tx.activity.create({
      data: {
        organizationId,
        activityType: 'OTHER',
        description: `Campaña actualizada: ${updated.name}`,
        metadata: { campaignId: updated.id, fields: Object.keys(input) },
      },
    });

    return updated;
  });
}

export async function changeCampaignStatus(
  app: CampaignDb,
  organizationId: string,
  campaignId: string,
  userId: string,
  nextStatus: CampaignStatus,
) {
  const existing = await findCampaign(app, organizationId, campaignId);
  const current = existing.status as CampaignStatus;

  if (current === nextStatus) {
    throw new ConflictError(`La campaña ya está en estado ${nextStatus}`, 'SAME_CAMPAIGN_STATUS');
  }
  if (!canTransitionCampaign(current, nextStatus)) {
    throw new ConflictError(
      `Transición no permitida: ${current} → ${nextStatus}`,
      'INVALID_CAMPAIGN_TRANSITION',
    );
  }

  return app.prisma.$transaction(async (tx) => {
    const campaign = await tx.campaign.update({
      where: { id: existing.id },
      data: { status: nextStatus },
      include: CAMPAIGN_DETAIL_INCLUDE,
    });

    await tx.activity.create({
      data: {
        organizationId,
        userId,
        activityType: 'CAMPAIGN_STATUS_CHANGED',
        description: `Campaña "${campaign.name}": ${current} → ${nextStatus}`,
        metadata: { campaignId: campaign.id, from: current, to: nextStatus },
      },
    });

    return campaign;
  });
}

/**
 * Elimina (archiva) una campaña.
 * Solo se elimina físicamente si está en DRAFT y sin prospectos ni ejecuciones;
 * en cualquier otro caso se marca COMPLETED con la nota de archivo, conservando
 * prospectos, aprobaciones y ejecuciones históricas.
 */
export async function archiveCampaign(
  app: CampaignDb,
  organizationId: string,
  campaignId: string,
  userId: string,
): Promise<{ archived: true; deleted: boolean; status: CampaignStatus }> {
  const existing = await findCampaign(app, organizationId, campaignId);
  const hasDependents = existing._count.prospects > 0 || existing._count.discoveryRuns > 0;

  if (existing.status === 'DRAFT' && !hasDependents) {
    await app.prisma.campaign.delete({ where: { id: existing.id } });
    return { archived: true, deleted: true, status: 'COMPLETED' };
  }

  const archived = await app.prisma.$transaction(async (tx) => {
    const campaign = await tx.campaign.update({
      where: { id: existing.id },
      data: { status: 'COMPLETED' },
    });
    await tx.activity.create({
      data: {
        organizationId,
        userId,
        activityType: 'OTHER',
        description: `Campaña archivada: ${campaign.name} (estado previo: ${existing.status})`,
        metadata: { campaignId: campaign.id, previousStatus: existing.status, deleted: false },
      },
    });
    return campaign;
  });

  return { archived: true, deleted: false, status: archived.status as CampaignStatus };
}
