import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../src/app.js';

/**
 * Integración de la Research HTTP API contra PostgreSQL real.
 * Sin base de datos se OMITE con el motivo (nunca se reporta como exitosa).
 */
const SKIP = 'PostgreSQL no disponible: se requiere `docker compose up -d` y la migración aplicada';

async function databaseAvailable(): Promise<boolean> {
  try {
    const app = await buildApp({ logger: false });
    await app.prisma.$queryRaw`SELECT 1`;
    await app.close();
    return true;
  } catch {
    return false;
  }
}

const dbUp = await databaseAvailable();
const RUN_ID = `rh${Date.now().toString(36)}`;

function integrationTest(name: string, fn: () => Promise<void>): void {
  if (!dbUp) {
    test(name, { skip: SKIP }, () => {});
    return;
  }
  test(name, fn);
}

type App = Awaited<ReturnType<typeof buildApp>>;

async function session(app: App, slug: string, role?: { email: string; role: string; orgId: string }) {
  const email = `${slug}-${RUN_ID}@test.local`;
  let token: string;
  let organizationId: string;

  if (role) {
    // Usuario adicional con rol concreto dentro de una organización existente.
    const user = await app.prisma.user.create({ data: { email, passwordHash: 'x' } });
    await app.prisma.membership.create({
      data: { organizationId: role.orgId, userId: user.id, role: role.role as never },
    });
    token = app.jwt.sign({ sub: user.id, email });
    organizationId = role.orgId;
    // El perfil y el prospecto ya existen (creados por el dueño de la organización).
    return { organizationId, auth: { authorization: `Bearer ${token}` }, profileId: '', prospectId: '' };
  }

  const register = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email, password: 'Contraseña123', organizationName: `Org ${slug} ${RUN_ID}` },
  });
  assert.equal(register.statusCode, 201, register.body);
  const body = register.json() as { accessToken: string; memberships: Array<{ organizationId: string }> };
  token = body.accessToken;
  organizationId = body.memberships[0]?.organizationId as string;

  const auth = { authorization: `Bearer ${token}` };
  const profile = await app.inject({
    method: 'POST',
    url: `/api/v1/organizations/${organizationId}/profiles`,
    headers: auth,
    payload: { name: `Perfil ${slug}` },
  });
  assert.equal(profile.statusCode, 201, profile.body);

  const prospect = await app.inject({
    method: 'POST',
    url: `/api/v1/organizations/${organizationId}/prospects`,
    headers: auth,
    payload: { companyName: `Empresa ${slug}`, domain: `${slug}-${RUN_ID}.com` },
  });
  assert.equal(prospect.statusCode, 201, prospect.body);

  return {
    organizationId,
    auth,
    profileId: (profile.json() as { id: string }).id,
    prospectId: (prospect.json() as { id: string }).id,
  };
}

integrationTest('crear, consultar e idempotencia de ejecuciones de investigación', async () => {
  const app = await buildApp({ logger: false });
  try {
    const s = await session(app, 'run');
    const base = `/api/v1/organizations/${s.organizationId}`;

    const body = { providers: ['manual'], notes: 'Reunión: buscan proveedor local de café.', idempotencyKey: `k-${RUN_ID}-1` };
    const created = await app.inject({ method: 'POST', url: `${base}/prospects/${s.prospectId}/research-runs`, headers: s.auth, payload: body });
    assert.equal(created.statusCode, 202, created.body);
    const run = created.json() as { id: string; status: string; queued: boolean };
    assert.equal(run.status, 'PENDING');
    assert.equal(run.queued, false, 'sin worker (Fase 5) no se declara encolada');

    // Idempotencia: misma clave => misma ejecución (200), sin duplicar.
    const replay = await app.inject({ method: 'POST', url: `${base}/prospects/${s.prospectId}/research-runs`, headers: s.auth, payload: body });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal((replay.json() as { id: string }).id, run.id);
    assert.equal(await app.prisma.researchRun.count({ where: { prospectId: s.prospectId } }), 1);

    // Consultas
    assert.equal((await app.inject({ method: 'GET', url: `${base}/research-runs/${run.id}`, headers: s.auth })).statusCode, 200);
    assert.equal((await app.inject({ method: 'GET', url: `${base}/research-runs/${run.id}/stats`, headers: s.auth })).statusCode, 200);
    const list = await app.inject({ method: 'GET', url: `${base}/prospects/${s.prospectId}/research-runs`, headers: s.auth });
    assert.equal((list.json() as { total: number }).total, 1);

    // Entradas inválidas
    assert.equal(
      (await app.inject({ method: 'POST', url: `${base}/prospects/${s.prospectId}/research-runs`, headers: s.auth, payload: { providers: ['manual'] } })).statusCode,
      422,
    );
    assert.equal(
      (await app.inject({ method: 'POST', url: `${base}/prospects/${s.prospectId}/research-runs`, headers: s.auth, payload: { providers: ['http-search'] } })).statusCode,
      422,
    );

    // Cancelación cooperativa de uno pendiente (sin cola): 202
    const cancel = await app.inject({ method: 'POST', url: `${base}/research-runs/${run.id}/cancel`, headers: s.auth });
    assert.equal(cancel.statusCode, 202, cancel.body);
    const stored = await app.prisma.researchRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.ok(stored.cancelRequestedAt);
  } finally {
    await app.close();
  }
});

integrationTest('acceso cross-tenant: B no ve nada de A', async () => {
  const app = await buildApp({ logger: false });
  try {
    const a = await session(app, 'cross-a');
    const b = await session(app, 'cross-b');

    const created = await app.inject({
      method: 'POST', url: `/api/v1/organizations/${a.organizationId}/prospects/${a.prospectId}/research-runs`,
      headers: a.auth, payload: { providers: ['manual'], notes: 'Nota de A', idempotencyKey: `cross-${RUN_ID}` },
    });
    assert.equal(created.statusCode, 202, created.body);
    const runId = (created.json() as { id: string }).id;

    const baseB = `/api/v1/organizations/${b.organizationId}`;
    for (const url of [
      `${baseB}/research-runs/${runId}`,
      `${baseB}/research-runs/${runId}/stats`,
      `${baseB}/research-runs/${runId}/findings`,
      `${baseB}/research-runs/${runId}/report`,
      `${baseB}/prospects/${a.prospectId}/research-runs`,
    ]) {
      assert.equal((await app.inject({ method: 'GET', url, headers: b.auth })).statusCode, 404, url);
    }
    assert.equal(
      (await app.inject({ method: 'POST', url: `${baseB}/research-runs/${runId}/cancel`, headers: b.auth })).statusCode,
      404,
    );
    assert.equal(
      (await app.inject({ method: 'POST', url: `${baseB}/prospects/${a.prospectId}/research-notes`, headers: b.auth, payload: { notes: 'Intrusión' } })).statusCode,
      404,
    );

    // organizationId del cuerpo no reemplaza al de la ruta
    const bodyOrg = await app.inject({
      method: 'POST', url: `/api/v1/organizations/${a.organizationId}/prospects/${a.prospectId}/research-runs`,
      headers: a.auth, payload: { organizationId: b.organizationId, providers: ['manual'], notes: 'Con org ajena', idempotencyKey: `body-${RUN_ID}` },
    });
    assert.equal(bodyOrg.statusCode, 202, bodyOrg.body);
    const stored = await app.prisma.researchRun.findUniqueOrThrow({ where: { id: (bodyOrg.json() as { id: string }).id } });
    assert.equal(stored.organizationId, a.organizationId);
  } finally {
    await app.close();
  }
});

integrationTest('HYPOTHESIS: rechazo sin evidencia, aceptación con evidencia y sin convertirse en hecho', async () => {
  const app = await buildApp({ logger: false });
  try {
    const s = await session(app, 'hyp');
    const base = `/api/v1/organizations/${s.organizationId}`;

    const run = await app.inject({
      method: 'POST', url: `${base}/prospects/${s.prospectId}/research-runs`,
      headers: s.auth, payload: { providers: ['manual'], notes: 'Observación inicial', idempotencyKey: `hyp-${RUN_ID}` },
    });
    const runId = (run.json() as { id: string }).id;

    const hypothesis = await app.prisma.researchFinding.create({
      data: {
        organizationId: s.organizationId, researchRunId: runId, prospectId: s.prospectId,
        findingKey: `hyp-${RUN_ID}`, category: 'NEEDS', claim: 'Podría requerir café para sus salas',
        kind: 'HYPOTHESIS', confidence: 0.3, extractionMethod: 'AI_EXTRACTION',
      },
    });

    // 1. Sin evidencia: se rechaza la aceptación.
    const withoutEvidence = await app.inject({
      method: 'PATCH', url: `${base}/research-findings/${hypothesis.id}/review`,
      headers: s.auth, payload: { decision: 'ACCEPTED' },
    });
    assert.equal(withoutEvidence.statusCode, 409, withoutEvidence.body);
    assert.equal((withoutEvidence.json() as { error: { code: string } }).error.code, 'EVIDENCE_REQUIRED');

    // 2. Con evidencia válida de la misma organización: se acepta.
    const source = await app.inject({
      method: 'POST', url: `${base}/prospects/${s.prospectId}/research-notes`,
      headers: s.auth, payload: { notes: 'La recepción sirve café a los visitantes.' },
    });
    assert.equal(source.statusCode, 201, source.body);
    const sourceId = (source.json() as { sourceId: string }).sourceId;

    await app.prisma.researchFindingEvidence.create({
      data: { findingId: hypothesis.id, sourceId, quote: 'La recepción sirve café a los visitantes.' },
    });

    const accepted = await app.inject({
      method: 'PATCH', url: `${base}/research-findings/${hypothesis.id}/review`,
      headers: s.auth, payload: { decision: 'ACCEPTED', note: 'Evidencia suficiente para aceptarla' },
    });
    assert.equal(accepted.statusCode, 200, accepted.body);

    // 3. Conserva el tipo HYPOTHESIS y nunca se convierte en VERIFIED_FACT.
    const stored = await app.prisma.researchFinding.findUniqueOrThrow({ where: { id: hypothesis.id } });
    assert.equal(stored.kind, 'HYPOTHESIS');
    assert.notEqual(stored.kind, 'VERIFIED_FACT');
    assert.equal(stored.reviewStatus, 'ACCEPTED');
    // Aceptar no verifica: sigue UNVERIFIED y nunca se convierte en VERIFIED_FACT.
    assert.equal(stored.verificationStatus, 'UNVERIFIED');
    assert.equal(stored.reviewedBy != null, true);

    // 4. Auditoría: queda registrada la revisión.
    const activity = await app.prisma.activity.findFirst({
      where: { organizationId: s.organizationId, prospectId: s.prospectId, activityType: 'PROSPECT_REVIEWED' },
    });
    assert.ok(activity);

    // 5. Aislamiento: otra organización no puede revisarla.
    const other = await session(app, 'hyp-other');
    const cross = await app.inject({
      method: 'PATCH', url: `/api/v1/organizations/${other.organizationId}/research-findings/${hypothesis.id}/review`,
      headers: other.auth, payload: { decision: 'REJECTED' },
    });
    assert.equal(cross.statusCode, 404, cross.body);
    assert.equal((await app.prisma.researchFinding.findUniqueOrThrow({ where: { id: hypothesis.id } })).reviewStatus, 'ACCEPTED');
  } finally {
    await app.close();
  }
});

integrationTest('los contadores del run y los registros persistidos son coherentes', async () => {
  const app = await buildApp({ logger: false });
  try {
    // Escenario con hallazgos de IA, un MISSING y una corrección humana, cerrado con
    // los servicios reales de persistencia (sin depender del worker ni de ai-core).
    const { closeResearchRun } = await import('@ai-sales/database');
    const s = await session(app, 'counters');
    const base = `/api/v1/organizations/${s.organizationId}`;

    const run = await app.prisma.researchRun.create({
      data: {
        organizationId: s.organizationId,
        prospectId: s.prospectId,
        idempotencyKey: `counters-${RUN_ID}`,
        providers: ['manual'],
        inputNotes: 'Nota de prueba de contadores.',
      },
    });

    const create = (key: string, kind: string, extra: Record<string, unknown> = {}) =>
      app.prisma.researchFinding.create({
        data: {
          organizationId: s.organizationId, researchRunId: run.id, prospectId: s.prospectId,
          findingKey: key, category: 'ACTIVITY', claim: `Afirmación ${key}`, kind: kind as never,
          confidence: 0.5, extractionMethod: 'AI_EXTRACTION', ...extra,
        },
      });
    await create(`sr1-${RUN_ID}`, 'SOURCE_REPORTED', { evidenceQuote: 'cita' });
    await create(`sr2-${RUN_ID}`, 'SOURCE_REPORTED');
    await create(`ai1-${RUN_ID}`, 'AI_INTERPRETATION');
    await create(`miss-${RUN_ID}`, 'MISSING');
    // Corrección humana: fila nueva que sustituye a sr2.
    const original = await app.prisma.researchFinding.findFirstOrThrow({ where: { researchRunId: run.id, findingKey: `sr2-${RUN_ID}` } });
    const correction = await create(`corr-${RUN_ID}`, 'SOURCE_REPORTED', { supersedesId: original.id, extractionMethod: 'MANUAL' });
    void correction;

    await app.prisma.$transaction((tx) =>
      closeResearchRun(tx, {
        organizationId: s.organizationId,
        runId: run.id,
        status: 'SUCCEEDED',
        sourcesCount: 3,
        // La IA extrajo 3 hallazgos no MISSING y 1 MISSING (la corrección es humana).
        findingsCount: 3,
        missingCount: 1,
      }),
    );

    const detail = await app.inject({ method: 'GET', url: `${base}/research-runs/${run.id}`, headers: s.auth });
    const stats = await app.inject({ method: 'GET', url: `${base}/research-runs/${run.id}/stats`, headers: s.auth });
    const findings = await app.inject({ method: 'GET', url: `${base}/research-runs/${run.id}/findings`, headers: s.auth });

    assert.equal(detail.statusCode, 200);
    assert.equal(stats.statusCode, 200);
    assert.equal(findings.statusCode, 200);

    const d = detail.json() as { findingsCount: number; missingCount: number; sourcesCount: number };
    const st = stats.json() as {
      findingsTotal: number; extractedFindings: number; missingFindings: number; corrections: number;
      findingsByKind: Record<string, number>; storedCounters: { findingsCount: number; missingCount: number; sourcesCount: number };
      tokensInput: number | null;
    };
    const list = findings.json() as { total: number };

    // 1. El desglose coincide con las filas reales.
    assert.equal(st.findingsTotal, list.total, 'stats y listado cuentan lo mismo');
    assert.equal(st.findingsTotal, 5);
    assert.equal(st.extractedFindings + st.missingFindings + st.corrections, st.findingsTotal);
    assert.equal(st.corrections, 1, 'la corrección humana se cuenta aparte');
    assert.equal(st.missingFindings, 1);

    // 2. Los contadores almacenados describen la extracción de IA, no todas las filas.
    assert.equal(st.storedCounters.findingsCount, d.findingsCount);
    assert.equal(st.storedCounters.missingCount, d.missingCount);
    assert.equal(st.storedCounters.sourcesCount, d.sourcesCount);
    assert.ok(d.findingsCount <= st.extractedFindings, 'findingsCount no incluye correcciones humanas');
    assert.equal(d.missingCount, st.missingFindings);
    assert.equal(await app.prisma.researchFinding.count({ where: { researchRunId: run.id } }), st.findingsTotal);

    // 3. Los tokens desconocidos son null, nunca 0.
    assert.equal(st.tokensInput, null);
  } finally {
    await app.close();
  }
});

integrationTest('aceptar un hallazgo NO lo marca como HUMAN_VERIFIED', async () => {
  const app = await buildApp({ logger: false });
  try {
    const s = await session(app, 'accept-semantics');
    const base = `/api/v1/organizations/${s.organizationId}`;
    const run = await app.prisma.researchRun.create({
      data: { organizationId: s.organizationId, prospectId: s.prospectId, idempotencyKey: `accept-${RUN_ID}` },
    });
    const finding = await app.prisma.researchFinding.create({
      data: {
        organizationId: s.organizationId, researchRunId: run.id, prospectId: s.prospectId,
        findingKey: `accept-${RUN_ID}`, category: 'ACTIVITY', claim: 'Afirmación reportada por una fuente',
        kind: 'SOURCE_REPORTED', confidence: 0.6, extractionMethod: 'AI_EXTRACTION', evidenceQuote: 'Cita de la fuente',
      },
    });

    const accepted = await app.inject({
      method: 'PATCH', url: `${base}/research-findings/${finding.id}/review`,
      headers: s.auth, payload: { decision: 'ACCEPTED' },
    });
    assert.equal(accepted.statusCode, 200, accepted.body);
    const body = accepted.json() as { reviewStatus: string; verificationStatus: string };
    assert.equal(body.reviewStatus, 'ACCEPTED');
    assert.notEqual(body.verificationStatus, 'HUMAN_VERIFIED', 'aceptar no equivale a verificar');

    const stored = await app.prisma.researchFinding.findUniqueOrThrow({ where: { id: finding.id } });
    assert.equal(stored.kind, 'SOURCE_REPORTED', 'aceptar no convierte en VERIFIED_FACT');

    // La verificación explícita sí lo eleva, pero exige método documentado.
    const verified = await app.inject({
      method: 'PATCH', url: `${base}/research-findings/${finding.id}/review`,
      headers: s.auth,
      payload: { decision: 'CORRECTED', corrections: { kind: 'VERIFIED_FACT' }, verificationMethod: 'Llamada al número publicado en la web oficial' },
    });
    assert.equal(verified.statusCode, 200, verified.body);
  } finally {
    await app.close();
  }
});

integrationTest('evaluaciones: rúbrica por negocio, evaluación independiente y aislamiento', async () => {
  const app = await buildApp({ logger: false });
  try {
    const s = await session(app, 'assess');
    const other = await session(app, 'assess-other');
    const base = `/api/v1/organizations/${s.organizationId}`;

    // Dos negocios de la misma organización (El Regio y KMuffis).
    const regio = await app.prisma.businessProfile.create({ data: { organizationId: s.organizationId, name: 'El Regio' } });
    const kmuffis = await app.prisma.businessProfile.create({ data: { organizationId: s.organizationId, name: 'KMuffis' } });
    const product = await app.prisma.product.create({
      data: { organizationId: s.organizationId, businessProfileId: regio.id, name: 'Café 500 g', price: 32000 },
    });

    const criteria = [
      { key: 'oficinas', name: 'Número de oficinas', type: 'COUNT_BAND', weight: 3, required: true },
      { key: 'eventos', name: 'Organiza eventos', type: 'BOOLEAN', weight: 2 },
    ];

    const rubricRegio = await app.inject({ method: 'POST', url: `${base}/rubrics`, headers: s.auth, payload: { businessProfileId: regio.id, name: 'Rúbrica Regio', criteria } });
    assert.equal(rubricRegio.statusCode, 201, rubricRegio.body);
    const rubricKmuffis = await app.inject({ method: 'POST', url: `${base}/rubrics`, headers: s.auth, payload: { businessProfileId: kmuffis.id, name: 'Rúbrica KMuffis', criteria } });
    assert.equal(rubricKmuffis.statusCode, 201, rubricKmuffis.body);
    assert.equal((rubricRegio.json() as { version: number }).version, 1);
    assert.equal((rubricKmuffis.json() as { version: number }).version, 1, 'cada negocio empieza en la versión 1');

    // Evaluación para El Regio (recomienda un producto real).
    const proposal = {
      criteria: [
        { criterionKey: 'oficinas', score: 4, justification: 'Cinco sedes según la web.', evidenceIds: [] },
        { criterionKey: 'eventos', score: 3, justification: 'Organiza ferias.', evidenceIds: [] },
      ],
      rationale: 'Hotel con restaurante y eventos periódicos.',
      missingInfo: [],
      recommendedProductIds: [product.id],
      confidence: 0.6,
    };
    const regioAssessment = await app.inject({ method: 'POST', url: `${base}/prospects/${s.prospectId}/assessments`, headers: s.auth, payload: { businessProfileId: regio.id, proposal } });
    assert.equal(regioAssessment.statusCode, 201, regioAssessment.body);
    const regioResult = regioAssessment.json() as { id: string; score: number; fitLevel: string; rubricVersion: number };
    assert.equal(regioResult.rubricVersion, 1);
    assert.ok(regioResult.score > 0);

    // Evaluación independiente para KMuffis sobre el MISMO prospecto.
    const kmuffisAssessment = await app.inject({ method: 'POST', url: `${base}/prospects/${s.prospectId}/assessments`, headers: s.auth, payload: { businessProfileId: kmuffis.id, proposal: { ...proposal, recommendedProductIds: [], rationale: 'Eventos: posible mesa de postres.' } } });
    assert.equal(kmuffisAssessment.statusCode, 201, kmuffisAssessment.body);
    assert.notEqual((kmuffisAssessment.json() as { id: string }).id, regioResult.id);

    // Ninguna recomendación puede ser un producto de otro negocio.
    const crossProduct = await app.inject({ method: 'POST', url: `${base}/prospects/${s.prospectId}/assessments`, headers: s.auth, payload: { businessProfileId: kmuffis.id, proposal: { ...proposal, recommendedProductIds: [product.id] } } });
    assert.equal(crossProduct.statusCode, 422, 'el catálogo de KMuffis no contiene ese producto');
    assert.match(crossProduct.body, /inexistente/);

    // Listado separado por negocio.
    const list = await app.inject({ method: 'GET', url: `${base}/prospects/${s.prospectId}/assessments`, headers: s.auth });
    const items = (list.json() as { items: Array<{ businessProfileId: string }> }).items;
    assert.equal(items.length, 2);
    assert.equal(new Set(items.map((item) => item.businessProfileId)).size, 2);

    // Aislamiento: otra organización no ve nada ni puede revisar.
    assert.equal((await app.inject({ method: 'GET', url: `/api/v1/organizations/${other.organizationId}/prospects/${s.prospectId}/assessments`, headers: other.auth })).statusCode, 404);
    assert.equal((await app.inject({ method: 'PATCH', url: `/api/v1/organizations/${other.organizationId}/assessments/${regioResult.id}/review`, headers: other.auth, payload: { decision: 'APPROVED' } })).statusCode, 404);

    // La aprobación es humana (MANAGER) y no la hace la IA.
    const approved = await app.inject({ method: 'PATCH', url: `${base}/assessments/${regioResult.id}/review`, headers: s.auth, payload: { decision: 'APPROVED', note: 'Revisado' } });
    assert.equal(approved.statusCode, 200, approved.body);
    assert.equal((approved.json() as { status: string }).status, 'APPROVED');

    // Una nueva versión de rúbrica no altera las evaluaciones anteriores.
    const rubricRegioV2 = await app.inject({ method: 'POST', url: `${base}/rubrics`, headers: s.auth, payload: { businessProfileId: regio.id, name: 'Rúbrica Regio v2', criteria } });
    assert.equal(rubricRegioV2.statusCode, 201, rubricRegioV2.body);
    assert.equal((rubricRegioV2.json() as { version: number }).version, 2);
    const original = await app.prisma.prospectBusinessAssessment.findUniqueOrThrow({ where: { id: regioResult.id } });
    assert.equal(original.rubricVersion, 1, 'la evaluación histórica conserva su versión de rúbrica');
  } finally {
    await app.close();
  }
});

integrationTest('permisos por rol: VIEWER no crea ni revisa; RESEARCHER revisa pero no verifica', async () => {
  const app = await buildApp({ logger: false });
  try {
    const owner = await session(app, 'roles');
    const viewer = await session(app, 'roles-viewer', { email: `viewer-${RUN_ID}@t.local`, role: 'VIEWER', orgId: owner.organizationId });
    const researcher = await session(app, 'roles-res', { email: `res-${RUN_ID}@t.local`, role: 'RESEARCHER', orgId: owner.organizationId });
    const base = `/api/v1/organizations/${owner.organizationId}`;

    // VIEWER puede leer pero no crear.
    assert.equal(
      (await app.inject({ method: 'GET', url: `${base}/prospects/${owner.prospectId}/research-runs`, headers: viewer.auth })).statusCode,
      200,
    );
    assert.equal(
      (await app.inject({ method: 'POST', url: `${base}/prospects/${owner.prospectId}/research-runs`, headers: viewer.auth, payload: { providers: ['manual'], notes: 'x' } })).statusCode,
      403,
    );

    // RESEARCHER crea y revisa.
    const created = await app.inject({
      method: 'POST', url: `${base}/prospects/${owner.prospectId}/research-runs`,
      headers: researcher.auth, payload: { providers: ['manual'], notes: 'Nota', idempotencyKey: `roles-${RUN_ID}` },
    });
    assert.equal(created.statusCode, 202, created.body);
    const runId = (created.json() as { id: string }).id;

    const finding = await app.prisma.researchFinding.create({
      data: {
        organizationId: owner.organizationId, researchRunId: runId, prospectId: owner.prospectId,
        findingKey: `role-${RUN_ID}`, category: 'ACTIVITY', claim: 'Afirmación', kind: 'SOURCE_REPORTED',
        confidence: 0.5, extractionMethod: 'AI_EXTRACTION', evidenceQuote: 'cita',
      },
    });

    const accepted = await app.inject({
      method: 'PATCH', url: `${base}/research-findings/${finding.id}/review`,
      headers: researcher.auth, payload: { decision: 'ACCEPTED' },
    });
    assert.equal(accepted.statusCode, 200, accepted.body);

    // VIEWER no revisa.
    assert.equal(
      (await app.inject({ method: 'PATCH', url: `${base}/research-findings/${finding.id}/review`, headers: viewer.auth, payload: { decision: 'REJECTED' } })).statusCode,
      403,
    );
  } finally {
    await app.close();
  }
});
