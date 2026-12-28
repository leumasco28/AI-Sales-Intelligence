import type { FastifyInstance } from 'fastify';
import {
  createOrganizationSchema,
  inviteMemberSchema,
  updateMemberRoleSchema,
  updateOrganizationSchema,
} from '@ai-sales/shared';
import { ConflictError, ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { slugify } from '../../lib/slug.js';
import { membershipOf, requireMembership } from '../../middleware/tenant.js';

async function uniqueSlug(app: FastifyInstance, base: string): Promise<string> {
  const seed = base.length > 0 ? base.slice(0, 90) : 'organizacion';
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = attempt === 0 ? seed : `${seed}-${attempt + 1}`;
    const exists = await app.prisma.organization.findUnique({ where: { slug: candidate } });
    if (!exists) return candidate;
  }
  throw new ConflictError('No fue posible generar un slug único');
}

function toOrganizationSummary(organization: {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdAt: Date;
}, role: string) {
  return {
    id: organization.id,
    name: organization.name,
    slug: organization.slug,
    status: organization.status,
    createdAt: organization.createdAt,
    role,
  };
}

export async function organizationRoutes(app: FastifyInstance): Promise<void> {
  // Organizaciones del usuario autenticado.
  app.get('/', { preHandler: [app.authenticate] }, async (request, reply) => {
    const memberships = await app.prisma.membership.findMany({
      where: { userId: request.user.sub },
      include: { organization: true },
      orderBy: { createdAt: 'asc' },
    });
    return reply.send(memberships.map((m) => toOrganizationSummary(m.organization, m.role)));
  });

  // Cualquier usuario autenticado puede crear una organización (queda como admin).
  app.post('/', { preHandler: [app.authenticate] }, async (request, reply) => {
    const input = parse(createOrganizationSchema, request.body);
    const slug = input.slug ?? (await uniqueSlug(app, slugify(input.name)));

    const organization = await app.prisma.$transaction(async (tx) => {
      const created = await tx.organization.create({ data: { name: input.name, slug } });
      await tx.membership.create({
        data: { organizationId: created.id, userId: request.user.sub, role: 'ORGANIZATION_ADMIN' },
      });
      return created;
    });

    return reply.code(201).send(toOrganizationSummary(organization, 'ORGANIZATION_ADMIN'));
  });

  app.get(
    '/:organizationId',
    { preHandler: [requireMembership('VIEWER')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const organization = await app.prisma.organization.findUnique({
        where: { id: membership.organizationId },
      });
      if (!organization) throw new NotFoundError('Organización no encontrada');
      return reply.send(toOrganizationSummary(organization, membership.role));
    },
  );

  app.patch(
    '/:organizationId',
    { preHandler: [requireMembership('ORGANIZATION_ADMIN')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const input = parse(updateOrganizationSchema, request.body);
      const organization = await app.prisma.organization.update({
        where: { id: membership.organizationId },
        data: input,
      });
      return reply.send(toOrganizationSummary(organization, membership.role));
    },
  );

  app.get(
    '/:organizationId/members',
    { preHandler: [requireMembership('VIEWER')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const members = await app.prisma.membership.findMany({
        where: { organizationId: membership.organizationId },
        include: { user: { select: { id: true, email: true, fullName: true, isActive: true } } },
        orderBy: { createdAt: 'asc' },
      });
      return reply.send(
        members.map((m) => ({
          userId: m.userId,
          role: m.role,
          email: m.user.email,
          fullName: m.user.fullName,
          isActive: m.user.isActive,
          joinedAt: m.createdAt,
        })),
      );
    },
  );

  // Incorpora a un usuario YA registrado por correo (no envía correos en el MVP).
  app.post(
    '/:organizationId/members',
    { preHandler: [requireMembership('ORGANIZATION_ADMIN')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const input = parse(inviteMemberSchema, request.body);

      const user = await app.prisma.user.findUnique({ where: { email: input.email } });
      if (!user) {
        throw new NotFoundError('No existe un usuario registrado con ese correo');
      }

      const exists = await app.prisma.membership.findUnique({
        where: { organizationId_userId: { organizationId: membership.organizationId, userId: user.id } },
      });
      if (exists) throw new ConflictError('El usuario ya pertenece a la organización');

      const created = await app.prisma.membership.create({
        data: { organizationId: membership.organizationId, userId: user.id, role: input.role },
      });
      return reply.code(201).send({ userId: created.userId, role: created.role });
    },
  );

  app.patch(
    '/:organizationId/members/:userId',
    { preHandler: [requireMembership('ORGANIZATION_ADMIN')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const { userId } = request.params as { userId: string };
      const input = parse(updateMemberRoleSchema, request.body);

      const target = await app.prisma.membership.findUnique({
        where: { organizationId_userId: { organizationId: membership.organizationId, userId } },
      });
      if (!target) throw new NotFoundError('Miembro no encontrado');

      // Evita que un admin se quite a sí mismo el rol y deje la organización sin administrador.
      if (userId === request.user.sub && input.role !== 'ORGANIZATION_ADMIN' && input.role !== 'SUPERADMIN') {
        const admins = await app.prisma.membership.count({
          where: {
            organizationId: membership.organizationId,
            role: { in: ['ORGANIZATION_ADMIN', 'SUPERADMIN'] },
          },
        });
        if (admins <= 1) {
          throw new ForbiddenError('La organización debe conservar al menos un administrador');
        }
      }

      const updated = await app.prisma.membership.update({
        where: { id: target.id },
        data: { role: input.role },
      });
      return reply.send({ userId: updated.userId, role: updated.role });
    },
  );

  app.delete(
    '/:organizationId/members/:userId',
    { preHandler: [requireMembership('ORGANIZATION_ADMIN')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const { userId } = request.params as { userId: string };

      const target = await app.prisma.membership.findUnique({
        where: { organizationId_userId: { organizationId: membership.organizationId, userId } },
      });
      if (!target) throw new NotFoundError('Miembro no encontrado');

      const admins = await app.prisma.membership.count({
        where: {
          organizationId: membership.organizationId,
          role: { in: ['ORGANIZATION_ADMIN', 'SUPERADMIN'] },
        },
      });
      if (admins <= 1 && (target.role === 'ORGANIZATION_ADMIN' || target.role === 'SUPERADMIN')) {
        throw new ForbiddenError('La organización debe conservar al menos un administrador');
      }

      await app.prisma.membership.delete({ where: { id: target.id } });
      return reply.code(204).send();
    },
  );
}
