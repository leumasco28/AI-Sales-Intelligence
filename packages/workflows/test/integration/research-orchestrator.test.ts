import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { prisma } from '@ai-sales/database';
import { MockProvider } from '@ai-sales/ai-core';
import { ManualNotesProvider, MockResearchProvider } from '@ai-sales/integrations';
import { executeResearch } from '@ai-sales/workflows';

/**
 * Integración del orquestador de investigación con PostgreSQL real y MockProvider.
 * Sin base de datos se OMITE con el motivo.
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
const SKIP = 'PostgreSQL no disponible: se requiere `docker compose up -d` y la migración aplicada';
const RUN_ID = `orch${Date.now().toString(36)}`;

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
  const prospect = await prisma.prospect.create({
    data: {
      organizationId: organization.id,
      companyName: 'Acme Industrial',
      normalizedName: 'acme industrial',
      dedupeKey: `domain:acme-${RUN_ID}.com`,
      domain: `acme-${RUN_ID}.com`,
      city: 'Bogotá',
      country: 'Colombia',
    },
  });
  const run = await prisma.researchRun.create({
    data: {
      organizationId: organization.id,
      prospectId: prospect.id,
      idempotencyKey: `run-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}`,
      providers: ['mock'],
    },
  });
  return { organization, prospect, run };
}

const baseInput = (f: Awaited<ReturnType<typeof fixture>>, overrides: Record<string, unknown> = {}) => ({
  db: prisma,
  aiProvider: new MockProvider({ scenario: 'normal' }),
  organizationId: f.organization.id,
  researchRunId: f.run.id,
  prospectId: f.prospect.id,
  businessProfile: { name: 'Café El Regio', description: 'Café premium', valueProposition: 'Suministro recurrente' },
  prospect: {
    companyName: f.prospect.companyName,
    domain: f.prospect.domain,
    city: f.prospect.city,
    country: f.prospect.country,
    industry: 'manufactura',
  },
  sourcesProviders: [new MockResearchProvider()],
  inputs: {},
  config: { maxSources: 5, providers: ['mock'], aiEnabled: true, focusAreas: ['ACTIVITY'] },
  ...overrides,
});

integrationTest('ejecución completa: fuentes, hallazgos, informe y estado SUCCEEDED', async () => {
  const f = await fixture();
  try {
    const result = await executeResearch(baseInput(f));
    assert.equal(result.status, 'SUCCEEDED', JSON.stringify(result.providerStats));
    assert.ok(result.sourcesSaved > 0);
    assert.ok(result.findingsCreated > 0);

    const run = await prisma.researchRun.findUniqueOrThrow({ where: { id: f.run.id } });
    assert.equal(run.status, 'SUCCEEDED');
    assert.ok(run.finishedAt);
    assert.equal(run.attempts, 1);

    const findings = await prisma.researchFinding.findMany({ where: { researchRunId: f.run.id } });
    assert.ok(findings.length > 0);
    // La IA nunca pudo escribir VERIFIED_FACT ni HYPOTHESIS.
    assert.ok(findings.every((finding) => !['VERIFIED_FACT', 'HYPOTHESIS'].includes(finding.kind)));

    const report = await prisma.researchReport.findUnique({ where: { researchRunId: f.run.id } });
    assert.ok(report);
    assert.ok(report.summary);

    // El estado comercial del prospecto no cambia (D5).
    const prospect = await prisma.prospect.findUniqueOrThrow({ where: { id: f.prospect.id } });
    assert.equal(prospect.status, 'NEW');

    // La invocación de IA quedó registrada para auditoría de consumo.
    const invocation = await prisma.aiInvocation.findFirst({ where: { organizationId: f.organization.id } });
    assert.ok(invocation);
    assert.equal(invocation.status, 'SUCCEEDED');
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
  }
});

integrationTest('reintento del worker: sin duplicados y sin reescribir el estado terminal', async () => {
  const f = await fixture();
  try {
    await executeResearch(baseInput(f));
    const findingsBefore = await prisma.researchFinding.count({ where: { researchRunId: f.run.id } });
    const sourcesBefore = await prisma.source.count({ where: { prospectId: f.prospect.id } });

    const retry = await executeResearch(baseInput(f));
    assert.equal(retry.status, 'FAILED', 'un run terminado no vuelve a ejecutarse');

    assert.equal(await prisma.researchFinding.count({ where: { researchRunId: f.run.id } }), findingsBefore);
    assert.equal(await prisma.source.count({ where: { prospectId: f.prospect.id } }), sourcesBefore);
    const run = await prisma.researchRun.findUniqueOrThrow({ where: { id: f.run.id } });
    assert.equal(run.status, 'SUCCEEDED', 'el estado terminal no se sobrescribe');
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
  }
});

integrationTest('notas manuales como fuente y proveedor único', async () => {
  const f = await fixture();
  try {
    const result = await executeResearch(
      baseInput(f, {
        sourcesProviders: [new ManualNotesProvider()],
        inputs: { notes: 'Reunión: la empresa busca proveedores de café para oficinas.' },
      }),
    );
    assert.ok(['SUCCEEDED', 'PARTIAL'].includes(result.status));
    const source = await prisma.source.findFirstOrThrow({ where: { prospectId: f.prospect.id } });
    assert.equal(source.sourceKind, 'MANUAL_NOTE');
    assert.match(source.url, /^note:/, 'una nota sin URL usa una identidad técnica estable');
    assert.ok(source.excerpt);
    assert.equal(source.excerpt?.includes('<script>'), false);
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
  }
});

integrationTest('salida inválida del modelo: se registra el error y no se guarda nada inventado', async () => {
  const f = await fixture();
  try {
    for (const scenario of ['invalid-json', 'invalid-schema'] as const) {
      const run = await prisma.researchRun.create({
        data: {
          organizationId: f.organization.id,
          prospectId: f.prospect.id,
          idempotencyKey: `invalid-${scenario}-${RUN_ID}`,
        },
      });
      const result = await executeResearch(
        baseInput(f, { researchRunId: run.id, aiProvider: new MockProvider({ scenario }) }),
      );

      assert.ok(['PARTIAL', 'FAILED'].includes(result.status), `${scenario}: ${result.status}`);
      const stored = await prisma.researchRun.findUniqueOrThrow({ where: { id: run.id } });
      assert.ok(['PARTIAL', 'FAILED'].includes(stored.status));
      assert.ok(stored.errorMessage, 'el error de validación queda registrado');
      assert.equal(await prisma.researchFinding.count({ where: { researchRunId: run.id } }), 0);
    }
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
  }
});

integrationTest('cancelación cooperativa antes de ejecutar', async () => {
  const f = await fixture();
  try {
    await prisma.researchRun.update({ where: { id: f.run.id }, data: { cancelRequestedAt: new Date() } });
    const result = await executeResearch(baseInput(f));
    assert.equal(result.status, 'CANCELLED');
    const run = await prisma.researchRun.findUniqueOrThrow({ where: { id: f.run.id } });
    assert.equal(run.status, 'CANCELLED');
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
  }
});

integrationTest('el orquestador acepta hipótesis de la IA pero nunca hechos verificados', async () => {
  const f = await fixture();
  const organizationDeleted = async () => prisma.organization.delete({ where: { id: f.organization.id } });
  try {
    const result = await executeResearch(baseInput(f));
    assert.ok(['SUCCEEDED', 'PARTIAL'].includes(result.status));

    const findings = await prisma.researchFinding.findMany({ where: { researchRunId: f.run.id } });
    assert.ok(findings.length > 0);
    // Regla dura, sin importar qué devuelva el modelo:
    assert.equal(findings.filter((finding) => finding.kind === 'VERIFIED_FACT').length, 0);
    // Ninguna hipótesis se convierte en hecho por sí sola.
    for (const hypothesis of findings.filter((finding) => finding.kind === 'HYPOTHESIS')) {
      assert.equal(hypothesis.verificationStatus, 'UNVERIFIED');
      assert.equal(hypothesis.reviewStatus, 'PENDING');
    }
    // Todo hallazgo conserva su método de extracción.
    assert.ok(findings.every((finding) => finding.extractionMethod === 'AI_EXTRACTION'));
  } finally {
    await organizationDeleted();
  }
});

integrationTest('aislamiento: un run de otra organización no se procesa', async () => {
  const f = await fixture();
  const other = await prisma.organization.create({
    data: { name: `Otra ${RUN_ID}`, slug: `otra-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}` },
  });
  try {
    const result = await executeResearch(baseInput(f, { organizationId: other.id }));
    assert.equal(result.status, 'FAILED');

    const run = await prisma.researchRun.findUniqueOrThrow({ where: { id: f.run.id } });
    assert.equal(run.status, 'PENDING', 'el run ajeno no se modifica');
    assert.equal(await prisma.source.count({ where: { prospectId: f.prospect.id } }), 0);
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
    await prisma.organization.delete({ where: { id: other.id } });
  }
});
