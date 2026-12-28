import type { FastifyInstance } from 'fastify';
import { createProductSchema, updateProductSchema } from '@ai-sales/shared';
import { NotFoundError } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { membershipOf, requireMembership } from '../../middleware/tenant.js';

export async function productRoutes(app: FastifyInstance): Promise<void> {
  const base = '/:organizationId/profiles/:profileId/products';

  async function assertProfile(app_: FastifyInstance, organizationId: string, profileId: string) {
    const profile = await app_.prisma.businessProfile.findFirst({
      where: { id: profileId, organizationId },
      select: { id: true },
    });
    if (!profile) throw new NotFoundError('Perfil comercial no encontrado');
    return profile;
  }

  app.get(base, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { profileId } = request.params as { profileId: string };
    await assertProfile(app, membership.organizationId, profileId);

    const products = await app.prisma.product.findMany({
      where: { businessProfileId: profileId, organizationId: membership.organizationId },
      orderBy: { createdAt: 'asc' },
    });
    return reply.send(products);
  });

  app.post(base, { preHandler: [requireMembership('MANAGER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { profileId } = request.params as { profileId: string };
    await assertProfile(app, membership.organizationId, profileId);

    const input = parse(createProductSchema, request.body);
    const product = await app.prisma.product.create({
      data: {
        organizationId: membership.organizationId,
        businessProfileId: profileId,
        name: input.name,
        description: input.description,
        price: input.price,
        currency: input.currency,
        active: input.active,
      },
    });
    return reply.code(201).send(product);
  });

  app.patch(`${base}/:productId`, { preHandler: [requireMembership('MANAGER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { profileId, productId } = request.params as { profileId: string; productId: string };

    const product = await app.prisma.product.findFirst({
      where: { id: productId, businessProfileId: profileId, organizationId: membership.organizationId },
    });
    if (!product) throw new NotFoundError('Producto no encontrado');

    const input = parse(updateProductSchema, request.body);
    const updated = await app.prisma.product.update({ where: { id: product.id }, data: input });
    return reply.send(updated);
  });

  app.delete(
    `${base}/:productId`,
    { preHandler: [requireMembership('ORGANIZATION_ADMIN')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const { profileId, productId } = request.params as { profileId: string; productId: string };

      const product = await app.prisma.product.findFirst({
        where: { id: productId, businessProfileId: profileId, organizationId: membership.organizationId },
      });
      if (!product) throw new NotFoundError('Producto no encontrado');

      await app.prisma.product.delete({ where: { id: product.id } });
      return reply.code(204).send();
    },
  );
}
