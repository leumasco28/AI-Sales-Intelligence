import type { FastifyInstance } from 'fastify';
import { approvalDecisionSchema } from '@ai-sales/shared';
import { ConflictError, NotFoundError } from '../../lib/errors.js';
import { hashContent } from '../../lib/content-hash.js';
import { parse } from '../../lib/http.js';
import { membershipOf, requireMembership } from '../../middleware/tenant.js';

export async function approvalRoutes(app: FastifyInstance): Promise<void> {
  const base = '/:organizationId/approvals';

  app.get(base, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { status } = request.query as { status?: string };

    const approvals = await app.prisma.approval.findMany({
      where: {
        organizationId: membership.organizationId,
        ...(status ? { status: status as 'PENDING' | 'APPROVED' | 'REJECTED' } : {}),
      },
      orderBy: { createdAt: 'desc' },
      include: {
        prospect: { select: { id: true, companyName: true } },
        reviewer: { select: { id: true, email: true } },
      },
    });
    return reply.send(approvals);
  });

  app.get(`${base}/:approvalId`, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { approvalId } = request.params as { approvalId: string };

    const approval = await app.prisma.approval.findFirst({
      where: { id: approvalId, organizationId: membership.organizationId },
      include: { prospect: true, contact: true, reviewer: { select: { id: true, email: true } } },
    });
    if (!approval) throw new NotFoundError('Aprobación no encontrada');
    return reply.send(approval);
  });

  // Decisión humana. El contenido aprobado es inmutable: se verifica su hash y nunca se reescribe.
  app.post(
    `${base}/:approvalId/decision`,
    { preHandler: [requireMembership('MANAGER')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const { approvalId } = request.params as { approvalId: string };
      const input = parse(approvalDecisionSchema, request.body);

      const approval = await app.prisma.approval.findFirst({
        where: { id: approvalId, organizationId: membership.organizationId },
      });
      if (!approval) throw new NotFoundError('Aprobación no encontrada');
      if (approval.status !== 'PENDING') throw new ConflictError('La aprobación ya fue revisada');

      if (hashContent(approval.content) !== approval.contentHash) {
        throw new ConflictError('El contenido cambió desde su creación: se requiere una nueva aprobación');
      }

      const updated = await app.prisma.approval.update({
        where: { id: approval.id },
        data: {
          status: input.decision,
          approvedBy: request.user.sub,
          reviewedAt: new Date(),
        },
      });

      await app.prisma.activity.create({
        data: {
          organizationId: membership.organizationId,
          prospectId: approval.prospectId,
          userId: request.user.sub,
          activityType: input.decision === 'APPROVED' ? 'APPROVAL_GRANTED' : 'APPROVAL_REJECTED',
          description:
            input.decision === 'APPROVED'
              ? 'Mensaje aprobado (no se envía en esta versión)'
              : 'Mensaje rechazado',
          metadata: { approvalId: approval.id, comment: input.comment ?? null },
        },
      });

      return reply.send(updated);
    },
  );
}
