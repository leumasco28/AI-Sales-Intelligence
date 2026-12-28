import type { FastifyInstance } from 'fastify';
import { paginationQuerySchema } from '@ai-sales/shared';
import { parse } from '../../lib/http.js';
import { membershipOf, requireMembership } from '../../middleware/tenant.js';

export async function activityRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/:organizationId/activities',
    { preHandler: [requireMembership('VIEWER')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const query = parse(paginationQuerySchema, request.query);

      const where = { organizationId: membership.organizationId };
      const [items, total] = await Promise.all([
        app.prisma.activity.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          include: {
            user: { select: { id: true, email: true } },
            prospect: { select: { id: true, companyName: true } },
          },
        }),
        app.prisma.activity.count({ where }),
      ]);

      return reply.send({ items, total, page: query.page, pageSize: query.pageSize });
    },
  );
}
