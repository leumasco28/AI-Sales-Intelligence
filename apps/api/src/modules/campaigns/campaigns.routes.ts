import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  campaignStatusSchema,
  createCampaignSchema,
  paginationQuerySchema,
  updateCampaignSchema,
  updateCampaignStatusSchema,
} from '@ai-sales/shared';
import { parse } from '../../lib/http.js';
import { membershipOf, requireMembership } from '../../middleware/tenant.js';
import {
  archiveCampaign,
  changeCampaignStatus,
  createCampaign,
  findCampaign,
  updateCampaign,
} from './campaigns.service.js';

const listQuerySchema = paginationQuerySchema.extend({
  status: campaignStatusSchema.optional(),
  search: z.string().trim().max(200).optional(),
  businessProfileId: z.string().uuid().optional(),
});

const idParamsSchema = z.object({ organizationId: z.string().uuid(), campaignId: z.string().uuid() });

export async function campaignRoutes(app: FastifyInstance): Promise<void> {
  const base = '/:organizationId/campaigns';

  // El organizationId SIEMPRE proviene de la ruta validada y de la membresía,
  // nunca del cuerpo de la petición.
  app.get(base, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const query = parse(listQuerySchema, request.query);

    const where = {
      organizationId: membership.organizationId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.businessProfileId ? { businessProfileId: query.businessProfileId } : {}),
      ...(query.search ? { name: { contains: query.search, mode: 'insensitive' as const } } : {}),
    };

    const [items, total] = await Promise.all([
      app.prisma.campaign.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          businessProfile: { select: { id: true, name: true } },
          _count: { select: { prospects: true, discoveryRuns: true, products: true } },
        },
      }),
      app.prisma.campaign.count({ where }),
    ]);

    return reply.send({ items, total, page: query.page, pageSize: query.pageSize });
  });

  app.post(base, { preHandler: [requireMembership('MANAGER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const input = parse(createCampaignSchema, request.body);
    const campaign = await createCampaign(app, membership.organizationId, input);
    return reply.code(201).send(campaign);
  });

  app.get(`${base}/:campaignId`, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { campaignId } = parse(idParamsSchema, request.params);
    const campaign = await findCampaign(app, membership.organizationId, campaignId);
    return reply.send(campaign);
  });

  app.patch(`${base}/:campaignId`, { preHandler: [requireMembership('MANAGER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { campaignId } = parse(idParamsSchema, request.params);
    const input = parse(updateCampaignSchema, request.body);
    const campaign = await updateCampaign(app, membership.organizationId, campaignId, input);
    return reply.send(campaign);
  });

  app.patch(
    `${base}/:campaignId/status`,
    { preHandler: [requireMembership('MANAGER')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const { campaignId } = parse(idParamsSchema, request.params);
      const input = parse(updateCampaignStatusSchema, request.body);
      const campaign = await changeCampaignStatus(
        app,
        membership.organizationId,
        campaignId,
        request.user.sub,
        input.status,
      );
      return reply.send(campaign);
    },
  );

  // DELETE = archivar: borra si es seguro, si no conserva el historial.
  app.delete(`${base}/:campaignId`, { preHandler: [requireMembership('MANAGER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { campaignId } = parse(idParamsSchema, request.params);
    const result = await archiveCampaign(app, membership.organizationId, campaignId, request.user.sub);
    return reply.send(result);
  });
}
