import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  createDiscoveryRunSchema,
  listCampaignProspectsSchema,
  paginationQuerySchema,
  reviewCandidateSchema,
} from '@ai-sales/shared';
import { parse } from '../../lib/http.js';
import { NotFoundError } from '../../lib/errors.js';
import { membershipOf, requireMembership } from '../../middleware/tenant.js';
import { cancelDiscoveryRun, createDiscoveryRun, type DiscoveryQueue } from './discovery.service.js';
import { reviewCandidate } from './review.service.js';

export interface DiscoveryRoutesOptions {
  queue: DiscoveryQueue;
}

const orgParams = z.object({ organizationId: z.string().uuid() });
const campaignParams = orgParams.extend({ campaignId: z.string().uuid() });
const runParams = orgParams.extend({ runId: z.string().uuid() });
const candidateParams = campaignParams.extend({ prospectId: z.string().uuid() });
const runListQuery = paginationQuerySchema.extend({ status: z.string().max(30).optional() });

export async function discoveryRoutes(
  app: FastifyInstance,
  options: DiscoveryRoutesOptions,
): Promise<void> {
  const { queue } = options;
  const base = '/:organizationId/campaigns/:campaignId';

  // Crea y encola una ejecución (idempotente por idempotencyKey o cabecera Idempotency-Key).
  app.post(`${base}/discovery-runs`, { preHandler: [requireMembership('RESEARCHER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { organizationId, campaignId } = parse(campaignParams, request.params);
    if (organizationId !== membership.organizationId) throw new NotFoundError('Organización no encontrada');

    const input = parse(createDiscoveryRunSchema, request.body ?? {});
    const header = request.headers['idempotency-key'];
    const result = await createDiscoveryRun(
      app,
      queue,
      organizationId,
      campaignId,
      input,
      request.user.sub,
      typeof header === 'string' ? header : undefined,
    );
    return reply.code(result.replayed ? 200 : 202).send(result.run);
  });

  app.get(`${base}/discovery-runs`, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { campaignId } = parse(campaignParams, request.params);
    const query = parse(runListQuery, request.query);

    const where = {
      campaignId,
      organizationId: membership.organizationId,
      ...(query.status ? { status: query.status as never } : {}),
    };
    const [items, total] = await Promise.all([
      app.prisma.discoveryRun.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      app.prisma.discoveryRun.count({ where }),
    ]);
    return reply.send({ items, total, page: query.page, pageSize: query.pageSize });
  });

  // Candidatos de la campaña (resultados del discovery) con su estado de revisión.
  app.get(`${base}/prospects`, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { campaignId } = parse(campaignParams, request.params);
    const query = parse(listCampaignProspectsSchema, request.query);

    const campaign = await app.prisma.campaign.findFirst({
      where: { id: campaignId, organizationId: membership.organizationId },
      select: { id: true },
    });
    if (!campaign) throw new NotFoundError('Campaña no encontrada');

    const where = {
      campaignId,
      ...(query.reviewStatus ? { reviewStatus: query.reviewStatus } : {}),
      ...(query.discoveryRunId ? { discoveryRunId: query.discoveryRunId } : {}),
    };
    const [items, total] = await Promise.all([
      app.prisma.campaignProspect.findMany({
        where,
        orderBy: { addedAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { prospect: true },
      }),
      app.prisma.campaignProspect.count({ where }),
    ]);
    return reply.send({ items, total, page: query.page, pageSize: query.pageSize });
  });

  // Revisión humana: aceptar, descartar y/o corregir datos.
  app.patch(
    `${base}/prospects/:prospectId/review`,
    { preHandler: [requireMembership('RESEARCHER')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const { organizationId, campaignId, prospectId } = parse(candidateParams, request.params);
      if (organizationId !== membership.organizationId) throw new NotFoundError('Organización no encontrada');

      const input = parse(reviewCandidateSchema, request.body);
      const result = await reviewCandidate(
        app,
        organizationId,
        campaignId,
        prospectId,
        request.user.sub,
        input,
      );
      return reply.send(result);
    },
  );

  // Consulta de una ejecución (estado, estadísticas y errores por proveedor).
  app.get('/:organizationId/discovery-runs/:runId', { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { runId } = parse(runParams, request.params);

    const run = await app.prisma.discoveryRun.findFirst({
      where: { id: runId, organizationId: membership.organizationId },
      include: { campaign: { select: { id: true, name: true } } },
    });
    if (!run) throw new NotFoundError('Ejecución no encontrada');
    return reply.send(run);
  });

  // Estadísticas de la ejecución.
  app.get('/:organizationId/discovery-runs/:runId/stats', { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { runId } = parse(runParams, request.params);

    const run = await app.prisma.discoveryRun.findFirst({
      where: { id: runId, organizationId: membership.organizationId },
      select: {
        id: true,
        status: true,
        foundCount: true,
        createdCount: true,
        enrichedCount: true,
        duplicateCount: true,
        invalidCount: true,
        providerStats: true,
        attempts: true,
        startedAt: true,
        finishedAt: true,
      },
    });
    if (!run) throw new NotFoundError('Ejecución no encontrada');
    return reply.send(run);
  });

  // Resultados: candidatos generados por esta ejecución.
  app.get('/:organizationId/discovery-runs/:runId/results', { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { runId } = parse(runParams, request.params);
    const query = parse(paginationQuerySchema, request.query);

    const run = await app.prisma.discoveryRun.findFirst({
      where: { id: runId, organizationId: membership.organizationId },
      select: { id: true },
    });
    if (!run) throw new NotFoundError('Ejecución no encontrada');

    const [items, total] = await Promise.all([
      app.prisma.campaignProspect.findMany({
        where: { discoveryRunId: runId },
        orderBy: { addedAt: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { prospect: { include: { sources: true } } },
      }),
      app.prisma.campaignProspect.count({ where: { discoveryRunId: runId } }),
    ]);
    return reply.send({ items, total, page: query.page, pageSize: query.pageSize });
  });

  // Cancelación controlada (no elimina el registro histórico).
  app.post('/:organizationId/discovery-runs/:runId/cancel', { preHandler: [requireMembership('RESEARCHER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { organizationId, runId } = parse(runParams, request.params);
    if (organizationId !== membership.organizationId) throw new NotFoundError('Organización no encontrada');

    const result = await cancelDiscoveryRun(app, queue, organizationId, runId, request.user.sub);
    return reply.code(result.status === 'CANCELLED' ? 200 : 202).send(result);
  });
}
