import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Membership } from '@ai-sales/database';
import type { Role } from '@ai-sales/shared';
import { hasAtLeastRole } from '@ai-sales/shared';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../lib/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    membership?: Membership;
  }
}

/**
 * PreHandler de tenancy: exige token válido y membresía en `:organizationId`.
 * El identificador de la organización sale SIEMPRE de la ruta, nunca del cuerpo.
 * Responde 404 (no 403) cuando no hay membresía para no filtrar la existencia de la organización.
 */
export function requireMembership(minimumRole: Role = 'VIEWER') {
  return async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    try {
      await request.jwtVerify();
    } catch {
      throw new UnauthorizedError('Autenticación requerida');
    }

    const { organizationId } = request.params as { organizationId?: string };
    if (!organizationId) {
      throw new NotFoundError('Organización no indicada');
    }

    const membership = await request.server.prisma.membership.findUnique({
      where: {
        organizationId_userId: { organizationId, userId: request.user.sub },
      },
    });

    if (!membership) {
      throw new NotFoundError('Organización no encontrada');
    }

    if (!hasAtLeastRole(membership.role as Role, minimumRole)) {
      throw new ForbiddenError('No tiene permisos suficientes en esta organización');
    }

    request.membership = membership;
  };
}

/** Recupera la membresía ya resuelta por `requireMembership`. */
export function membershipOf(request: FastifyRequest): Membership {
  if (!request.membership) {
    throw new UnauthorizedError('Membresía no resuelta');
  }
  return request.membership;
}
