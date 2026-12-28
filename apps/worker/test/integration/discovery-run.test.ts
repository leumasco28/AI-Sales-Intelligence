import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import type { Job } from 'bullmq';
import { prisma } from '@ai-sales/database';
import type { DiscoveryJobData } from '@ai-sales/workflows';
import { processDiscoveryRun } from '../../src/processors/discovery-run.js';

// Carga el .env del monorepo (DATABASE_URL) para que la prueba use PostgreSQL real.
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

/**
 * Integración del procesador de Discovery contra PostgreSQL real.
 * Se OMITE si no hay base de datos (nunca se reporta como exitosa).
 */
const SKIP = 'PostgreSQL no disponible: se requiere `docker compose up -d` y la migración aplicada';

async function databaseAvailable(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

const dbUp = await databaseAvailable();
const RUN_ID = `w${Date.now().toString(36)}`;

function integrationTest(name: string, fn: () => Promise<void>): void {
  if (!dbUp) {
    test(name, { skip: SKIP }, () => {});
    return;
  }
  test(name, fn);
}

interface Fixture {
  organizationId: string;
  campaignId: string;
  runId: string;
}

async function fixture(csv: string): Promise<Fixture> {
  const organization = await prisma.organization.create({
    data: { name: `Org ${RUN_ID}`, slug: `org-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}` },
  });
  const profile = await prisma.businessProfile.create({
    data: { organizationId: organization.id, name: 'Perfil' },
  });
  const campaign = await prisma.campaign.create({
    data: {
      organizationId: organization.id,
      businessProfileId: profile.id,
      name: 'Campaña',
      status: 'READY',
      searchConfig: { providers: ['csv'], maxResultsPerProvider: 50 },
      limits: { maxDiscoveryRuns: 5, maxCandidatesPerRun: 50, maxProspects: 100 },
    },
  });
  const run = await prisma.discoveryRun.create({
    data: {
      organizationId: organization.id,
      campaignId: campaign.id,
      idempotencyKey: `run-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}`,
      providers: ['csv'],
      inputCsv: csv,
    },
  });
  return { organizationId: organization.id, campaignId: campaign.id, runId: run.id };
}

function fakeJob(data: DiscoveryJobData, opts: { attempts?: number } = {}): Job<DiscoveryJobData> {
  return {
    data,
    opts: { attempts: opts.attempts ?? 1 },
    attemptsMade: 0,
    discard: () => {},
  } as unknown as Job<DiscoveryJobData>;
}

integrationTest('procesa un CSV y crea prospectos, asociaciones, fuentes y estadísticas', async () => {
  const csv = [
    'company_name,domain,city,country,source_url',
    `Acme ${RUN_ID},acme-${RUN_ID}.com,Bogotá,Colombia,https://acme-${RUN_ID}.com/contacto`,
    `Sin Dominio ${RUN_ID},,,Cali,`,
  ].join('\n');
  const f = await fixture(csv);

  try {
    await processDiscoveryRun(fakeJob({ organizationId: f.organizationId, campaignId: f.campaignId, discoveryRunId: f.runId }));

    const run = await prisma.discoveryRun.findUniqueOrThrow({ where: { id: f.runId } });
    assert.equal(run.status, 'SUCCEEDED');
    assert.equal(run.foundCount, 2);
    assert.equal(run.createdCount, 2);
    assert.ok(run.finishedAt);

    const links = await prisma.campaignProspect.findMany({ where: { campaignId: f.campaignId } });
    assert.equal(links.length, 2);
    assert.ok(links.every((link) => link.reviewStatus === 'PENDING' && link.discoveryRunId === f.runId));

    const sources = await prisma.source.count({ where: { organizationId: f.organizationId } });
    assert.equal(sources, 1, 'solo el prospecto con URL de origen registra fuente');

    // Repetir el procesamiento (idempotencia) no duplica nada ni reescribe estadísticas.
    await processDiscoveryRun(fakeJob({ organizationId: f.organizationId, campaignId: f.campaignId, discoveryRunId: f.runId }));
    assert.equal(await prisma.campaignProspect.count({ where: { campaignId: f.campaignId } }), 2);
    assert.equal(await prisma.source.count({ where: { organizationId: f.organizationId } }), 1);
    assert.equal((await prisma.discoveryRun.findUniqueOrThrow({ where: { id: f.runId } })).createdCount, 2);
  } finally {
    await prisma.organization.delete({ where: { id: f.organizationId } });
  }
});

integrationTest('una segunda ejecución deduplica y enriquece sin sobrescribir', async () => {
  const csv1 = `company_name,domain\nAcme ${RUN_ID},acme-${RUN_ID}.com`;
  const f1 = await fixture(csv1);

  try {
    await processDiscoveryRun(fakeJob({ organizationId: f1.organizationId, campaignId: f1.campaignId, discoveryRunId: f1.runId }));
    const prospect = await prisma.prospect.findFirstOrThrow({
      where: { organizationId: f1.organizationId, dedupeKey: `domain:acme-${RUN_ID}.com` },
    });
    await prisma.prospect.update({ where: { id: prospect.id }, data: { industry: 'Dato investigado' } });

    const csv2 = `company_name,domain,industry\nAcme ${RUN_ID} S.A.S.,acme-${RUN_ID}.com,retail`;
    const run2 = await prisma.discoveryRun.create({
      data: {
        organizationId: f1.organizationId,
        campaignId: f1.campaignId,
        idempotencyKey: `run2-${RUN_ID}`,
        providers: ['csv'],
        inputCsv: csv2,
      },
    });
    await processDiscoveryRun(fakeJob({ organizationId: f1.organizationId, campaignId: f1.campaignId, discoveryRunId: run2.id }));

    const after = await prisma.discoveryRun.findUniqueOrThrow({ where: { id: run2.id } });
    assert.equal(after.createdCount, 0);
    assert.equal(after.duplicateCount, 1);

    const updated = await prisma.prospect.findUniqueOrThrow({ where: { id: prospect.id } });
    assert.equal(updated.industry, 'Dato investigado', 'no se sobrescriben datos ya presentes');
    assert.equal(await prisma.prospect.count({ where: { organizationId: f1.organizationId } }), 1);
  } finally {
    await prisma.organization.delete({ where: { id: f1.organizationId } });
  }
});
