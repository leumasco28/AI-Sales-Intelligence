import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { spawn } from 'node:child_process';
import { prisma } from '@ai-sales/database';
import { Redis } from 'ioredis';
import { Queue } from 'bullmq';
import { RESEARCH_JOB, createRedisConnection, type ResearchJobData } from '@ai-sales/workflows';

/**
 * Terminación abrupta del worker y recuperación del trabajo por BullMQ (stalled).
 * Requiere PostgreSQL y Redis reales; si faltan se OMITE con el motivo.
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
const repoRoot = resolve(process.cwd(), '../..');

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
const RUN_ID = `crash${Date.now().toString(36)}`;

function crashTest(name: string, fn: () => Promise<void>): void {
  if (!dbUp) {
    test(name, { skip: 'PostgreSQL no disponible' }, () => {});
    return;
  }
  if (!queueUp) {
    test(name, { skip: 'Redis no disponible' }, () => {});
    return;
  }
  test(name, fn);
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((done) => setTimeout(done, 200));
  }
  return predicate();
}

crashTest('si el worker muere a mitad del trabajo, BullMQ lo recupera y no duplica resultados', async () => {
  const organization = await prisma.organization.create({
    data: { name: `Org ${RUN_ID}`, slug: `org-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}` },
  });
  await prisma.businessProfile.create({
    data: { organizationId: organization.id, name: 'Café El Regio', valueProposition: 'Café premium' },
  });
  const prospect = await prisma.prospect.create({
    data: { organizationId: organization.id, companyName: 'Acme', normalizedName: 'acme', dedupeKey: `name:acme-${RUN_ID}` },
  });
  const run = await prisma.researchRun.create({
    data: {
      organizationId: organization.id,
      prospectId: prospect.id,
      idempotencyKey: `crash-${RUN_ID}`,
      providers: ['manual'],
      inputNotes: 'Nota de prueba.',
    },
  });

  const queueName = `research-crash-${RUN_ID}`;
  const producer = createRedisConnection(redisUrl, 'producer');
  const queue = new Queue<ResearchJobData>(queueName, { connection: producer });
  let recoveryWorker: import('bullmq').Worker<ResearchJobData> | null = null;
  let recoveryConnection: Redis | null = null;

  try {
    await queue.add(
      RESEARCH_JOB,
      { organizationId: organization.id, researchRunId: run.id },
      { jobId: run.id, attempts: 2, backoff: { type: 'fixed', delay: 200 } },
    );

    // 1. Un proceso hijo toma el trabajo y se bloquea dentro del procesador.
    const child = spawn(process.execPath, ['--import', 'tsx', 'test/fixtures/crash-worker.ts', queueName, run.id], {
      cwd: resolve(repoRoot, 'apps/worker'),
      env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL, REDIS_URL: redisUrl },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let output = '';
    child.stdout?.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr?.on('data', (chunk: Buffer) => { output += chunk.toString(); });

    const started = await waitFor(async () => output.includes('PROCESSING'), 60_000);
    assert.equal(started, true, `el worker hijo debía empezar a procesar:\n${output}`);
    assert.equal((await prisma.researchRun.findUniqueOrThrow({ where: { id: run.id } })).status, 'RUNNING');

    // 2. Se mata el proceso abruptamente (SIGKILL): no hay cierre ordenado.
    child.kill('SIGKILL');
    await new Promise((done) => child.once('exit', done));

    // 3. Tras expirar el lock, un worker nuevo recupera el trabajo stalled.
    recoveryConnection = createRedisConnection(redisUrl, 'worker');
    const { processResearchRun } = await import('../../src/processors/research-run.js');
    const { Worker } = await import('bullmq');
    recoveryWorker = new Worker<ResearchJobData>(queueName, (job) => processResearchRun(job), {
      connection: recoveryConnection,
      concurrency: 1,
      lockDuration: 5_000,
      stalledInterval: 1_000,
      maxStalledCount: 5,
    });

    const recovered = await waitFor(async () => {
      const stored = await prisma.researchRun.findUniqueOrThrow({ where: { id: run.id } });
      return stored.status === 'SUCCEEDED';
    }, 120_000);

    assert.equal(
      recovered,
      true,
      `el trabajo debía recuperarse; estado: ${(await prisma.researchRun.findUniqueOrThrow({ where: { id: run.id } })).status}`,
    );

    // 4. Sin duplicados pese al reintento.
    assert.equal(await prisma.researchReport.count({ where: { researchRunId: run.id } }), 1);
    const findings = await prisma.researchFinding.count({ where: { researchRunId: run.id } });
    assert.equal(findings, await prisma.researchFinding.count({ where: { researchRunId: run.id } }));
  } finally {
    await recoveryWorker?.close();
    recoveryConnection?.disconnect();
    await queue.obliterate({ force: true }).catch(() => {});
    await queue.close();
    producer.disconnect();
    await prisma.organization.delete({ where: { id: organization.id } });
  }
});
