import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../src/app.js';

/**
 * Aislamiento multi-tenant de la revisión de candidatos, correcciones y fuentes.
 * Requiere PostgreSQL; si no está disponible las pruebas se OMITEN.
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
const RUN_ID = `rev${Date.now().toString(36)}`;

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
  const campaignId = (campaign.json() as { id: string }).id;

  const prospect = await app.inject({
    method: 'POST',
    url: `/api/v1/organizations/${organizationId}/prospects`,
    headers: auth,
    payload: { companyName: `Empresa ${slug}`, domain: `${slug}-${RUN_ID}.com`, city: 'Bogotá' },
  });
  assert.equal(prospect.statusCode, 201, prospect.body);
  const prospectId = (prospect.json() as { id: string }).id;

  await app.prisma.campaignProspect.create({ data: { campaignId, prospectId } });

  const source = await app.prisma.source.create({
    data: {
      organizationId,
      prospectId,
      url: `https://${slug}-${RUN_ID}.com/contacto`,
      providerId: 'csv',
      sourceKey: `csv:https://${slug}-${RUN_ID}.com/contacto`,
    },
  });

  return { organizationId, auth, campaignId, prospectId, sourceId: source.id };
}

integrationTest('B no puede revisar, corregir ni ver fuentes de A', async () => {
  const app = await buildApp({ logger: false });
  try {
    const a = await setup(app, 'owner');
    const b = await setup(app, 'intruso');

    // Revisión y corrección cruzadas: se comporta como inexistente.
    const reviewB = await app.inject({
      method: 'PATCH',
      url: `/api/v1/organizations/${b.organizationId}/campaigns/${b.campaignId}/prospects/${a.prospectId}/review`,
      headers: b.auth,
      payload: { reviewStatus: 'ACCEPTED' },
    });
    assert.equal(reviewB.statusCode, 404, reviewB.body);

    // Ni siquiera usando la campaña de A con la sesión de B.
    const reviewMixed = await app.inject({
      method: 'PATCH',
      url: `/api/v1/organizations/${a.organizationId}/campaigns/${a.campaignId}/prospects/${a.prospectId}/review`,
      headers: b.auth,
      payload: { reviewStatus: 'ACCEPTED' },
    });
    assert.equal(reviewMixed.statusCode, 404, reviewMixed.body);

    // Lectura de prospecto/fuente ajena.
    assert.equal(
      (await app.inject({ method: 'GET', url: `/api/v1/organizations/${b.organizationId}/prospects/${a.prospectId}`, headers: b.auth })).statusCode,
      404,
    );
    assert.equal(await app.prisma.source.count({ where: { id: a.sourceId, organizationId: b.organizationId } }), 0);

    // La revisión de A sí funciona y la corrección queda trazada.
    const reviewA = await app.inject({
      method: 'PATCH',
      url: `/api/v1/organizations/${a.organizationId}/campaigns/${a.campaignId}/prospects/${a.prospectId}/review`,
      headers: a.auth,
      payload: {
        reviewStatus: 'ACCEPTED',
        note: 'Revisado',
        corrections: { city: 'Medellín' },
        correctionReason: 'Ciudad corregida según fuente',
      },
    });
    assert.equal(reviewA.statusCode, 200, reviewA.body);
    const { correctionId } = reviewA.json() as { correctionId: string | null };
    assert.ok(correctionId);

    const correction = await app.prisma.prospectCorrection.findUniqueOrThrow({ where: { id: correctionId } });
    assert.equal(correction.organizationId, a.organizationId);
    assert.equal(correction.reason, 'Ciudad corregida según fuente');
    assert.deepEqual(correction.changes, [{ field: 'city', previousValue: 'Bogotá', newValue: 'Medellín' }]);

    // El detalle del prospecto expone el historial y conserva la fuente original.
    const detail = await app.inject({
      method: 'GET',
      url: `/api/v1/organizations/${a.organizationId}/prospects/${a.prospectId}`,
      headers: a.auth,
    });
    const detailBody = detail.json() as {
      city: string;
      corrections: Array<{ id: string; user: { email: string } | null }>;
      sources: Array<{ id: string }>;
    };
    assert.equal(detailBody.city, 'Medellín');
    assert.equal(detailBody.corrections[0]?.id, correctionId);
    assert.equal(detailBody.corrections[0]?.user?.email.includes('owner'), true);
    assert.equal(detailBody.sources.length, 1, 'las fuentes originales se conservan');

    // Una corrección que generaría duplicado se rechaza sin aplicar cambios.
    const second = await app.inject({
      method: 'POST',
      url: `/api/v1/organizations/${a.organizationId}/prospects`,
      headers: a.auth,
      payload: { companyName: 'Otra Empresa', domain: `otra-${RUN_ID}.com` },
    });
    const otherId = (second.json() as { id: string }).id;
    const duplicate = await app.inject({
      method: 'PATCH',
      url: `/api/v1/organizations/${a.organizationId}/campaigns/${a.campaignId}/prospects/${a.prospectId}/review`,
      headers: a.auth,
      payload: { reviewStatus: 'ACCEPTED', corrections: { domain: `otra-${RUN_ID}.com` } },
    });
    assert.equal(duplicate.statusCode, 409, duplicate.body);
    assert.equal((duplicate.json() as { error: { code: string } }).error.code, 'DUPLICATE_PROSPECT');
    const untouched = await app.prisma.prospect.findUniqueOrThrow({ where: { id: a.prospectId } });
    assert.equal(untouched.domain, `owner-${RUN_ID}.com`);
    assert.ok(otherId);
  } finally {
    await app.close();
  }
});

integrationTest('una corrección de dominio actualiza la deduplicación del prospecto', async () => {
  const app = await buildApp({ logger: false });
  try {
    const a = await setup(app, 'dedupe');
    const before = await app.prisma.prospect.findUniqueOrThrow({ where: { id: a.prospectId } });
    assert.equal(before.dedupeKey, `domain:dedupe-${RUN_ID}.com`);

    const review = await app.inject({
      method: 'PATCH',
      url: `/api/v1/organizations/${a.organizationId}/campaigns/${a.campaignId}/prospects/${a.prospectId}/review`,
      headers: a.auth,
      payload: { reviewStatus: 'ACCEPTED', corrections: { domain: `nuevo-${RUN_ID}.com` } },
    });
    assert.equal(review.statusCode, 200, review.body);

    const after = await app.prisma.prospect.findUniqueOrThrow({ where: { id: a.prospectId } });
    assert.equal(after.domain, `nuevo-${RUN_ID}.com`);
    assert.equal(after.dedupeKey, `domain:nuevo-${RUN_ID}.com`);
  } finally {
    await app.close();
  }
});
