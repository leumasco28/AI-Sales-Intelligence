import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../src/app.js';
import { KMUFFIS_RUBRIC, REGIO_RUBRIC, totalWeight } from '@ai-sales/database';

/**
 * Prueba funcional de los dos negocios (El Regio y KMuffis) con datos sintéticos.
 * Sin PostgreSQL se OMITE con el motivo.
 */
const SKIP = 'PostgreSQL no disponible: se requiere la base migrada';
const RUN_ID = `two${Date.now().toString(36)}`;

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

function scenarioTest(name: string, fn: () => Promise<void>): void {
  if (!dbUp) {
    test(name, { skip: SKIP }, () => {});
    return;
  }
  test(name, fn);
}

type App = Awaited<ReturnType<typeof buildApp>>;

scenarioTest('un hotel puede encajar más en un negocio que en el otro, con evaluaciones independientes', async () => {
  const app = await buildApp({ logger: false });
  try {
    const register = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: `two-${RUN_ID}@test.local`, password: 'Contraseña123', organizationName: `[TEST] Dos negocios ${RUN_ID}` },
    });
    assert.equal(register.statusCode, 201, register.body);
    const { accessToken, memberships } = register.json() as { accessToken: string; memberships: Array<{ organizationId: string }> };
    const organizationId = memberships[0]!.organizationId;
    const auth = { authorization: `Bearer ${accessToken}` };
    const base = `/api/v1/organizations/${organizationId}`;
    const post = (url: string, payload?: unknown) =>
      app.inject({ method: 'POST', url, headers: auth, ...(payload === undefined ? {} : { payload: payload as object }) });

    // Dos negocios con sus rúbricas REALES del producto.
    const regio = (await post(`${base}/profiles`, { name: 'Café El Regio' })).json() as { id: string };
    const kmuffis = (await post(`${base}/profiles`, { name: 'KMuffis' })).json() as { id: string };

    for (const [profile, definition] of [[regio, REGIO_RUBRIC], [kmuffis, KMUFFIS_RUBRIC]] as const) {
      assert.equal(totalWeight(definition), 100);
      const rubric = await post(`${base}/rubrics`, {
        businessProfileId: profile.id,
        name: definition.name,
        criteria: definition.criteria.map((criterion) => ({
          key: criterion.key,
          name: criterion.name,
          type: criterion.type,
          weight: criterion.weight,
          required: criterion.required,
          description: criterion.description,
        })),
      });
      assert.equal(rubric.statusCode, 201, rubric.body);
    }

    // Productos de ejemplo (precios de referencia confirmados del proyecto).
    const cafe = (await post(`${base}/profiles/${regio.id}/products`, { name: 'Café Castillo 500 g', price: 45000 })).json() as { id: string };
    const torta = (await post(`${base}/profiles/${kmuffis.id}/products`, { name: 'Torta artesanal', price: 85000 })).json() as { id: string };

    // Un prospecto sintético: hotel con restaurante y salón de eventos.
    const prospect = (await post(`${base}/prospects`, { companyName: `[TEST] Hotel Salón ${RUN_ID}`, domain: `hotel-${RUN_ID}.test`, city: 'Bucaramanga' })).json() as { id: string };

    // Investigación de la que salen las evaluaciones (se reutiliza).
    const run = (await post(`${base}/prospects/${prospect.id}/research-runs`, {
      providers: ['manual'], notes: 'Hotel con restaurante que sirve café y salón para eventos empresariales.', idempotencyKey: `two-${RUN_ID}`,
    })).json() as { id: string };

    const score = (rubricKeys: Array<{ key: string; score: number | null }>, rationale: string, productId: string) => ({
      criteria: rubricKeys.map((item) => ({
        criterionKey: item.key,
        score: item.score,
        justification: item.score === null ? 'Sin información en las fuentes.' : 'Evidencia en la nota de investigación.',
        evidenceIds: [],
      })),
      rationale,
      missingInfo: [],
      recommendedProductIds: [productId],
      confidence: 0.6,
    });

    // El Regio: buen encaje (cafetería, eventos, consumo recurrente).
    const regioAssessment = await post(`${base}/prospects/${prospect.id}/assessments`, {
      businessProfileId: regio.id,
      researchRunId: run.id,
      proposal: score(
        [
          { key: 'cafe_compatible', score: 5 },
          { key: 'consumo_recurrente', score: 4 },
          { key: 'volumen_potencial', score: 3 },
          { key: 'regalos_corporativos', score: 3 },
          { key: 'eventos_hospitalidad', score: 5 },
          { key: 'ubicacion_logistica', score: 5 },
          { key: 'necesidad_evidente', score: 4 },
          { key: 'acceso_comercial', score: 3 },
        ],
        'Hotel con restaurante, eventos y consumo diario de café.',
        cafe.id,
      ),
    });
    assert.equal(regioAssessment.statusCode, 201, regioAssessment.body);
    const regioScore = (regioAssessment.json() as { score: number }).score;

    // KMuffis: encaje medio (eventos sí; menos indicios de refrigerios diarios).
    const kmuffisAssessment = await post(`${base}/prospects/${prospect.id}/assessments`, {
      businessProfileId: kmuffis.id,
      researchRunId: run.id,
      proposal: score(
        [
          { key: 'reposteria_compatible', score: 4 },
          { key: 'refrigerios', score: 3 },
          { key: 'pedidos_recurrentes', score: 2 },
          { key: 'eventos', score: 5 },
          { key: 'regalos_personalizados', score: 2 },
          { key: 'volumen', score: 3 },
          { key: 'ubicacion_logistica', score: 5 },
          { key: 'necesidad_comercial', score: 2 },
          { key: 'acceso_comercial', score: 3 },
        ],
        'Eventos sí; poca evidencia de refrigerios diarios.',
        torta.id,
      ),
    });
    assert.equal(kmuffisAssessment.statusCode, 201, kmuffisAssessment.body);
    const kmuffisScore = (kmuffisAssessment.json() as { score: number }).score;

    // La misma empresa puede encajar más en un negocio que en el otro.
    assert.notEqual(regioScore, kmuffisScore);
    assert.ok(regioScore > kmuffisScore, `El Regio ${regioScore} > KMuffis ${kmuffisScore}`);

    // Las dos evaluaciones conservan la misma investigación y rúbricas distintas.
    const list = await app.inject({ method: 'GET', url: `${base}/prospects/${prospect.id}/assessments`, headers: auth });
    const items = (list.json() as { items: Array<{ businessProfileId: string; researchRunId: string | null; rubricVersion: number; rubricId: string }> }).items;
    assert.equal(items.length, 2);
    assert.ok(items.every((item) => item.researchRunId === run.id));
    assert.equal(new Set(items.map((item) => item.rubricId)).size, 2, 'cada negocio usa su propia rúbrica');
  } finally {
    await app.close();
  }
});
