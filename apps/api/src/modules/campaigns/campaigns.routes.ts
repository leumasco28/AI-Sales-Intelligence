import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { updateCampaignStatusSchema } from '@ai-sales/shared';
import { NotFoundError } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { toInputJson } from '../../lib/json.js';
import { membershipOf, requireMembership } from '../../middleware/tenant.js';

// Esquema heredado de la API actual. En la Fase 2 se reemplaza por el contrato
// compartido `createCampaignSchema` (industrias, ubicaciones, searchConfig, limits).
const legacyCreateCampaignSchema = z.object({
  businessProfileId: z.string().uuid(),
  name: z.string().trim().min(2).max(150),
  objective: z.string().max(5000).optional(),
  targetSegment: z.record(z.unknown()).optional(),
  location: z.record(z.unknown()).optional(),
});

export async function campaignRoutes(app: FastifyInstance): Promise<void> {
  const base = '/:organizationId/campaigns';

  app.get(base, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const campaigns = await app.prisma.campaign.findMany({
      where: { organizationId: membership.organizationId },
      orderBy: { createdAt: 'desc' },
      include: {
        businessProfile: { select: { id: true, name: true } },
        _count: { select: { prospects: true } },
      },
    });
    return reply.send(
      campaigns.map(({ _count, ...campaign }) => ({ ...campaign, prospectCount: _count.prospects })),
    );
  });

  app.post(base, { preHandler: [requireMembership('MANAGER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const input = parse(legacyCreateCampaignSchema, request.body);

    const profile = await app.prisma.businessProfile.findFirst({
      where: { id: input.businessProfileId, organizationId: membership.organizationId },
      select: { id: true },
    });
    if (!profile) throw new NotFoundError('Perfil comercial no encontrado');

    const campaign = await app.prisma.campaign.create({
      data: {
        organizationId: membership.organizationId,
        businessProfileId: input.businessProfileId,
        name: input.name,
        objective: input.objective,
        targetSegment: toInputJson(input.targetSegment),
        location: toInputJson(input.location),
      },
    });
    return reply.code(201).send(campaign);
  });

  app.get(`${base}/:campaignId`, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { campaignId } = request.params as { campaignId: string };

    const campaign = await app.prisma.campaign.findFirst({
      where: { id: campaignId, organizationId: membership.organizationId },
      include: {
        businessProfile: true,
        prospects: { include: { prospect: true }, take: 200 },
        agentRuns: { orderBy: { createdAt: 'desc' }, take: 20 },
      },
    });
    if (!campaign) throw new NotFoundError('Campaña no encontrada');
    return reply.send(campaign);
  });

  app.patch(`${base}/:campaignId/status`, { preHandler: [requireMembership('MANAGER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { campaignId } = request.params as { campaignId: string };
    const input = parse(updateCampaignStatusSchema, request.body);

    const existing = await app.prisma.campaign.findFirst({
      where: { id: campaignId, organizationId: membership.organizationId },
    });
    if (!existing) throw new NotFoundError('Campaña no encontrada');

    const campaign = await app.prisma.campaign.update({
      where: { id: existing.id },
      data: { status: input.status },
    });

    await app.prisma.activity.create({
      data: {
        organizationId: membership.organizationId,
        userId: request.user.sub,
        activityType: 'CAMPAIGN_STATUS_CHANGED',
        description: `Campaña "${campaign.name}": ${existing.status} → ${campaign.status}`,
        metadata: { campaignId: campaign.id, from: existing.status, to: campaign.status },
      },
    });

    return reply.send(campaign);
  });
}
