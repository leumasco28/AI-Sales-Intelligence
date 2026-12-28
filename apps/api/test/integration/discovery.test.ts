import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../src/app.js';

/**
 * Integración de la Discovery API (requiere PostgreSQL; la ejecución real de la cola
 * requiere además Redis). Sin infraestructura las pruebas se OMITEN con el motivo.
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
const RUN_ID = `disc${Date.now().toString(36)}`;

function integrationTest(name: string, fn: () => Promise<void>): void {
  if (!dbUp) {
    test(name, { skip: SKIP }, () => {});
    return;
  }
  test(name, fn);
}

async function setup(app: Awaited<ReturnType<typeof buildApp>>, slug: string) {
  const register = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email: `${slug}-${RUN_ID}@test.local`, password: 'Contraseña123', organizationName: `Org ${slug} ${RUN_ID}` },
  });
  assert.equal(register.statusCode, 201, register.body);
  const body = register.json() as { accessToken: string; memberships: Array<{ organizationId: string }> };
  const organizationId = body.memberships[0]?.organizationId as string;
  const auth = { authorization: `Bearer ${body.accessToken}` };

  const profile = await app.inject({
    method: 'POST',
    url: `/api/v1/organizations/${organizationId}/profiles`,
    headers: auth,
    payload: { name: `Perfil ${slug}` },
  });
  const campaign = await app.inject({
    method: 'POST',
    url: `/api/v1/organizations/${organizationId}/campaigns`,
    headers: auth,
    payload: { businessProfileId: (profile.json() as { id: string }).id, name: `Campaña ${slug}` },
  });
  assert.equal(campaign.statusCode, 201, campaign.body);
  return { organizationId, auth, campaignId: (campaign.json() as { id: string }).id };
}

integrationTest('validaciones y aislamiento de ejecuciones de discovery', async () => {
  const app = await buildApp({ logger: false });
  try {
    const a = await setup(app, 'disc-a');
    const b = await setup(app, 'disc-b');
    const baseA = `/api/v1/organizations/${a.organizationId}/campaigns/${a.campaignId}`;

    // Campaña en DRAFT no puede ejecutar discovery.
    const notReady = await app.inject({
      method: 'POST', url: `${baseA}/discovery-runs`, headers: a.auth, payload: { providers: ['mock'] },
    });
    assert.equal(notReady.statusCode, 409, notReady.body);

    await app.inject({ method: 'PATCH', url: `${baseA}/status`, headers: a.auth, payload: { status: 'READY' } });

    // Proveedor externo no configurado.
    const external = await app.inject({
      method: 'POST', url: `${baseA}/discovery-runs`, headers: a.auth, payload: { providers: ['http-search'] },
    });
    assert.equal(external.statusCode, 409, external.body);

    // CSV sin contenido.
    const csvMissing = await app.inject({
      method: 'POST', url: `${baseA}/discovery-runs`, headers: a.auth, payload: { providers: ['csv'] },
    });
    assert.equal(csvMissing.statusCode, 422, csvMissing.body);

    // Sin cola (Redis no disponible) responde 503 de forma explícita, sin fingir éxito.
    const noQueue = await app.inject({
      method: 'POST', url: `${baseA}/discovery-runs`, headers: a.auth,
      payload: { providers: ['mock'], idempotencyKey: `idem-${RUN_ID}-1` },
    });
    assert.equal(noQueue.statusCode, 503, noQueue.body);

    // Idempotencia: el registro creado se devuelve en el segundo intento (200) sin duplicarse.
    const replay = await app.inject({
      method: 'POST', url: `${baseA}/discovery-runs`, headers: a.auth,
      payload: { providers: ['mock'], idempotencyKey: `idem-${RUN_ID}-1` },
    });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal((await app.prisma.discoveryRun.count({ where: { campaignId: a.campaignId } })), 1);

    const runId = (replay.json() as { id: string }).id;

    // B no puede ver, listar, consultar resultados ni cancelar ejecuciones de A.
    const baseB = `/api/v1/organizations/${b.organizationId}`;
    assert.equal((await app.inject({ method: 'GET', url: `${baseB}/discovery-runs/${runId}`, headers: b.auth })).statusCode, 404);
    assert.equal((await app.inject({ method: 'GET', url: `${baseB}/discovery-runs/${runId}/stats`, headers: b.auth })).statusCode, 404);
    assert.equal((await app.inject({ method: 'GET', url: `${baseB}/discovery-runs/${runId}/results`, headers: b.auth })).statusCode, 404);
    assert.equal((await app.inject({ method: 'POST', url: `${baseB}/discovery-runs/${runId}/cancel`, headers: b.auth })).statusCode, 404);
    const listB = await app.inject({
      method: 'GET', url: `/api/v1/organizations/${b.organizationId}/campaigns/${b.campaignId}/discovery-runs`, headers: b.auth,
    });
    assert.equal((listB.json() as { total: number }).total, 0);

    // A sí la ve.
    assert.equal((await app.inject({ method: 'GET', url: `/api/v1/organizations/${a.organizationId}/discovery-runs/${runId}`, headers: a.auth })).statusCode, 200);

    // Cancelación de una ejecución que falló por falta de cola: ya es terminal.
    const cancel = await app.inject({
      method: 'POST', url: `/api/v1/organizations/${a.organizationId}/discovery-runs/${runId}/cancel`, headers: a.auth,
    });
    assert.equal(cancel.statusCode, 409, cancel.body);
  } finally {
    await app.close();
  }
});
