import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { prisma } from '@ai-sales/database';

/**
 * Unicidad de evaluaciones por negocio: los DOS índices únicos parciales
 * (con y sin researchRunId) deben impedir duplicados a nivel de PostgreSQL.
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
const RUN_ID = `uq${Date.now().toString(36)}`;

function integrationTest(name: string, fn: () => Promise<void>): void {
  if (!dbUp) {
    test(name, { skip: SKIP }, () => {});
    return;
  }
  test(name, fn);
}

async function fixture() {
  const organization = await prisma.organization.create({
    data: { name: `Org ${RUN_ID}`, slug: `org-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}` },
  });
  const business = await prisma.businessProfile.create({ data: { organizationId: organization.id, name: 'El Regio' } });
  const otherBusiness = await prisma.businessProfile.create({ data: { organizationId: organization.id, name: 'KMuffis' } });
  const prospect = await prisma.prospect.create({
    data: { organizationId: organization.id, companyName: 'Acme', normalizedName: 'acme', dedupeKey: `name:acme-${RUN_ID}` },
  });
  const run = await prisma.researchRun.create({
    data: { organizationId: organization.id, prospectId: prospect.id, idempotencyKey: `run-${RUN_ID}`, providers: ['mock'] },
  });
  const rubric = await prisma.businessAssessmentRubric.create({
    data: {
      organizationId: organization.id,
      businessProfileId: business.id,
      name: 'Rúbrica',
      version: 1,
      criteria: [{ key: 'oficinas', name: 'Oficinas', type: 'COUNT_BAND', weight: 1 }],
    },
  });
  return { organization, business, otherBusiness, prospect, run, rubric };
}

integrationTest('índice parcial CON researchRunId: impide duplicados y permite otra ejecución', async () => {
  const f = await fixture();
  try {
    const base = {
      organizationId: f.organization.id,
      prospectId: f.prospect.id,
      businessProfileId: f.business.id,
      researchRunId: f.run.id,
      rubricId: f.rubric.id,
      rubricVersion: 1,
      status: 'COMPLETED' as const,
    };

    await prisma.prospectBusinessAssessment.create({ data: base });
    await assert.rejects(() => prisma.prospectBusinessAssessment.create({ data: base }), /unique constraint|Unique constraint/i);

    // Otra ejecución de investigación sí permite una evaluación nueva (historial).
    const secondRun = await prisma.researchRun.create({
      data: { organizationId: f.organization.id, prospectId: f.prospect.id, idempotencyKey: `run2-${RUN_ID}` },
    });
    await prisma.prospectBusinessAssessment.create({ data: { ...base, researchRunId: secondRun.id } });

    // Otro negocio también es independiente.
    const otherRubric = await prisma.businessAssessmentRubric.create({
      data: {
        organizationId: f.organization.id,
        businessProfileId: f.otherBusiness.id,
        name: 'Rúbrica KMuffis',
        version: 1,
        criteria: [{ key: 'eventos', name: 'Eventos', type: 'BOOLEAN', weight: 1 }],
      },
    });
    await prisma.prospectBusinessAssessment.create({
      data: { ...base, businessProfileId: f.otherBusiness.id, rubricId: otherRubric.id },
    });

    assert.equal(await prisma.prospectBusinessAssessment.count({ where: { prospectId: f.prospect.id } }), 3);
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
  }
});

integrationTest('índice parcial SIN researchRunId: también impide duplicados', async () => {
  const f = await fixture();
  try {
    const base = {
      organizationId: f.organization.id,
      prospectId: f.prospect.id,
      businessProfileId: f.business.id,
      researchRunId: null,
      rubricId: f.rubric.id,
      rubricVersion: 1,
      status: 'COMPLETED' as const,
    };

    await prisma.prospectBusinessAssessment.create({ data: base });
    // Sin el índice parcial, dos NULL se considerarían distintos y esto pasaría.
    await assert.rejects(() => prisma.prospectBusinessAssessment.create({ data: base }), /unique constraint|Unique constraint/i);

    // Con una ejecución distinta sí se permite (lo cubre el otro índice).
    await prisma.prospectBusinessAssessment.create({ data: { ...base, researchRunId: f.run.id } });
    assert.equal(await prisma.prospectBusinessAssessment.count({ where: { prospectId: f.prospect.id } }), 2);
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
  }
});
