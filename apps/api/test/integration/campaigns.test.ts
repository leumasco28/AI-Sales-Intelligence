import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../src/app.js';

/**
 * Integración de la Campaign API contra PostgreSQL real.
 * Sin base de datos las pruebas se OMITEN explícitamente (nunca se reportan como exitosas).
 */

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
const SKIP = 'PostgreSQL no disponible: se requiere `docker compose up -d` y la migración aplicada';

function integrationTest(name: string, fn: () => Promise<void>): void {
  if (!dbUp) {
    test(name, { skip: SKIP }, () => {});
    return;
  }
  test(name, fn);
}

const RUN_ID = `camp${Date.now().toString(36)}`;

async function session(app: Awaited<ReturnType<typeof buildApp>>, slug: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: {
      email: `${slug}-${RUN_ID}@test.local`,
      password: 'Contraseña123',
      organizationName: `Org ${slug} ${RUN_ID}`,
    },
  });
  assert.equal(response.statusCode, 201, response.body);
  const body = response.json() as { accessToken: string; memberships: Array<{ organizationId: string }> };
  const organizationId = body.memberships[0]?.organizationId as string;

  const profile = await app.inject({
    method: 'POST',
    url: `/api/v1/organizations/${organizationId}/profiles`,
    headers: { authorization: `Bearer ${body.accessToken}` },
    payload: { name: `Perfil ${slug}` },
  });
  assert.equal(profile.statusCode, 201, profile.body);

  const product = await app.inject({
    method: 'POST',
    url: `/api/v1/organizations/${organizationId}/profiles/${(profile.json() as { id: string }).id}/products`,
    headers: { authorization: `Bearer ${body.accessToken}` },
    payload: { name: `Producto ${slug}` },
  });
  assert.equal(product.statusCode, 201, product.body);

  return {
    organizationId,
    token: body.accessToken,
    profileId: (profile.json() as { id: string }).id,
    productId: (product.json() as { id: string }).id,
    auth: { authorization: `Bearer ${body.accessToken}` },
  };
}

integrationTest('CRUD y reglas de negocio de campañas', async () => {
  const app = await buildApp({ logger: false });
  try {
    const s = await session(app, 'crud');
    const base = `/api/v1/organizations/${s.organizationId}/campaigns`;

    // Crear con configuración completa
    const create = await app.inject({
      method: 'POST',
      url: base,
      headers: s.auth,
      payload: {
        businessProfileId: s.profileId,
        name: 'Campaña principal',
        targetIndustries: ['logística', 'retail'],
        targetLocations: [{ country: 'Colombia', city: 'Bogotá' }],
        productIds: [s.productId],
        searchConfig: { providers: ['mock'], maxResultsPerProvider: 10 },
        limits: { maxDiscoveryRuns: 5 },
      },
    });
    assert.equal(create.statusCode, 201, create.body);
    const campaign = create.json() as { id: string; status: string; products: unknown[] };
    assert.equal(campaign.status, 'DRAFT');
    assert.equal(campaign.products.length, 1);

    // Idempotencia de productos (mismo id repetido no duplica)
    const updateProducts = await app.inject({
      method: 'PATCH',
      url: `${base}/${campaign.id}`,
      headers: s.auth,
      payload: { productIds: [s.productId, s.productId] },
    });
    assert.equal(updateProducts.statusCode, 200, updateProducts.body);
    assert.equal((updateProducts.json() as { products: unknown[] }).products.length, 1);

    // Invalidación de searchConfig (proveedor inexistente) y limits (fuera de rango)
    assert.equal(
      (await app.inject({ method: 'PATCH', url: `${base}/${campaign.id}`, headers: s.auth, payload: { searchConfig: { providers: ['pagado'] } } })).statusCode,
      422,
    );
    assert.equal(
      (await app.inject({ method: 'PATCH', url: `${base}/${campaign.id}`, headers: s.auth, payload: { limits: { maxProspects: 0 } } })).statusCode,
      422,
    );

    // Transiciones válidas e inválidas
    const invalid = await app.inject({ method: 'PATCH', url: `${base}/${campaign.id}/status`, headers: s.auth, payload: { status: 'RUNNING' } });
    assert.equal(invalid.statusCode, 409, invalid.body);

    for (const status of ['READY', 'RUNNING', 'PAUSED', 'RUNNING', 'COMPLETED']) {
      const response = await app.inject({ method: 'PATCH', url: `${base}/${campaign.id}/status`, headers: s.auth, payload: { status } });
      assert.equal(response.statusCode, 200, `${status}: ${response.body}`);
    }
    const afterCompleted = await app.inject({ method: 'PATCH', url: `${base}/${campaign.id}/status`, headers: s.auth, payload: { status: 'RUNNING' } });
    assert.equal(afterCompleted.statusCode, 409);

    // Lista con filtros y paginación
    const list = await app.inject({ method: 'GET', url: `${base}?status=COMPLETED&page=1&pageSize=10`, headers: s.auth });
    assert.equal(list.statusCode, 200);
    const page = list.json() as { items: unknown[]; total: number };
    assert.equal(page.total, 1);

    // Archivar una campaña con historial no la borra
    const archive = await app.inject({ method: 'DELETE', url: `${base}/${campaign.id}`, headers: s.auth });
    assert.equal(archive.statusCode, 200, archive.body);
    assert.equal((archive.json() as { deleted: boolean }).deleted, false);
    const stillThere = await app.inject({ method: 'GET', url: `${base}/${campaign.id}`, headers: s.auth });
    assert.equal(stillThere.statusCode, 200);
  } finally {
    await app.close();
  }
});

integrationTest('aislamiento multi-tenant de campañas y asociaciones', async () => {
  const app = await buildApp({ logger: false });
  try {
    const a = await session(app, 'tenant-a');
    const b = await session(app, 'tenant-b');
    const baseA = `/api/v1/organizations/${a.organizationId}/campaigns`;
    const baseB = `/api/v1/organizations/${b.organizationId}/campaigns`;

    const created = await app.inject({
      method: 'POST',
      url: baseA,
      headers: a.auth,
      payload: { businessProfileId: a.profileId, name: 'Solo de A' },
    });
    assert.equal(created.statusCode, 201);
    const campaignId = (created.json() as { id: string }).id;

    // B no puede ver, editar, cambiar estado, borrar ni listar campañas de A
    assert.equal((await app.inject({ method: 'GET', url: `${baseB}/${campaignId}`, headers: b.auth })).statusCode, 404);
    assert.equal((await app.inject({ method: 'PATCH', url: `${baseB}/${campaignId}`, headers: b.auth, payload: { name: 'Hack' } })).statusCode, 404);
    assert.equal((await app.inject({ method: 'PATCH', url: `${baseB}/${campaignId}/status`, headers: b.auth, payload: { status: 'READY' } })).statusCode, 404);
    assert.equal((await app.inject({ method: 'DELETE', url: `${baseB}/${campaignId}`, headers: b.auth })).statusCode, 404);
    assert.equal(((await app.inject({ method: 'GET', url: baseB, headers: b.auth })).json() as { total: number }).total, 0);

    // B no puede asociar su perfil o su producto a la campaña de A
    const foreignProfile = await app.inject({
      method: 'POST', url: baseA, headers: a.auth,
      payload: { businessProfileId: b.profileId, name: 'Perfil ajeno' },
    });
    assert.equal(foreignProfile.statusCode, 404);
    const foreignProduct = await app.inject({
      method: 'PATCH', url: `${baseA}/${campaignId}`, headers: a.auth,
      payload: { productIds: [b.productId] },
    });
    assert.equal(foreignProduct.statusCode, 404);

    // organizationId del cuerpo nunca reemplaza al de la ruta
    const bodyOrg = await app.inject({
      method: 'POST', url: baseA, headers: a.auth,
      payload: { organizationId: b.organizationId, businessProfileId: a.profileId, name: 'Cuerpo con org ajena' },
    });
    assert.equal(bodyOrg.statusCode, 201);
    const createdWithBodyOrg = await app.prisma.campaign.findUnique({ where: { id: (bodyOrg.json() as { id: string }).id } });
    assert.equal(createdWithBodyOrg?.organizationId, a.organizationId);
  } finally {
    await app.close();
  }
});
