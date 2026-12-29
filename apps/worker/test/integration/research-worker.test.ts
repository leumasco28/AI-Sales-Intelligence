import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import type { Job } from 'bullmq';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { prisma } from '@ai-sales/database';
import {
  RESEARCH_JOB,
  RESEARCH_QUEUE,
  createRedisConnection,
  type ResearchJobData,
} from '@ai-sales/workflows';
import type { ResearchSourceProvider } from '@ai-sales/integrations';
import { processResearchRun, NonRetryableError } from '../../src/processors/research-run.js';

/**
 * Integración del worker de la cola `research` con PostgreSQL y Redis reales.
 * Si falta alguno, las pruebas se OMITEN con el motivo (nunca como exitosas).
 */
function loadDotEnv(): void {
  let dir = process.cwd();
  for (let depth = 0; depth < 5; depth += 1) {
    const candidate = resolve(dir, '.env');
    if (existsSync(candidate)) {
      loadEnv({ path: candidate });
      return;
    }
    const parent = dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}
loadDotEnv();

const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

async function postgresUp(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

async function redisUp(): Promise<boolean> {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 2_000, lazyConnect: true });
  try {
    await connection.connect();
    return (await connection.ping()) === 'PONG';
  } catch {
    return false;
  } finally {
    connection.disconnect();
  }
}

const dbUp = await postgresUp();
const queueUp = await redisUp();
const SKIP_DB = 'PostgreSQL no disponible: se requiere la base migrada';
const SKIP_REDIS = 'Redis no disponible: se requiere un servidor Redis en REDIS_URL';
const RUN_ID = `rw${Date.now().toString(36)}`;

function workerTest(name: string, fn: () => Promise<void>, needsQueue = false): void {
  if (!dbUp) {
    test(name, { skip: SKIP_DB }, () => {});
    return;
  }
  if (needsQueue && !queueUp) {
    test(name, { skip: SKIP_REDIS }, () => {});
    return;
  }
  test(name, fn);
}

function fakeJob(data: ResearchJobData, opts: { attempts?: number; attemptsMade?: number } = {}): Job<ResearchJobData> {
  return {
    data,
    opts: { attempts: opts.attempts ?? 3 },
    attemptsMade: opts.attemptsMade ?? 0,
    discard: () => {},
  } as unknown as Job<ResearchJobData>;
}

async function fixture() {
  const organization = await prisma.organization.create({
    data: { name: `Org ${RUN_ID}`, slug: `org-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}` },
  });
  const profile = await prisma.businessProfile.create({
    data: { organizationId: organization.id, name: 'Café El Regio', valueProposition: 'Café premium' },
  });
  const campaign = await prisma.campaign.create({
    data: { organizationId: organization.id, businessProfileId: profile.id, name: 'Campaña', status: 'READY' },
  });
  const prospect = await prisma.prospect.create({
    data: {
      organizationId: organization.id,
      companyName: 'Hotel Andino',
      normalizedName: 'hotel andino',
      dedupeKey: `domain:hotel-${RUN_ID}.com`,
      domain: `hotel-${RUN_ID}.com`,
      city: 'Bucaramanga',
      country: 'Colombia',
    },
  });
  const run = await prisma.researchRun.create({
    data: {
      organizationId: organization.id,
      prospectId: prospect.id,
      campaignId: campaign.id,
      idempotencyKey: `run-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}`,
      providers: ['manual'],
      inputNotes: 'La recepción sirve café a los visitantes del hotel.',
    },
  });
  return { organization, profile, campaign, prospect, run };
}

async function cleanup(organizationId: string): Promise<void> {
  await prisma.organization.delete({ where: { id: organizationId } });
}

workerTest('ejecución completa: PENDING → RUNNING → SUCCEEDED con datos persistidos', async () => {
  const f = await fixture();
  try {
    await processResearchRun(fakeJob({ organizationId: f.organization.id, researchRunId: f.run.id }));

    const run = await prisma.researchRun.findUniqueOrThrow({ where: { id: f.run.id } });
    assert.equal(run.status, 'SUCCEEDED');
    assert.equal(run.attempts, 1, 'el worker inició el procesamiento una vez');
    assert.ok(run.startedAt && run.finishedAt);

    assert.ok(await prisma.source.count({ where: { prospectId: f.prospect.id } }) > 0);
    assert.ok(await prisma.researchFinding.count({ where: { researchRunId: f.run.id } }) > 0);
    assert.ok(await prisma.researchReport.findUnique({ where: { researchRunId: f.run.id } }));

    // Métricas de IA: MockProvider no aporta uso → se guardan como null (no se inventan).
    const invocation = await prisma.aiInvocation.findFirst({ where: { organizationId: f.organization.id } });
    assert.ok(invocation);
    assert.equal(invocation.tokensInput, null);
    assert.equal(invocation.tokensOutput, null);
    assert.equal(invocation.status, 'SUCCEEDED');
  } finally {
    await cleanup(f.organization.id);
  }
});

workerTest('idempotencia: reprocesar el mismo job no duplica nada', async () => {
  const f = await fixture();
  try {
    await processResearchRun(fakeJob({ organizationId: f.organization.id, researchRunId: f.run.id }));
    const before = {
      findings: await prisma.researchFinding.count({ where: { researchRunId: f.run.id } }),
      sources: await prisma.source.count({ where: { prospectId: f.prospect.id } }),
      reports: await prisma.researchReport.count({ where: { researchRunId: f.run.id } }),
    };

    await processResearchRun(fakeJob({ organizationId: f.organization.id, researchRunId: f.run.id }));

    assert.equal(await prisma.researchFinding.count({ where: { researchRunId: f.run.id } }), before.findings);
    assert.equal(await prisma.source.count({ where: { prospectId: f.prospect.id } }), before.sources);
    assert.equal(await prisma.researchReport.count({ where: { researchRunId: f.run.id } }), before.reports);
    const run = await prisma.researchRun.findUniqueOrThrow({ where: { id: f.run.id } });
    assert.equal(run.status, 'SUCCEEDED');
    assert.equal(run.attempts, 1, 'un estado terminal no vuelve a procesarse');
  } finally {
    await cleanup(f.organization.id);
  }
});

workerTest('estado terminal inmutable: un reintento tardío no lo sobrescribe', async () => {
  const f = await fixture();
  try {
    await prisma.researchRun.update({ where: { id: f.run.id }, data: { status: 'PARTIAL', finishedAt: new Date() } });
    await processResearchRun(fakeJob({ organizationId: f.organization.id, researchRunId: f.run.id }));
    assert.equal((await prisma.researchRun.findUniqueOrThrow({ where: { id: f.run.id } })).status, 'PARTIAL');
  } finally {
    await cleanup(f.organization.id);
  }
});

workerTest('cancelación antes del inicio: el run queda CANCELLED y no se procesa', async () => {
  const f = await fixture();
  try {
    await prisma.researchRun.update({ where: { id: f.run.id }, data: { cancelRequestedAt: new Date() } });
    await processResearchRun(fakeJob({ organizationId: f.organization.id, researchRunId: f.run.id }));

    assert.equal((await prisma.researchRun.findUniqueOrThrow({ where: { id: f.run.id } })).status, 'CANCELLED');
    assert.equal(await prisma.source.count({ where: { prospectId: f.prospect.id } }), 0);
  } finally {
    await cleanup(f.organization.id);
  }
});

workerTest('cancelación durante el procesamiento: el orquestador la detecta entre proveedores', async () => {
  const f = await fixture();
  try {
    // El orquestador recibe proveedores; el primero solicita la cancelación,
    // el segundo no debe llegar a ejecutarse.
    let secondCalled = false;
    const cancellingProvider: ResearchSourceProvider = {
      id: 'manual',
      requiresApiKey: false,
      enabledByDefault: true,
      isConfigured: () => true,
      collect: async () => {
        await prisma.researchRun.update({ where: { id: f.run.id }, data: { cancelRequestedAt: new Date() } });
        return [
          {
            kind: 'MANUAL_NOTE', url: null, title: 'Nota', content: 'Contenido', retrievedAt: new Date().toISOString(),
            providerId: 'manual', metadata: {},
          },
        ];
      },
    };
    const untouchableProvider: ResearchSourceProvider = {
      id: 'mock',
      requiresApiKey: false,
      enabledByDefault: true,
      isConfigured: () => true,
      collect: async () => {
        secondCalled = true;
        return [];
      },
    };

    const { executeResearch } = await import('@ai-sales/workflows');
    const { MockProvider } = await import('@ai-sales/ai-core');
    const result = await executeResearch({
      db: prisma,
      aiProvider: new MockProvider({ scenario: 'normal' }),
      organizationId: f.organization.id,
      researchRunId: f.run.id,
      prospectId: f.prospect.id,
      businessProfile: { name: 'Perfil', description: null, valueProposition: null },
      prospect: { companyName: f.prospect.companyName, domain: f.prospect.domain, city: f.prospect.city, country: f.prospect.country, industry: f.prospect.industry },
      sourcesProviders: [cancellingProvider, untouchableProvider],
      inputs: {},
      config: { maxSources: 5, providers: ['manual'], aiEnabled: true },
    });

    assert.equal(result.status, 'CANCELLED');
    assert.equal(secondCalled, false, 'no se ejecuta el siguiente proveedor tras cancelar');
    assert.equal((await prisma.researchRun.findUniqueOrThrow({ where: { id: f.run.id } })).status, 'CANCELLED');
  } finally {
    await cleanup(f.organization.id);
  }
});

workerTest('cancelación de un run terminado: HTTP responde 409 y conserva el registro', async () => {
  const f = await fixture();
  try {
    await processResearchRun(fakeJob({ organizationId: f.organization.id, researchRunId: f.run.id }));
    await assert.rejects(
      () =>
        prisma.$transaction((tx) =>
          import('@ai-sales/database').then(({ requestResearchRunCancellation }) =>
            requestResearchRunCancellation(tx, f.organization.id, f.run.id),
          ),
        ),
      /RUN_NOT_TERMINABLE/,
    );
    assert.ok(await prisma.researchRun.findUnique({ where: { id: f.run.id } }));
  } finally {
    await cleanup(f.organization.id);
  }
});

workerTest('multi-tenant: un job con organización ajena no procesa ni modifica el run', async () => {
  const f = await fixture();
  const other = await prisma.organization.create({
    data: { name: `Otra ${RUN_ID}`, slug: `otra-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}` },
  });
  try {
    await assert.rejects(
      () => processResearchRun(fakeJob({ organizationId: other.id, researchRunId: f.run.id })),
      (error: Error) => error instanceof NonRetryableError && error.code === 'RESEARCH_RUN_NOT_FOUND',
    );
    assert.equal((await prisma.researchRun.findUniqueOrThrow({ where: { id: f.run.id } })).status, 'PENDING');
    assert.equal(await prisma.source.count({ where: { prospectId: f.prospect.id } }), 0);
  } finally {
    await cleanup(f.organization.id);
    await cleanup(other.id);
  }
});

workerTest('campaña archivada: error definitivo y run FAILED', async () => {
  const f = await fixture();
  try {
    await prisma.campaign.update({ where: { id: f.campaign.id }, data: { status: 'COMPLETED' } });
    await assert.rejects(
      () => processResearchRun(fakeJob({ organizationId: f.organization.id, researchRunId: f.run.id })),
      (error: Error) => error instanceof NonRetryableError && error.code === 'CAMPAIGN_NOT_RUNNABLE',
    );
    const run = await prisma.researchRun.findUniqueOrThrow({ where: { id: f.run.id } });
    assert.equal(run.status, 'FAILED');
    assert.match(run.errorMessage ?? '', /CAMPAIGN_NOT_RUNNABLE/);
  } finally {
    await cleanup(f.organization.id);
  }
});

workerTest('ejecuciones repetidas del mismo prospecto conservan informes y hallazgos', async () => {
  const f = await fixture();
  try {
    await processResearchRun(fakeJob({ organizationId: f.organization.id, researchRunId: f.run.id }));

    const second = await prisma.researchRun.create({
      data: {
        organizationId: f.organization.id,
        prospectId: f.prospect.id,
        idempotencyKey: `second-${RUN_ID}`,
        providers: ['manual'],
        inputNotes: 'Segunda investigación con datos nuevos del mismo hotel.',
      },
    });
    await processResearchRun(fakeJob({ organizationId: f.organization.id, researchRunId: second.id }));

    assert.equal(await prisma.researchReport.count({ where: { prospectId: f.prospect.id } }), 2);
    assert.ok(await prisma.researchFinding.count({ where: { researchRunId: f.run.id } }) > 0);
    assert.ok(await prisma.researchFinding.count({ where: { researchRunId: second.id } }) > 0);
    // Un único registro de prospecto (dedupeKey único) con dos investigaciones.
    assert.equal(await prisma.prospect.count({ where: { id: f.prospect.id } }), 1);
  } finally {
    await cleanup(f.organization.id);
  }
});

workerTest(
  'cola real: encolado idempotente por jobId y procesamiento con el worker',
  async () => {
    const f = await fixture();
    const queueName = `${RESEARCH_QUEUE}-test-${RUN_ID}`;
    const connection = createRedisConnection(redisUrl, 'worker');
    const producer = createRedisConnection(redisUrl, 'producer');
    const queue = new Queue<ResearchJobData>(queueName, { connection: producer });
    const worker = new Worker<ResearchJobData>(
      queueName,
      async (job) => {
        await processResearchRun(job);
      },
      { connection },
    );

    try {
      const first = await queue.add(RESEARCH_JOB, { organizationId: f.organization.id, researchRunId: f.run.id }, { jobId: f.run.id });
      const second = await queue.add(RESEARCH_JOB, { organizationId: f.organization.id, researchRunId: f.run.id }, { jobId: f.run.id });
      assert.equal(first.id, second.id, 'mismo jobId ⇒ no se duplica');

      // No se cuenta en un instante (el worker puede haberlo tomado ya): se verifica
      // que existe UN único job con ese id en cualquier estado.
      const jobs = await queue.getJobs(['waiting', 'active', 'delayed', 'completed', 'failed']);
      assert.equal(jobs.filter((job) => job.id === f.run.id).length, 1);

      const done = await waitFor(
        async () => (await prisma.researchRun.findUniqueOrThrow({ where: { id: f.run.id } })).status === 'SUCCEEDED',
        30_000,
      );
      assert.equal(done, true);
    } finally {
      await worker.close();
      await queue.obliterate({ force: true }).catch(() => {});
      await queue.close();
      producer.disconnect();
      connection.disconnect();
      await cleanup(f.organization.id);
    }
  },
  true,
);

async function waitFor(predicate: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return predicate();
}
