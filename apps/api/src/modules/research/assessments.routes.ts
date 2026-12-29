import type { FastifyInstance } from 'fastify';
import {
  createRubric,
  getActiveRubric,
  listAssessments,
  reviewAssessment,
  runBusinessAssessment,
} from '@ai-sales/database';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { membershipOf, requireMembership } from '../../middleware/tenant.js';
import {
  assessmentIdParams,
  assessmentParams,
  createRubricBody,
  reviewAssessmentBody,
  runAssessmentBody,
} from './assessments.validation.js';
import { describeDomainError } from './research.validation.js';

/** Convierte un error de dominio en AppError con status adecuado. */
function rethrowDomainError(error: unknown): never {
  const described = describeDomainError(error);
  if (described) throw new AppError(described.status, described.code, described.message);
  throw error;
}

/**
 * Evaluaciones comerciales por negocio (Sprint 04).
 * Cada negocio tiene su rúbrica versionada; una evaluación nunca modifica otra y
 * la aprobación es siempre humana.
 */
export async function assessmentsRoutes(app: FastifyInstance): Promise<void> {
  const base = '/:organizationId';

  // --- Rúbricas -----------------------------------------------------------

  app.post(`${base}/rubrics`, { preHandler: [requireMembership('MANAGER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const input = parse(createRubricBody, request.body);

    const created = await app.prisma.$transaction((tx) =>
      createRubric(tx, {
        organizationId: membership.organizationId,
        businessProfileId: input.businessProfileId,
        name: input.name,
        criteria: input.criteria,
        createdBy: request.user.sub,
      }),
    );
    return reply.code(201).send(created);
  });

  app.get(`${base}/rubrics`, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const businessProfileId = (request.query as { businessProfileId?: string })?.businessProfileId;
    const items = await app.prisma.businessAssessmentRubric.findMany({
      where: {
        organizationId: membership.organizationId,
        ...(businessProfileId ? { businessProfileId } : {}),
      },
      orderBy: [{ businessProfileId: 'asc' }, { version: 'desc' }],
      select: { id: true, businessProfileId: true, name: true, version: true, active: true, criteria: true, createdAt: true },
    });
    return reply.send({ items });
  });

  // --- Evaluaciones -------------------------------------------------------

  app.post(`${base}/prospects/:prospectId/assessments`, { preHandler: [requireMembership('RESEARCHER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { prospectId } = parse(assessmentParams, request.params);
    const input = parse(runAssessmentBody, request.body);

    const rubric = input.rubricId
      ? await app.prisma.businessAssessmentRubric.findFirst({
          where: { id: input.rubricId, organizationId: membership.organizationId },
          select: { id: true },
        })
      : await app.prisma.$transaction((tx) =>
          getActiveRubric(tx, membership.organizationId, input.businessProfileId),
        );
    if (!rubric) throw new NotFoundError('Rúbrica activa no encontrada para el negocio');

    try {
      const result = await runBusinessAssessment(app.prisma, {
        organizationId: membership.organizationId,
        prospectId,
        businessProfileId: input.businessProfileId,
        researchRunId: input.researchRunId ?? null,
        rubricId: rubric.id,
        proposal: input.proposal,
        createdBy: request.user.sub,
      });
      return reply.code(201).send(result);
    } catch (error) {
      rethrowDomainError(error);
    }
  });

  app.get(`${base}/prospects/:prospectId/assessments`, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { prospectId } = parse(assessmentParams, request.params);

    const prospect = await app.prisma.prospect.findFirst({
      where: { id: prospectId, organizationId: membership.organizationId },
      select: { id: true },
    });
    if (!prospect) throw new NotFoundError('Prospecto no encontrado');

    const items = await app.prisma.$transaction((tx) =>
      listAssessments(tx, membership.organizationId, prospectId),
    );
    // Separadas por negocio: cada evaluación indica su perfil.
    return reply.send({ items });
  });

  app.patch(`${base}/assessments/:assessmentId/review`, { preHandler: [requireMembership('MANAGER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { assessmentId } = parse(assessmentIdParams, request.params);
    const input = parse(reviewAssessmentBody, request.body);

    try {
      const result = await app.prisma.$transaction((tx) =>
        reviewAssessment(tx, {
          organizationId: membership.organizationId,
          assessmentId,
          userId: request.user.sub,
          decision: input.decision,
          note: input.note,
        }),
      );
      return reply.send(result);
    } catch (error) {
      // Una evaluación de otra organización responde 404, nunca 403.
      rethrowDomainError(error);
    }
  });
}
