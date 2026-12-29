import type { FastifyInstance } from 'fastify';
import type { Queue } from 'bullmq';
import type { Prisma } from '@ai-sales/database';
import {
  createPendingResearchRun,
  getCorrectionHistory,
  requestResearchRunCancellation,
  reviewFinding,
  upsertResearchSource,
} from '@ai-sales/database';
import type { ResearchJobData } from '@ai-sales/workflows';
import { enqueueResearchRun } from '@ai-sales/workflows';
import type { Role } from '@ai-sales/shared';
import { AppError, ConflictError, NotFoundError } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { membershipOf, requireMembership } from '../../middleware/tenant.js';
import {
  createRunBodySchema,
  describeDomainError,
  findingParams,
  isCancellable,
  listFindingsQuery,
  listRunsQuery,
  manualSourceBody,
  prospectParams,
  resolveCampaignLimits,
  resolveResearchConfig,
  reviewBodySchema,
  runParams,
} from './research.validation.js';

export interface ResearchRoutesOptions {
  queue: Queue<ResearchJobData> | null;
}

/** Roles que pueden fijar VERIFIED_FACT (el servicio de revisión lo vuelve a validar). */
const VERIFIER_ROLES: readonly Role[] = ['MANAGER', 'ORGANIZATION_ADMIN', 'SUPERADMIN'];

/** Convierte un error de dominio en AppError con status adecuado (o lo deja pasar). */
function rethrowDomainError(error: unknown): never {
  const described = describeDomainError(error);
  if (described) throw new AppError(described.status, described.code, described.message);
  throw error;
}

/**
 * Research HTTP API (Sprint 03, Fase 4).
 * Toda ruta pasa por `requireMembership`: la organización sale de la ruta validada y de la
 * membresía, nunca del cuerpo. Los recursos de otra organización responden 404.
 */
export async function researchRoutes(
  app: FastifyInstance,
  options: ResearchRoutesOptions,
): Promise<void> {
  const { queue } = options;
  const base = '/:organizationId';

  // --- Ejecuciones ---------------------------------------------------------

  app.post(
    `${base}/prospects/:prospectId/research-runs`,
    { preHandler: [requireMembership('RESEARCHER')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const { prospectId } = parse(prospectParams, request.params);
      const input = parse(createRunBodySchema, request.body ?? {});
      const organizationId = membership.organizationId;

      // La campaña (opcional) debe ser de la organización; su configuración y límites aplican.
      let campaignConfig: unknown = null;
      let campaignLimits: unknown = null;
      if (input.campaignId) {
        const campaign = await app.prisma.campaign.findFirst({
          where: { id: input.campaignId, organizationId },
          select: { researchConfig: true, limits: true },
        });
        if (!campaign) throw new NotFoundError('Campaña no encontrada');
        campaignConfig = campaign.researchConfig;
        campaignLimits = campaign.limits;
      }

      const config = resolveResearchConfig(input, campaignConfig);
      const limits = resolveCampaignLimits(campaignLimits);

      const runCount = await app.prisma.researchRun.count({ where: { prospectId, organizationId } });
      // Cuota propia de Research: no reutiliza los límites de Discovery.
      const organization = await app.prisma.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { maxResearchRunsPerProspect: true },
      });
      if (runCount >= organization.maxResearchRunsPerProspect) {
        throw new ConflictError(
          `Límite de ejecuciones de investigación por prospecto alcanzado (${organization.maxResearchRunsPerProspect})`,
          'RESEARCH_RUN_LIMIT_EXCEEDED',
        );
      }

      const { run, replayed } = await createPendingResearchRun(app.prisma, {
        organizationId,
        prospectId,
        campaignId: input.campaignId ?? null,
        idempotencyKey: input.idempotencyKey ?? crypto.randomUUID(),
        providers: input.providers ?? config.providers,
        config,
        inputNotes: input.notes ?? null,
        inputCsv: input.csv ?? null,
        createdBy: request.user.sub,
      });

      if (replayed) {
        // `queued` refleja si el trabajo existe realmente en la cola, no una suposición.
        const job = queue ? await queue.getJob(run.id) : undefined;
        return reply.code(200).send({ ...run, replayed: true, queued: Boolean(job) });
      }

      if (!queue) {
        return reply.code(202).send({
          ...run,
          replayed: false,
          queued: false,
          detail: 'Ejecución registrada en espera; el procesamiento asíncrono se habilita en la Fase 5.',
        });
      }

      const jobId = await enqueueResearchRun(queue, { organizationId, researchRunId: run.id });
      await app.prisma.researchRun.update({ where: { id: run.id }, data: { bullJobId: jobId } });
      return reply.code(202).send({ ...run, replayed: false, queued: true });
    },
  );

  app.get(
    `${base}/prospects/:prospectId/research-runs`,
    { preHandler: [requireMembership('VIEWER')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const { prospectId } = parse(prospectParams, request.params);
      const query = parse(listRunsQuery, request.query);
      const organizationId = membership.organizationId;

      const prospect = await app.prisma.prospect.findFirst({
        where: { id: prospectId, organizationId },
        select: { id: true },
      });
      if (!prospect) throw new NotFoundError('Prospecto no encontrado');

      const where = {
        prospectId,
        organizationId,
        ...(query.status ? { status: query.status as never } : {}),
      };
      const [items, total] = await Promise.all([
        app.prisma.researchRun.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: {
            id: true, status: true, providers: true, attempts: true, sourcesCount: true,
            findingsCount: true, missingCount: true, errorMessage: true, createdAt: true,
            startedAt: true, finishedAt: true, cancelRequestedAt: true,
          },
        }),
        app.prisma.researchRun.count({ where }),
      ]);
      return reply.send({ items, total, page: query.page, pageSize: query.pageSize });
    },
  );

  // Las rutas siguientes no llevan prospecto: cada consulta vuelve a filtrar por organización.

  app.get(`${base}/research-runs/:runId`, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { runId } = parse(runParams, request.params);

    const run = await app.prisma.researchRun.findFirst({
      where: { id: runId, organizationId: membership.organizationId },
      include: {
        prospect: { select: { id: true, companyName: true } },
        campaign: { select: { id: true, name: true } },
      },
    });
    if (!run) throw new NotFoundError('Ejecución no encontrada');
    return reply.send(run);
  });

  app.get(`${base}/research-runs/:runId/stats`, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { runId } = parse(runParams, request.params);
    const organizationId = membership.organizationId;

    const run = await app.prisma.researchRun.findFirst({
      where: { id: runId, organizationId },
      select: {
        id: true, status: true, attempts: true, sourcesCount: true, findingsCount: true,
        missingCount: true, aiCalls: true, tokensInput: true, tokensOutput: true,
        providerStats: true, errorMessage: true, startedAt: true, finishedAt: true,
      },
    });
    if (!run) throw new NotFoundError('Ejecución no encontrada');

    const [byKind, pendingReview] = await Promise.all([
      app.prisma.researchFinding.groupBy({
        by: ['kind'],
        where: { researchRunId: run.id, organizationId },
        _count: { _all: true },
      }),
      app.prisma.researchFinding.count({
        where: { researchRunId: run.id, organizationId, reviewStatus: 'PENDING' },
      }),
    ]);

    return reply.send({
      ...run,
      pendingReview,
      findingsByKind: Object.fromEntries(byKind.map((row) => [row.kind, row._count._all])),
    });
  });

  app.get(`${base}/research-runs/:runId/findings`, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { runId } = parse(runParams, request.params);
    const query = parse(listFindingsQuery, request.query);
    const organizationId = membership.organizationId;

    const run = await app.prisma.researchRun.findFirst({
      where: { id: runId, organizationId },
      select: { id: true },
    });
    if (!run) throw new NotFoundError('Ejecución no encontrada');

    // Tipo explícito de Prisma para no inventar campos y permitir filtros opcionales.
    const where: Prisma.ResearchFindingWhereInput = {
      researchRunId: runId,
      organizationId,
      ...(query.kind ? { kind: query.kind as Prisma.ResearchFindingWhereInput['kind'] } : {}),
      ...(query.reviewStatus ? { reviewStatus: query.reviewStatus } : {}),
      ...(query.category ? { category: query.category } : {}),
    };
    const [items, total] = await Promise.all([
      app.prisma.researchFinding.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          source: { select: { id: true, url: true, providerId: true, accessedAt: true, contentHash: true } },
          evidence: { include: { source: { select: { id: true, url: true } } } },
          reviewer: { select: { id: true, email: true } },
        },
      }),
      app.prisma.researchFinding.count({ where }),
    ]);
    return reply.send({ items, total, page: query.page, pageSize: query.pageSize });
  });

  app.get(`${base}/research-runs/:runId/report`, { preHandler: [requireMembership('VIEWER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { runId } = parse(runParams, request.params);

    const report = await app.prisma.researchReport.findFirst({
      where: { researchRunId: runId, organizationId: membership.organizationId },
    });
    if (!report) throw new NotFoundError('Informe no encontrado');
    return reply.send(report);
  });

  app.post(`${base}/research-runs/:runId/cancel`, { preHandler: [requireMembership('RESEARCHER')] }, async (request, reply) => {
    const membership = membershipOf(request);
    const { runId } = parse(runParams, request.params);
    const organizationId = membership.organizationId;

    const run = await app.prisma.researchRun.findFirst({
      where: { id: runId, organizationId },
      select: { id: true, status: true, bullJobId: true },
    });
    if (!run) throw new NotFoundError('Ejecución no encontrada');
    if (!isCancellable(run.status)) {
      throw new ConflictError(`La ejecución ya terminó (${run.status})`, 'RUN_NOT_TERMINABLE');
    }

    // Si el job sigue en cola se retira; si ya se está procesando se pide cancelación cooperativa.
    let removed = false;
    if (queue && run.bullJobId) {
      const job = await queue.getJob(run.bullJobId);
      if (job) {
        const state = await job.getState();
        if (state === 'waiting' || state === 'delayed') {
          await job.remove();
          removed = true;
        }
      }
    }

    if (removed) {
      const closed = await app.prisma.researchRun.update({
        where: { id: run.id },
        data: { status: 'CANCELLED', cancelRequestedAt: new Date(), finishedAt: new Date() },
        select: { status: true },
      });
      return reply.code(200).send({ status: closed.status, cancelRequested: true, removedFromQueue: true });
    }

    await app.prisma.$transaction((tx) => requestResearchRunCancellation(tx, organizationId, run.id));
    return reply.code(202).send({ status: run.status, cancelRequested: true, removedFromQueue: false });
  });

  // --- Revisión de hallazgos -----------------------------------------------

  app.patch(
    `${base}/research-findings/:findingId/review`,
    { preHandler: [requireMembership('RESEARCHER')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const { findingId } = parse(findingParams, request.params);
      const input = parse(reviewBodySchema, request.body);
      const role = membership.role as Role;

      try {
        const result = await app.prisma.$transaction((tx) =>
          reviewFinding(tx, {
            organizationId: membership.organizationId,
            findingId,
            userId: request.user.sub,
            decision: input.decision,
            note: input.note,
            corrections: input.corrections,
            correctionReason: input.correctionReason,
            canVerify: VERIFIER_ROLES.includes(role),
            verificationMethod: input.verificationMethod,
          }),
        );
        return reply.send(result);
      } catch (error) {
        rethrowDomainError(error);
      }
    },
  );

  app.get(
    `${base}/research-findings/:findingId/history`,
    { preHandler: [requireMembership('VIEWER')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const { findingId } = parse(findingParams, request.params);
      const items = await getCorrectionHistory(app.prisma, membership.organizationId, findingId);
      return reply.send({ items });
    },
  );

  // --- Fuentes y notas manuales (no ejecutan discovery ni research) -------

  app.post(
    `${base}/prospects/:prospectId/research-sources`,
    { preHandler: [requireMembership('RESEARCHER')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const { prospectId } = parse(prospectParams, request.params);
      const input = parse(manualSourceBody, request.body);

      const result = await app.prisma
        .$transaction((tx) =>
          upsertResearchSource(tx, {
            organizationId: membership.organizationId,
            prospectId,
            source: {
              kind: input.url ? 'USER_URL' : 'MANUAL_NOTE',
              url: input.url ?? null,
              title: input.title ?? null,
              content: input.notes,
              retrievedAt: new Date().toISOString(),
              providerId: 'manual',
              metadata: { origin: 'api_manual' },
            },
          }),
        )
        .catch(rethrowDomainError);
      return reply.code(201).send({ sourceId: result.source.id, created: result.created });
    },
  );

  app.post(
    `${base}/prospects/:prospectId/research-notes`,
    { preHandler: [requireMembership('RESEARCHER')] },
    async (request, reply) => {
      const membership = membershipOf(request);
      const { prospectId } = parse(prospectParams, request.params);
      const input = parse(manualSourceBody, request.body);

      const result = await app.prisma
        .$transaction((tx) =>
          upsertResearchSource(tx, {
            organizationId: membership.organizationId,
            prospectId,
            source: {
              kind: 'MANUAL_NOTE',
              url: null,
              title: input.title ?? 'Nota manual',
              content: input.notes,
              retrievedAt: new Date().toISOString(),
              providerId: 'manual',
              metadata: { origin: 'api_note' },
            },
          }),
        )
        .catch(rethrowDomainError);

      await app.prisma.activity.create({
        data: {
          organizationId: membership.organizationId,
          prospectId,
          userId: request.user.sub,
          activityType: 'OTHER',
          description: 'Nota manual de investigación registrada',
          metadata: { sourceId: result.source.id },
        },
      });
      return reply.code(201).send({ sourceId: result.source.id, created: result.created });
    },
  );
}