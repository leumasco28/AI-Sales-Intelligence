import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../src/app.js';

/**
 * Prueba E2E del flujo completo por HTTP contra PostgreSQL real.
 * Sin base de datos se OMITE con el motivo (nunca se reporta como exitosa).
 */
const SKIP = 'PostgreSQL no disponible: se requiere la base migrada';
const RUN_ID = `e2e${Date.now().toString(36)}`;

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

function e2eTest(name: string, fn: () => Promise<void>): void {
  if (!dbUp) {
    test(name, { skip: SKIP }, () => {});
    return;
  }
  test(name, fn);
}

type App = Awaited<ReturnType<typeof buildApp>>;

async function register(app: App, slug: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email: `${slug}-${RUN_ID}@e2e.local`, password: 'Contraseña123', organizationName: `[E2E] ${slug} ${RUN_ID}` },
  });
  assert.equal(response.statusCode, 201, response.body);
  const body = response.json() as { accessToken: string; memberships: Array<{ organizationId: string }> };
  return { token: body.accessToken, organizationId: body.memberships[0]!.organizationId, auth: { authorization: `Bearer ${body.accessToken}` } };
}

e2eTest('flujo completo: dos negocios sobre un mismo prospecto, con historial y aislamiento', async () => {
  const app = await buildApp({ logger: false });
  try {
    // 1-2. Autenticación y organización
    const owner = await register(app, 'flujo');
    const other = await register(app, 'ajena');
    const base = `/api/v1/organizations/${owner.organizationId}`;
    const get = (url: string, headers = owner.auth) => app.inject({ method: 'GET', url, headers });
    const post = (url: string, payload?: unknown, headers = owner.auth) =>
      app.inject({ method: 'POST', url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });

    // 3. Dos negocios (BusinessProfile) de la misma organización
    const regio = (await post(`${base}/profiles`, { name: '[E2E] El Regio', description: 'Café premium' })).json() as { id: string };
    const kmuffis = (await post(`${base}/profiles`, { name: '[E2E] KMuffis', description: 'Repostería' })).json() as { id: string };

    // 4. Productos independientes por negocio
    const cafe = (await post(`${base}/profiles/${regio.id}/products`, { name: 'Café Castillo 500 g', price: 32000 })).json() as { id: string };
    const muffin = (await post(`${base}/profiles/${kmuffis.id}/products`, { name: 'Caja de muffins', price: 45000 })).json() as { id: string };

    // 5. Campaña por negocio
    const campaign = await post(`${base}/campaigns`, {
      businessProfileId: regio.id,
      name: `[E2E] Campaña café ${RUN_ID}`,
      searchConfig: { providers: ['mock'], keywords: ['hotel'] },
      limits: { maxDiscoveryRuns: 10, maxCandidatesPerRun: 10, maxProspects: 50 },
    });
    assert.ok([201, 200].includes(campaign.statusCode), campaign.body);
    const campaignId = (campaign.json() as { id: string }).id;

    // 6. Prospecto (empresa ficticia)
    const prospect = await post(`${base}/prospects`, {
      companyName: `[E2E] Hotel Ficticio ${RUN_ID}`,
      domain: `hotel-${RUN_ID}.test`,
      city: 'Bucaramanga',
      country: 'Colombia',
    });
    assert.equal(prospect.statusCode, 201, prospect.body);
    const prospectId = (prospect.json() as { id: string }).id;

    // 10. Investigación controlada (proveedor manual, sin salir a Internet)
    const run = await post(`${base}/prospects/${prospectId}/research-runs`, {
      providers: ['manual'],
      notes: `Nota de investigación E2E: hotel con restaurante y eventos. ${RUN_ID}`,
      idempotencyKey: `e2e-${RUN_ID}`,
    });
    assert.equal(run.statusCode, 202, run.body);
    const runId = (run.json() as { id: string }).id;

    // Idempotencia: la misma clave devuelve la misma ejecución
    const replay = await post(`${base}/prospects/${prospectId}/research-runs`, {
      providers: ['manual'],
      notes: `Nota de investigación E2E: hotel con restaurante y eventos. ${RUN_ID}`,
      idempotencyKey: `e2e-${RUN_ID}`,
    });
    assert.equal(replay.statusCode, 200);
    assert.equal((replay.json() as { id: string }).id, runId);

    // Rúbricas independientes por negocio
    const criteria = [
      { key: 'perfil', name: 'Perfil del cliente', type: 'SECTOR_MATCH', weight: 2, required: true },
      { key: 'eventos', name: 'Organiza eventos', type: 'BOOLEAN', weight: 1 },
    ];
    assert.equal((await post(`${base}/rubrics`, { businessProfileId: regio.id, name: 'Rúbrica Regio', criteria })).statusCode, 201);
    assert.equal((await post(`${base}/rubrics`, { businessProfileId: kmuffis.id, name: 'Rúbrica KMuffis', criteria })).statusCode, 201);

    // 11-12. Evaluación independiente para cada negocio sobre la misma investigación
    const proposal = (productId: string, rationale: string) => ({
      criteria: [
        { criterionKey: 'perfil', score: 4, justification: 'Hotel con restaurante y eventos.', evidenceIds: [] },
        { criterionKey: 'eventos', score: 5, justification: 'Organiza eventos según la nota.', evidenceIds: [] },
      ],
      rationale,
      missingInfo: [],
      recommendedProductIds: [productId],
      confidence: 0.6,
    });
    const regioAssessment = await post(`${base}/prospects/${prospectId}/assessments`, {
      businessProfileId: regio.id, researchRunId: runId, proposal: proposal(cafe.id, 'Consumo de café en eventos y restaurante.'),
    });
    assert.equal(regioAssessment.statusCode, 201, regioAssessment.body);

    const kmuffisAssessment = await post(`${base}/prospects/${prospectId}/assessments`, {
      businessProfileId: kmuffis.id, researchRunId: runId, proposal: proposal(muffin.id, 'Eventos: posible mesa de postres.'),
    });
    assert.equal(kmuffisAssessment.statusCode, 201, kmuffisAssessment.body);

    // Producto cruzado: no se puede recomendar el producto del otro negocio
    const cross = await post(`${base}/prospects/${prospectId}/assessments`, {
      businessProfileId: kmuffis.id, proposal: proposal(cafe.id, 'Producto de otro negocio.'),
    });
    assert.equal(cross.statusCode, 422, cross.body);

    // 13-14. Consulta de resultados e historial
    const assessments = await get(`${base}/prospects/${prospectId}/assessments`);
    assert.equal(assessments.statusCode, 200);
    const items = (assessments.json() as { items: Array<{ businessProfileId: string; researchRunId: string | null }> }).items;
    assert.equal(items.length, 2);
    assert.equal(new Set(items.map((item) => item.businessProfileId)).size, 2, 'una por negocio');
    assert.ok(items.every((item) => item.researchRunId === runId), 'cada evaluación conserva su investigación');

    const runs = await get(`${base}/prospects/${prospectId}/research-runs`);
    assert.equal((runs.json() as { total: number }).total, 1, 'una investigación reutilizada por ambas evaluaciones');

    // Una nueva investigación no sobrescribe las evaluaciones anteriores
    const secondRun = await post(`${base}/prospects/${prospectId}/research-runs`, {
      providers: ['manual'], notes: `Segunda nota E2E con datos nuevos. ${RUN_ID}`, idempotencyKey: `e2e2-${RUN_ID}`,
    });
    assert.equal(secondRun.statusCode, 202);
    const after = await get(`${base}/prospects/${prospectId}/assessments`);
    const afterItems = (after.json() as { items: Array<{ researchRunId: string | null }> }).items;
    assert.equal(afterItems.filter((item) => item.researchRunId === runId).length, 2, 'las anteriores se conservan');

    // 15. Aislamiento entre negocios y organizaciones
    const otherBase = `/api/v1/organizations/${other.organizationId}`;
    assert.equal((await get(`${otherBase}/prospects/${prospectId}/assessments`, other.auth)).statusCode, 404);
    assert.equal((await get(`${otherBase}/research-runs/${runId}`, other.auth)).statusCode, 404);
    assert.equal((await get(`${base}/prospects/${prospectId}/assessments`, other.auth)).statusCode, 404, 'un usuario ajeno recibe 404, nunca 403');

    // Permisos: la revisión de evaluación exige MANAGER (el dueño lo es) y es humana
    const assessmentId = (regioAssessment.json() as { id: string }).id;
    const approved = await app.inject({
      method: 'PATCH', url: `${base}/assessments/${assessmentId}/review`, headers: owner.auth, payload: { decision: 'APPROVED' },
    });
    assert.equal(approved.statusCode, 200, approved.body);
  } finally {
    await app.close();
  }
});
