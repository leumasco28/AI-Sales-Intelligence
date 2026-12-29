import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import {
  prisma,
  addCorroboratingEvidence,
  closeResearchRun,
  compareRuns,
  computeResearchRunStats,
  createPendingResearchRun,
  findCachedInvocation,
  getCorrectionHistory,
  isCancellationRequested,
  listReportsForProspect,
  markResearchRunRunning,
  persistExtraction,
  recordInvocation,
  requestResearchRunCancellation,
  reviewFinding,
  toComparable,
  upsertResearchReport,
  upsertResearchSource,
  type ResearchSourceLike,
} from '@ai-sales/database';

/**
 * Integración de los servicios de dominio de Research contra PostgreSQL real.
 * Sin base de datos las pruebas se OMITEN con el motivo (nunca como exitosas).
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
const RUN_ID = `rs${Date.now().toString(36)}`;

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
  const otherOrganization = await prisma.organization.create({
    data: { name: `Otra ${RUN_ID}`, slug: `otra-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}` },
  });
  const user = await prisma.user.create({
    data: { email: `reviewer-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}@test.local`, passwordHash: 'x' },
  });
  const profile = await prisma.businessProfile.create({ data: { organizationId: organization.id, name: 'Perfil' } });
  const prospect = await prisma.prospect.create({
    data: {
      organizationId: organization.id,
      companyName: 'Acme',
      normalizedName: 'acme',
      dedupeKey: `domain:acme-${RUN_ID}.com`,
      domain: `acme-${RUN_ID}.com`,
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
  return { organization, otherOrganization, user, profile, prospect, run };
}

const source: ResearchSourceLike = {
  kind: 'COMPANY_WEBSITE',
  url: 'https://acme.com/contacto',
  title: 'Contacto',
  content: 'Acme fabrica equipos industriales en Bogotá.',
  retrievedAt: '2026-01-01T00:00:00.000Z',
  providerId: 'mock',
  metadata: {},
};

integrationTest('fuentes: idempotentes y sin sobrescribir la evidencia original', async () => {
  const f = await fixture();
  try {
    const first = await prisma.$transaction((tx) =>
      upsertResearchSource(tx, { organizationId: f.organization.id, prospectId: f.prospect.id, source }),
    );
    assert.equal(first.created, true);

    const second = await prisma.$transaction((tx) =>
      upsertResearchSource(tx, {
        organizationId: f.organization.id,
        prospectId: f.prospect.id,
        source: { ...source, content: 'Contenido nuevo', retrievedAt: '2026-02-01T00:00:00.000Z' },
      }),
    );
    assert.equal(second.created, false, 'la misma sourceKey no crea otra fuente');
    assert.equal(second.source.id, first.source.id);

    const stored = await prisma.source.findUniqueOrThrow({ where: { id: first.source.id } });
    assert.equal(stored.accessedAt.toISOString(), '2026-01-01T00:00:00.000Z', 'accessedAt original conservado');
    assert.equal(stored.url, source.url, 'URL original conservada');
    assert.ok(stored.retentionUntil, 'se calcula la retención (D6)');

    // Otra organización no puede registrar una fuente sobre un prospecto ajeno.
    await assert.rejects(
      () =>
        prisma.$transaction((tx) =>
          upsertResearchSource(tx, {
            organizationId: f.otherOrganization.id,
            prospectId: f.prospect.id,
            source,
          }),
        ),
      /NOT_FOUND/,
    );
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
    await prisma.organization.delete({ where: { id: f.otherOrganization.id } });
    await prisma.user.delete({ where: { id: f.user.id } });
  }
});

integrationTest('hallazgos: idempotencia, evidencia múltiple y corroboración', async () => {
  const f = await fixture();
  try {
    const s1 = await prisma.$transaction((tx) =>
      upsertResearchSource(tx, { organizationId: f.organization.id, prospectId: f.prospect.id, source }),
    );
    const s2 = await prisma.$transaction((tx) =>
      upsertResearchSource(tx, {
        organizationId: f.organization.id,
        prospectId: f.prospect.id,
        source: { ...source, url: 'https://directorio.com/acme', providerId: 'csv' },
      }),
    );

    const output = {
      summary: 'Resumen',
      fitAssessment: { level: 'MEDIUM' as const, rationale: 'Razón' },
      findings: [
        {
          category: 'ACTIVITY',
          claim: 'Fábrica equipos',
          kind: 'SOURCE_REPORTED' as const,
          confidence: 0.7,
          sourceIndex: 0,
          evidenceQuote: 'cita',
        },
      ],
      missing: [],
    };
    const sourceIdByIndex = new Map([[0, s1.source.id]]);

    const first = await prisma.$transaction((tx) =>
      persistExtraction(tx, {
        organizationId: f.organization.id,
        researchRunId: f.run.id,
        prospectId: f.prospect.id,
        sourceIdByIndex,
        output,
      }),
    );
    assert.equal(first.created, 1);

    // Reintento: misma clave, no duplica.
    const retry = await prisma.$transaction((tx) =>
      persistExtraction(tx, {
        organizationId: f.organization.id,
        researchRunId: f.run.id,
        prospectId: f.prospect.id,
        sourceIdByIndex,
        output,
      }),
    );
    assert.equal(retry.created, 0);
    assert.equal(retry.duplicates, 1);
    assert.equal(await prisma.researchFinding.count({ where: { researchRunId: f.run.id } }), 1);

    const finding = await prisma.researchFinding.findFirstOrThrow({ where: { researchRunId: f.run.id } });
    // Evidencia desde otra fuente => CORROBORATED.
    const corroborated = await prisma.$transaction((tx) =>
      addCorroboratingEvidence(tx, finding.id, s2.source.id, 'otra cita'),
    );
    assert.equal(corroborated.verificationStatus, 'CORROBORATED');

    // La revisión humana no se degrada por nueva evidencia.
    await prisma.$transaction((tx) =>
      reviewFinding(tx, {
        organizationId: f.organization.id,
        findingId: finding.id,
        userId: f.user.id,
        decision: 'ACCEPTED',
      }),
    );
    const afterHuman = await prisma.$transaction((tx) =>
      addCorroboratingEvidence(tx, finding.id, s1.source.id, 'cita repetida'),
    );
    // Aceptar NO verifica: el estado de verificación se conserva y la nueva evidencia no lo degrada.
    assert.equal(afterHuman.verificationStatus, 'CORROBORATED');
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
    await prisma.organization.delete({ where: { id: f.otherOrganization.id } });
    await prisma.user.delete({ where: { id: f.user.id } });
  }
});

integrationTest('la IA no puede persistir hechos verificados (aunque sí hipótesis)', async () => {
  const f = await fixture();
  try {
    for (const kind of ['VERIFIED_FACT'] as const) {
      await assert.rejects(
        () =>
          prisma.$transaction((tx) =>
            persistExtraction(tx, {
              organizationId: f.organization.id,
              researchRunId: f.run.id,
              prospectId: f.prospect.id,
              sourceIdByIndex: new Map(),
              output: {
                summary: 's',
                fitAssessment: { level: 'UNKNOWN', rationale: 'r' },
                findings: [
                  { category: 'ACTIVITY', claim: `Afirmación ${kind}`, kind, confidence: 0.5, sourceIndex: null, evidenceQuote: null },
                ],
                missing: [],
              } as never,
            }),
          ),
        /no puede persistir/,
      );
    }
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
    await prisma.organization.delete({ where: { id: f.otherOrganization.id } });
    await prisma.user.delete({ where: { id: f.user.id } });
  }
});

integrationTest('revisión: corrección crea un hallazgo nuevo e historial sin sobrescribir', async () => {
  const f = await fixture();
  try {
    const original = await prisma.researchFinding.create({
      data: {
        organizationId: f.organization.id,
        researchRunId: f.run.id,
        prospectId: f.prospect.id,
        findingKey: 'original-key',
        category: 'ACTIVITY',
        claim: 'Afirmación original',
        kind: 'SOURCE_REPORTED',
        confidence: 0.5,
        extractionMethod: 'AI_EXTRACTION',
      },
    });

    const reviewed = await prisma.$transaction((tx) =>
      reviewFinding(tx, {
        organizationId: f.organization.id,
        findingId: original.id,
        userId: f.user.id,
        decision: 'CORRECTED',
        corrections: { claim: 'Afirmación corregida', confidence: 0.9 },
        correctionReason: 'Cita mal transcrita',
      }),
    );
    assert.equal(reviewed.supersededFindingId, original.id);
    assert.ok(reviewed.correctionId);

    const untouched = await prisma.researchFinding.findUniqueOrThrow({ where: { id: original.id } });
    assert.equal(untouched.claim, 'Afirmación original', 'el original no se sobrescribe');
    assert.equal(untouched.reviewStatus, 'CORRECTED');

    const replacement = await prisma.researchFinding.findUniqueOrThrow({ where: { id: reviewed.findingId } });
    assert.equal(replacement.claim, 'Afirmación corregida');
    assert.equal(replacement.supersedesId, original.id);

    const history = await getCorrectionHistory(prisma, f.organization.id, original.id);
    assert.equal(history.length, 1);
    assert.equal(history[0]?.user?.email.startsWith('reviewer-'), true);
    assert.equal(history[0]?.reason, 'Cita mal transcrita');

    // Un hallazgo de otra organización no es visible.
    await assert.rejects(() => getCorrectionHistory(prisma, f.otherOrganization.id, original.id), /NOT_FOUND/);
    await assert.rejects(
      () =>
        prisma.$transaction((tx) =>
          reviewFinding(tx, {
            organizationId: f.otherOrganization.id,
            findingId: original.id,
            userId: f.user.id,
            decision: 'ACCEPTED',
          }),
        ),
      /NOT_FOUND/,
    );
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
    await prisma.organization.delete({ where: { id: f.otherOrganization.id } });
    await prisma.user.delete({ where: { id: f.user.id } });
  }
});

integrationTest('solo MANAGER puede marcar VERIFIED_FACT', async () => {
  const f = await fixture();
  try {
    const finding = await prisma.researchFinding.create({
      data: {
        organizationId: f.organization.id,
        researchRunId: f.run.id,
        prospectId: f.prospect.id,
        findingKey: 'verify-key',
        category: 'ACTIVITY',
        claim: 'Afirmación',
        kind: 'SOURCE_REPORTED',
        confidence: 0.6,
        extractionMethod: 'AI_EXTRACTION',
        // VERIFIED_FACT exige evidencia: se aporta una cita válida.
        evidenceQuote: 'Cita que respalda la afirmación',
      },
    });

    await assert.rejects(
      () =>
        prisma.$transaction((tx) =>
          reviewFinding(tx, {
            organizationId: f.organization.id,
            findingId: finding.id,
            userId: f.user.id,
            decision: 'CORRECTED',
            corrections: { kind: 'VERIFIED_FACT' },
          }),
        ),
      /FORBIDDEN/,
    );

    const ok = await prisma.$transaction((tx) =>
      reviewFinding(tx, {
        organizationId: f.organization.id,
        findingId: finding.id,
        userId: f.user.id,
        decision: 'CORRECTED',
        corrections: { kind: 'VERIFIED_FACT' },
        canVerify: true,
        verificationMethod: 'Consulta a la cámara de comercio con el NIT publicado',
      }),
    );
    assert.equal(ok.verificationStatus, 'HUMAN_VERIFIED');
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
    await prisma.organization.delete({ where: { id: f.otherOrganization.id } });
    await prisma.user.delete({ where: { id: f.user.id } });
  }
});

integrationTest('informes: uno por ejecución, historial preservado', async () => {
  const f = await fixture();
  try {
    const first = await prisma.$transaction((tx) =>
      upsertResearchReport(tx, {
        organizationId: f.organization.id,
        prospectId: f.prospect.id,
        researchRunId: f.run.id,
        summary: 'Informe 1',
        fit: { level: 'MEDIUM', rationale: 'r' },
        potentialNeeds: ['necesidad'],
        uncertainties: [],
        missingInfo: [],
        confidence: 0.5,
      }),
    );
    assert.equal(first.created, true);

    const again = await prisma.$transaction((tx) =>
      upsertResearchReport(tx, {
        organizationId: f.organization.id,
        prospectId: f.prospect.id,
        researchRunId: f.run.id,
        summary: 'Informe 1 actualizado',
        fit: { level: 'HIGH', rationale: 'r' },
        potentialNeeds: [],
        uncertainties: [],
        missingInfo: [],
        confidence: 0.7,
      }),
    );
    assert.equal(again.created, false);
    assert.equal(again.id, first.id);

    // Otra ejecución del mismo prospecto conserva su propio informe.
    const run2 = await prisma.researchRun.create({
      data: {
        organizationId: f.organization.id,
        prospectId: f.prospect.id,
        idempotencyKey: `run2-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}`,
      },
    });
    await prisma.$transaction((tx) =>
      upsertResearchReport(tx, {
        organizationId: f.organization.id,
        prospectId: f.prospect.id,
        researchRunId: run2.id,
        summary: 'Informe 2',
        fit: { level: 'LOW', rationale: 'r' },
        potentialNeeds: [],
        uncertainties: [],
        missingInfo: [],
        confidence: null,
      }),
    );

    const history = await listReportsForProspect(prisma, f.organization.id, f.prospect.id);
    assert.equal(history.length, 2, 'se conservan los informes de ambas ejecuciones');
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
    await prisma.organization.delete({ where: { id: f.otherOrganization.id } });
    await prisma.user.delete({ where: { id: f.user.id } });
  }
});

integrationTest('caché de IA: aislada por organización', async () => {
  const f = await fixture();
  try {
    const inputHash = 'a'.repeat(64);
    const record = (organizationId: string) =>
      prisma.$transaction((tx) =>
        recordInvocation(tx, {
          organizationId,
          researchRunId: null,
          provider: 'mock',
          model: 'mock-model',
          purpose: 'RESEARCH_EXTRACTION',
          inputHash,
          outputJson: { summary: `salida de ${organizationId}` },
          status: 'SUCCEEDED',
          tokensInput: 10,
          tokensOutput: 5,
          durationMs: 3,
          errorMessage: null,
        }),
      );

    await record(f.organization.id);
    await record(f.otherOrganization.id);

    const mine = await prisma.$transaction((tx) => findCachedInvocation(tx, f.organization.id, inputHash));
    const other = await prisma.$transaction((tx) => findCachedInvocation(tx, f.otherOrganization.id, inputHash));

    assert.deepEqual(mine?.outputJson, { summary: `salida de ${f.organization.id}` });
    assert.deepEqual(other?.outputJson, { summary: `salida de ${f.otherOrganization.id}` }, 'nunca comparte caché entre tenants');
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
    await prisma.organization.delete({ where: { id: f.otherOrganization.id } });
    await prisma.user.delete({ where: { id: f.user.id } });
  }
});

integrationTest('runs: idempotencia, estado terminal único, cancelación y estadísticas', async () => {
  const f = await fixture();
  try {
    // Idempotencia por clave
    const created = await createPendingResearchRun(prisma, {
      organizationId: f.organization.id,
      prospectId: f.prospect.id,
      idempotencyKey: `idem-${RUN_ID}`,
      providers: ['mock'],
    });
    const replay = await createPendingResearchRun(prisma, {
      organizationId: f.organization.id,
      prospectId: f.prospect.id,
      idempotencyKey: `idem-${RUN_ID}`,
      providers: ['mock'],
    });
    assert.equal(replay.replayed, true);
    assert.equal(replay.run.id, created.run.id);

    // La misma clave en otra organización no colisiona.
    const otherProspect = await prisma.prospect.create({
      data: { organizationId: f.otherOrganization.id, companyName: 'Otra', normalizedName: 'otra', dedupeKey: 'name:otra' },
    });
    const inOther = await createPendingResearchRun(prisma, {
      organizationId: f.otherOrganization.id,
      prospectId: otherProspect.id,
      idempotencyKey: `idem-${RUN_ID}`,
      providers: ['mock'],
    });
    assert.notEqual(inOther.run.id, created.run.id);

    // No se crea un run para un prospecto ajeno.
    await assert.rejects(
      () =>
        createPendingResearchRun(prisma, {
          organizationId: f.otherOrganization.id,
          prospectId: f.prospect.id,
          idempotencyKey: `ajeno-${RUN_ID}`,
          providers: ['mock'],
        }),
      /NOT_FOUND/,
    );

    // RUNNING y cierre terminal único
    assert.equal((await prisma.$transaction((tx) => markResearchRunRunning(tx, f.organization.id, created.run.id))).started, true);
    const close1 = await prisma.$transaction((tx) =>
      closeResearchRun(tx, { organizationId: f.organization.id, runId: created.run.id, status: 'SUCCEEDED' }),
    );
    const close2 = await prisma.$transaction((tx) =>
      closeResearchRun(tx, { organizationId: f.organization.id, runId: created.run.id, status: 'FAILED' }),
    );
    assert.equal(close1.closed, true);
    assert.equal(close2.closed, false, 'un estado terminal no se sobrescribe');
    assert.equal(close2.status, 'SUCCEEDED');

    // Cancelación de un terminado: rechazada y el registro se conserva.
    await assert.rejects(
      () =>
        prisma.$transaction((tx) => requestResearchRunCancellation(tx, f.organization.id, created.run.id)),
      /RUN_NOT_TERMINABLE/,
    );
    assert.ok(await prisma.researchRun.findUnique({ where: { id: created.run.id } }));

    // Cancelación cooperativa de uno activo.
    const active = await prisma.researchRun.create({
      data: { organizationId: f.organization.id, prospectId: f.prospect.id, idempotencyKey: `active-${RUN_ID}` },
    });
    const cancel = await prisma.$transaction((tx) =>
      requestResearchRunCancellation(tx, f.organization.id, active.id),
    );
    assert.equal(cancel.cancelRequested, true);
    assert.equal(await prisma.$transaction((tx) => isCancellationRequested(tx, f.organization.id, active.id)), true);
    // Otra organización no lo ve.
    await assert.rejects(
      () => prisma.$transaction((tx) => requestResearchRunCancellation(tx, f.otherOrganization.id, active.id)),
      /NOT_FOUND/,
    );

    // Estadísticas derivadas de registros reales.
    const stats = await prisma.$transaction((tx) => computeResearchRunStats(tx, f.organization.id, created.run.id));
    assert.equal(stats.findingsTotal, 0);
    assert.equal(stats.pendingReview, 0);
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
    await prisma.organization.delete({ where: { id: f.otherOrganization.id } });
    await prisma.user.delete({ where: { id: f.user.id } });
  }
});

integrationTest('reglas de aceptación: evidencia obligatoria, descarte libre y verificación documentada', async () => {
  const f = await fixture();
  try {
    const run = f.run.id;
    const make = (key: string) =>
      prisma.researchFinding.create({
        data: {
          organizationId: f.organization.id,
          researchRunId: run,
          prospectId: f.prospect.id,
          findingKey: key,
          category: 'ACTIVITY',
          claim: `Afirmación ${key}`,
          kind: 'SOURCE_REPORTED',
          confidence: 0.5,
          extractionMethod: 'AI_EXTRACTION',
        },
      });

    // 1. Sin evidencia no se puede ACEPTAR.
    const sinEvidencia = await make('sin-evidencia');
    await assert.rejects(
      () =>
        prisma.$transaction((tx) =>
          reviewFinding(tx, {
            organizationId: f.organization.id,
            findingId: sinEvidencia.id,
            userId: f.user.id,
            decision: 'ACCEPTED',
          }),
        ),
      /EVIDENCE_REQUIRED/,
    );
    // ...pero sí DESCARTAR.
    const descartado = await prisma.$transaction((tx) =>
      reviewFinding(tx, {
        organizationId: f.organization.id,
        findingId: sinEvidencia.id,
        userId: f.user.id,
        decision: 'REJECTED',
      }),
    );
    assert.equal(descartado.verificationStatus, 'REJECTED');

    // 2. Con cita de evidencia principal sí se acepta.
    const conCita = await prisma.researchFinding.create({
      data: {
        organizationId: f.organization.id,
        researchRunId: run,
        prospectId: f.prospect.id,
        findingKey: 'con-cita',
        category: 'ACTIVITY',
        claim: 'Afirmación con cita',
        kind: 'SOURCE_REPORTED',
        confidence: 0.6,
        extractionMethod: 'AI_EXTRACTION',
        evidenceQuote: 'Cita textual de la fuente',
      },
    });
    const aceptado = await prisma.$transaction((tx) =>
      reviewFinding(tx, {
        organizationId: f.organization.id,
        findingId: conCita.id,
        userId: f.user.id,
        decision: 'ACCEPTED',
      }),
    );
    // Aceptar no equivale a verificar: no se eleva a HUMAN_VERIFIED.
    assert.equal(aceptado.verificationStatus, 'UNVERIFIED');

    // 3. VERIFIED_FACT exige procedimiento de verificación documentado.
    const paraVerificar = await prisma.researchFinding.create({
      data: {
        organizationId: f.organization.id,
        researchRunId: run,
        prospectId: f.prospect.id,
        findingKey: 'para-verificar',
        category: 'ACTIVITY',
        claim: 'Afirmación para verificar',
        kind: 'SOURCE_REPORTED',
        confidence: 0.5,
        extractionMethod: 'AI_EXTRACTION',
        evidenceQuote: 'Cita de la fuente original',
      },
    });
    await assert.rejects(
      () =>
        prisma.$transaction((tx) =>
          reviewFinding(tx, {
            organizationId: f.organization.id,
            findingId: paraVerificar.id,
            userId: f.user.id,
            decision: 'CORRECTED',
            corrections: { kind: 'VERIFIED_FACT' },
            canVerify: true,
          }),
        ),
      /VERIFICATION_REQUIRED/,
    );
    const verificado = await prisma.$transaction((tx) =>
      reviewFinding(tx, {
        organizationId: f.organization.id,
        findingId: paraVerificar.id,
        userId: f.user.id,
        decision: 'CORRECTED',
        corrections: { kind: 'VERIFIED_FACT' },
        canVerify: true,
        verificationMethod: 'Llamada telefónica al contacto publicado en la web oficial',
      }),
    );
    assert.equal(verificado.verificationStatus, 'HUMAN_VERIFIED');

    const stored = await prisma.researchFinding.findUniqueOrThrow({ where: { id: verificado.findingId } });
    const meta = stored.metadata as { verification?: { method: string; verifiedBy: string } } | null;
    assert.match(meta?.verification?.method ?? '', /telefónica/);
    assert.equal(meta?.verification?.verifiedBy, f.user.id, 'queda registrado quién verificó');
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
    await prisma.organization.delete({ where: { id: f.otherOrganization.id } });
    await prisma.user.delete({ where: { id: f.user.id } });
  }
});

integrationTest('la IA puede persistir HYPOTHESIS pero nunca VERIFIED_FACT', async () => {
  const f = await fixture();
  try {
    const output = {
      summary: 's',
      fitAssessment: { level: 'UNKNOWN' as const, rationale: 'r' },
      findings: [
        {
          category: 'NEEDS',
          claim: 'Podría necesitar café para sus salas',
          kind: 'HYPOTHESIS' as const,
          confidence: 0.3,
          sourceIndex: null,
          evidenceQuote: null,
        },
      ],
      missing: [],
    };
    const result = await prisma.$transaction((tx) =>
      persistExtraction(tx, {
        organizationId: f.organization.id,
        researchRunId: f.run.id,
        prospectId: f.prospect.id,
        sourceIdByIndex: new Map(),
        output,
      }),
    );
    assert.equal(result.created, 1);

    const hypothesis = await prisma.researchFinding.findFirstOrThrow({ where: { researchRunId: f.run.id } });
    assert.equal(hypothesis.kind, 'HYPOTHESIS');
    // Una hipótesis no participa de la verificación automática.
    assert.equal(hypothesis.verificationStatus, 'UNVERIFIED');

    await assert.rejects(
      () =>
        prisma.$transaction((tx) =>
          persistExtraction(tx, {
            organizationId: f.organization.id,
            researchRunId: f.run.id,
            prospectId: f.prospect.id,
            sourceIdByIndex: new Map(),
            output: {
              ...output,
              findings: [{ ...output.findings[0], kind: 'VERIFIED_FACT' }],
            } as never,
          }),
        ),
      /no puede persistir/,
    );
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
    await prisma.organization.delete({ where: { id: f.otherOrganization.id } });
    await prisma.user.delete({ where: { id: f.user.id } });
  }
});

integrationTest('historial: varias ejecuciones del mismo prospecto se comparan sin sobrescribirse', async () => {
  const f = await fixture();
  try {
    const run2 = await prisma.researchRun.create({
      data: { organizationId: f.organization.id, prospectId: f.prospect.id, idempotencyKey: `hist2-${RUN_ID}` },
    });

    const make = async (runId: string, claim: string, key: string) =>
      prisma.researchFinding.create({
        data: {
          organizationId: f.organization.id,
          researchRunId: runId,
          prospectId: f.prospect.id,
          findingKey: key,
          category: 'ACTIVITY',
          claim,
          kind: 'SOURCE_REPORTED',
          confidence: 0.5,
          extractionMethod: 'AI_EXTRACTION',
        },
      });

    await make(f.run.id, 'Afirmación A', 'k1');
    await make(f.run.id, 'Afirmación B', 'k2');
    await make(run2.id, 'Afirmación A', 'k1');
    await make(run2.id, 'Afirmación B mejorada', 'k2');
    await make(run2.id, 'Afirmación C', 'k3');

    const load = async (runId: string) =>
      (await prisma.researchFinding.findMany({ where: { researchRunId: runId }, orderBy: { findingKey: 'asc' } })).map(toComparable);

    const comparison = compareRuns(await load(f.run.id), await load(run2.id));
    assert.deepEqual(comparison.added, ['k3']);
    assert.deepEqual(comparison.changed, ['k2']);
    assert.equal(comparison.unchanged, 1);
    assert.deepEqual(comparison.removed, []);

    // Nada se sobrescribió: la primera ejecución conserva sus 2 hallazgos originales.
    assert.equal(await prisma.researchFinding.count({ where: { researchRunId: f.run.id } }), 2);
  } finally {
    await prisma.organization.delete({ where: { id: f.organization.id } });
    await prisma.organization.delete({ where: { id: f.otherOrganization.id } });
    await prisma.user.delete({ where: { id: f.user.id } });
  }
});
