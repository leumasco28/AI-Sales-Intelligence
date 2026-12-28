import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createProspectSchema, paginationQuerySchema, prospectStatusSchema } from '@ai-sales/shared';
import { NotFoundError } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { membershipOf, requireMembership } from '../../middleware/tenant.js';
import { importProspectsFromCsv, upsertProspect } from './prospects.service.js';

const listQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(200).optional(),
  status: prospectStatusSchema.optional(),
});

const importSchema = z.object({ csv: z.string().min(1, 'El CSV está vacío').max(5_000_000) });

const updateProspectSchema = z
  .object({
    companyName: z.string().trim().min(2).max(200).optional(),
    website: z.string().trim().url().max(2000).optional(),
    industry: z.string().trim().max(150).optional(),
    description: z.string().max(5000).optional(),
    city: z.string().trim().max(100).optional(),
    country: z.string().trim().max(100).optional(),
    score: z.number().int().min(0).max(100).nullable().optional(),
    status: prospectStatusSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Debe enviar al menos un campo' });

export async function prospectRoutes(app: FastifyInstance): Promise<void> {
  const base = '/:organizationId/prospects';

  app.get(base, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const query = parse(listQuerySchema, request.query);

    const where = {
      organizationId: membership.organizationId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { companyName: { contains: query.search, mode: 'insensitive' as const } },
              { domain: { contains: query.search, mode: 'insensitive' as const } },
              { city: { contains: query.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      app.prisma.prospect.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { _count: { select: { contacts: true, sources: true } } },
      }),
      app.prisma.prospect.count({ where }),
    ]);

    return reply.send({
      items: items.map(({ _count, ...prospect }) => ({
        ...prospect,
        contactCount: _count.contacts,
        sourceCount: _count.sources,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    });
  });

  app.post(base, { preHandler: [requireMembership('RESEARCHER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const input = parse(createProspectSchema, request.body);

    const { prospect, created } = await upsertProspect(app, {
      organizationId: membership.organizationId,
      ...input,
    });

    await app.prisma.activity.create({
      data: {
        organizationId: membership.organizationId,
        prospectId: prospect.id,
        userId: request.user.sub,
        activityType: created ? 'PROSPECT_CREATED' : 'PROSPECT_UPDATED',
        description: created ? `Prospecto creado: ${prospect.companyName}` : `Prospecto actualizado: ${prospect.companyName}`,
      },
    });

    return reply.code(created ? 201 : 200).send({ ...prospect, created });
  });

  // Importación CSV: alternativa sin costo a la búsqueda automatizada.
  app.post(`${base}/import`, { preHandler: [requireMembership('RESEARCHER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const input = parse(importSchema, request.body);
    const result = await importProspectsFromCsv(app, membership.organizationId, input.csv);
    return reply.send(result);
  });

  app.get(`${base}/:prospectId`, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { prospectId } = request.params as { prospectId: string };

    const prospect = await app.prisma.prospect.findFirst({
      where: { id: prospectId, organizationId: membership.organizationId },
      include: {
        contacts: { orderBy: { createdAt: 'asc' } },
        sources: { orderBy: { accessedAt: 'desc' }, take: 50 },
        researchReports: { orderBy: { createdAt: 'desc' }, take: 10 },
        approvals: { orderBy: { createdAt: 'desc' }, take: 10 },
        activities: { orderBy: { createdAt: 'desc' }, take: 20 },
        // Historial de correcciones manuales (Fase 4 lo muestra en la revisión).
        corrections: {
          orderBy: { createdAt: 'desc' },
          take: 50,
          include: { user: { select: { id: true, email: true } } },
        },
      },
    });
    if (!prospect) throw new NotFoundError('Prospecto no encontrado');
    return reply.send(prospect);
  });

  app.patch(`${base}/:prospectId`, { preHandler: [requireMembership('RESEARCHER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { prospectId } = request.params as { prospectId: string };
    const input = parse(updateProspectSchema, request.body);

    const existing = await app.prisma.prospect.findFirst({
      where: { id: prospectId, organizationId: membership.organizationId },
    });
    if (!existing) throw new NotFoundError('Prospecto no encontrado');

    const updated = await app.prisma.prospect.update({ where: { id: existing.id }, data: input });

    await app.prisma.activity.create({
      data: {
        organizationId: membership.organizationId,
        prospectId: updated.id,
        userId: request.user.sub,
        activityType: 'PROSPECT_UPDATED',
        description: `Campos actualizados: ${Object.keys(input).join(', ')}`,
        metadata: input,
      },
    });

    return reply.send(updated);
  });
}
