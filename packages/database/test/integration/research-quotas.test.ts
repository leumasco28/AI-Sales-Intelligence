import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { prisma, reserveResearchRunWithinQuota, sumInvocationUsage } from '@ai-sales/database';

/** Cuotas de Research: individuales por prospecto, globales y seguras ante concurrencia. */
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

async function databaseAvailable(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

const dbUp = await databaseAvailable();
const SKIP = 'PostgreSQL no disponible: se requiere la base migrada';
const RUN_ID = `quota${Date.now().toString(36)}`;

function integrationTest(name: string, fn: () => Promise<void>): void {
  if (!dbUp) {
    test(name, { skip: SKIP }, () => {});
    return;
  }
  test(name, fn);
}

async function fixture(maxPerProspect: number, maxTotal: number) {
  const organization = await prisma.organization.create({
    data: {
      name: `Org ${RUN_ID}`,
      slug: `org-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}`,
      maxResearchRunsPerProspect: maxPerProspect,
      maxResearchRunsTotal: maxTotal,
    },
  });
  const prospect = await prisma.prospect.create({
    data: { organizationId: organization.id, companyName: 'Acme', normalizedName: 'acme', dedupeKey: `name:acme-${RUN_ID}` },
  });
  const other = await prisma.prospect.create({
    data: { organizationId: organization.id, companyName: 'Beta', normalizedName: 'beta', dedupeKey: `name:beta-${RUN_ID}` },
  });
  return { organization, prospect, other };
}

const input = (organizationId: string, prospectId: string, key: string) => ({
  organizationId,
  prospectId,
  idempotencyKey: key,
  providers: ['manual'],
});

integrationTest('la cuota por prospecto es individual (no cuenta otros prospectos)', async () => {
  const f = await fixture(2, 100);
  try {
    await reserveResearchRunWithinQuota(prisma, input(f.organization.id, f.prospect.id, `a-${RUN_ID}-1`));
    await reserveResearchRunWithinQuota(prisma, input(f.organization.id, f.prospect.id, `a-${RUN_ID}-2`));
    await assert.rejects(
      () => reserveResearchRunWithinQuota(prisma, input(f.organization.id, f.prospect.id, `a-${RUN_ID}-3`)),
      /QUOTA_EXCEEDED: límite de ejecuciones por prospecto/,
    );

    // Otro prospecto tiene su propia cuota.
    await reserveResearchRunWithinQuota(prisma, input(f.organization.id, f.other.id, `b-${RUN_ID}-1`));
    await reserveResearchRunWithinQuota(prisma, input(f.organization.id, f.other.id, `b-${RUN_ID}-2`));
    await assert.rejects(
      () => reserveResearchRunWithinQuota(prisma, input(f.organization.id, f.other.id, `b-${RUN_ID}-3`)),
      /QUOTA_EXCEEDED/,
    );
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
  }
});

integrationTest('la cuota global de la organización es independiente de la individual', async () => {
  const f = await fixture(100, 2);
  try {
    await reserveResearchRunWithinQuota(prisma, input(f.organization.id, f.prospect.id, `g-${RUN_ID}-1`));
    await reserveResearchRunWithinQuota(prisma, input(f.organization.id, f.other.id, `g-${RUN_ID}-2`));
    await assert.rejects(
      () => reserveResearchRunWithinQuota(prisma, input(f.organization.id, f.prospect.id, `g-${RUN_ID}-3`)),
      /QUOTA_EXCEEDED: límite global/,
    );
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
  }
});

integrationTest('la cuota es segura ante solicitudes concurrentes', async () => {
  const f = await fixture(3, 100);
  try {
    // 10 solicitudes simultáneas con un tope de 3: solo 3 pueden reservar.
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, index) =>
        reserveResearchRunWithinQuota(prisma, input(f.organization.id, f.prospect.id, `c-${RUN_ID}-${index}`)),
      ),
    );

    const created = results.filter((result) => result.status === 'fulfilled').length;
    const exceeded = results.filter(
      (result) => result.status === 'rejected' && /QUOTA_EXCEEDED/.test((result.reason as Error).message),
    ).length;

    assert.equal(created, 3);
    assert.equal(exceeded, 7);
    assert.equal(await prisma.researchRun.count({ where: { prospectId: f.prospect.id } }), 3);
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
  }
});

integrationTest('idempotencia: la misma clave no consume cuota dos veces', async () => {
  const f = await fixture(1, 100);
  try {
    const first = await reserveResearchRunWithinQuota(prisma, input(f.organization.id, f.prospect.id, `i-${RUN_ID}`));
    const again = await reserveResearchRunWithinQuota(prisma, input(f.organization.id, f.prospect.id, `i-${RUN_ID}`));
    assert.equal(first.replayed, false);
    assert.equal(again.replayed, true);
    assert.equal(again.run.id, first.run.id);
    assert.equal(await prisma.researchRun.count({ where: { prospectId: f.prospect.id } }), 1);
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
  }
});

integrationTest('sumInvocationUsage separa llamadas reales de las recuperadas de caché', async () => {
  const f = await fixture(10, 100);
  try {
    const run = await prisma.researchRun.create({
      data: { organizationId: f.organization.id, prospectId: f.prospect.id, idempotencyKey: `u-${RUN_ID}` },
    });
    await prisma.aiInvocation.createMany({
      data: [
        { organizationId: f.organization.id, researchRunId: run.id, provider: 'mock', model: 'm', purpose: 'p', inputHash: 'h1', status: 'SUCCEEDED', tokensInput: 10, tokensOutput: 5 },
        { organizationId: f.organization.id, researchRunId: run.id, provider: 'cache', model: 'c', purpose: 'p', inputHash: 'h2', status: 'CACHED', tokensInput: null, tokensOutput: null },
      ],
    });

    const usage = await prisma.$transaction((tx) => sumInvocationUsage(tx, run.id));
    assert.equal(usage.calls, 1, 'solo la llamada real cuenta');
    assert.equal(usage.cachedCalls, 1);
    assert.equal(usage.tokensInput, 10, 'los tokens de la caché no se suman');
    assert.equal(usage.tokensOutput, 5);

    // Sin métricas reales el total es DESCONOCIDO (null), nunca 0.
    const runWithoutUsage = await prisma.researchRun.create({
      data: { organizationId: f.organization.id, prospectId: f.prospect.id, idempotencyKey: `u2-${RUN_ID}` },
    });
    await prisma.aiInvocation.create({
      data: { organizationId: f.organization.id, researchRunId: runWithoutUsage.id, provider: 'mock', model: 'm', purpose: 'p', inputHash: 'h3', status: 'SUCCEEDED' },
    });
    const unknown = await prisma.$transaction((tx) => sumInvocationUsage(tx, runWithoutUsage.id));
    assert.equal(unknown.tokensInput, null);
    assert.equal(unknown.tokensOutput, null);
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
  }
});
