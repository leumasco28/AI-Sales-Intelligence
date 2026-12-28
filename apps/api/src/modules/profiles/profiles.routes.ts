import type { FastifyInstance } from 'fastify';
import {
  createBusinessProfileSchema,
  updateBusinessProfileSchema,
} from '@ai-sales/shared';
import { NotFoundError } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { toInputJson } from '../../lib/json.js';
import { membershipOf, requireMembership } from '../../middleware/tenant.js';

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  const base = '/:organizationId/profiles';

  app.get(base, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const profiles = await app.prisma.businessProfile.findMany({
      where: { organizationId: membership.organizationId },
      include: { _count: { select: { products: true, campaigns: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return reply.send(
      profiles.map(({ _count, ...profile }) => ({
        ...profile,
        productCount: _count.products,
        campaignCount: _count.campaigns,
      })),
    );
  });

  app.post(base, { preHandler: [requireMembership('MANAGER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const input = parse(createBusinessProfileSchema, request.body);
    const profile = await app.prisma.businessProfile.create({
      data: {
        organizationId: membership.organizationId,
        name: input.name,
        description: input.description,
        valueProposition: input.valueProposition,
        targetAudience: toInputJson(input.targetAudience),
        geographicCoverage: toInputJson(input.geographicCoverage),
      },
    });
    return reply.code(201).send(profile);
  });

  app.get(`${base}/:profileId`, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { profileId } = request.params as { profileId: string };
    const profile = await app.prisma.businessProfile.findFirst({
      where: { id: profileId, organizationId: membership.organizationId },
      include: { products: { orderBy: { createdAt: 'asc' } } },
    });
    if (!profile) throw new NotFoundError('Perfil comercial no encontrado');
    return reply.send(profile);
  });

  app.patch(`${base}/:profileId`, { preHandler: [requireMembership('MANAGER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { profileId } = request.params as { profileId: string };
    const input = parse(updateBusinessProfileSchema, request.body);

    const existing = await app.prisma.businessProfile.findFirst({
      where: { id: profileId, organizationId: membership.organizationId },
    });
    if (!existing) throw new NotFoundError('Perfil comercial no encontrado');

    const profile = await app.prisma.businessProfile.update({
      where: { id: existing.id },
      data: {
        name: input.name,
        description: input.description,
        valueProposition: input.valueProposition,
        targetAudience: toInputJson(input.targetAudience),
        geographicCoverage: toInputJson(input.geographicCoverage),
      },
    });
    return reply.send(profile);
  });

  app.delete(`${base}/:profileId`, { preHandler: [requireMembership('ORGANIZATION_ADMIN')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { profileId } = request.params as { profileId: string };

    const existing = await app.prisma.businessProfile.findFirst({
      where: { id: profileId, organizationId: membership.organizationId },
    });
    if (!existing) throw new NotFoundError('Perfil comercial no encontrado');

    await app.prisma.businessProfile.delete({ where: { id: existing.id } });
    return reply.code(204).send();
  });
}
