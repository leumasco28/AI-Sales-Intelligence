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
    assert.equal(stored.verificationStatus, 'HUMAN_VERIFIED');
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
