import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../src/app.js';
import { executeResearch } from '@ai-sales/workflows';
import { REGIO_RUBRIC, KMUFFIS_RUBRIC, totalWeight } from '@ai-sales/database';

/** Contrato mínimo del proveedor de IA (definido localmente: la API no depende de ai-core). */
interface AiProvider {
  readonly id: string;
  readonly model: string;
  complete(request: { messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>; responseFormat?: 'text' | 'json' }): Promise<{
    text: string;
    provider: string;
    model: string;
    usage: { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null; usageAvailable: boolean };
  }>;
}

/**
 * Doble de IA local (equivalente al escenario 'normal' de MockProvider) que cumple
 * el contrato `AiProvider` sin añadir dependencias a la API solo para la prueba.
 */
const fakeAi: AiProvider = {
  id: 'mock-local',
  model: 'mock-local',
  complete: async () => ({
    text: JSON.stringify({
      summary: 'Hotel con restaurante y salón de eventos en Bucaramanga.',
      fitAssessment: { level: 'MEDIUM', rationale: 'Hay señales de consumo de café y eventos.' },
      findings: [
        { category: 'ACTIVITY', claim: 'Tiene restaurante que sirve café', kind: 'SOURCE_REPORTED', confidence: 0.8, sourceIndex: 0, evidenceQuote: 'restaurante que sirve café', rationale: null },
        { category: 'NEEDS', claim: 'Podría requerir suministro recurrente', kind: 'HYPOTHESIS', confidence: 0.4, sourceIndex: null, evidenceQuote: null, rationale: 'Por el tamaño del hotel y sus eventos.' },
        { category: 'SIZE', claim: 'No se encontró el número de empleados', kind: 'MISSING', confidence: 0.1, sourceIndex: null, evidenceQuote: null, rationale: null },
      ],
      missing: ['Número de empleados'],
    }),
    provider: 'mock-local',
    model: 'mock-local',
    usage: { inputTokens: null, outputTokens: null, totalTokens: null, usageAvailable: false },
  }),
};

/** Proveedor de fuentes local equivalente a ManualNotesProvider. */
const manualProvider = {
  id: 'manual',
  requiresApiKey: false,
  enabledByDefault: true,
  isConfigured: () => true,
  collect: async (context: { inputs: { notes?: string } }): Promise<Array<{ kind: 'MANUAL_NOTE'; url: null; title: string; content: string; retrievedAt: string; providerId: string; metadata: Record<string, unknown> }>> => [
    {
      kind: 'MANUAL_NOTE',
      url: null,
      title: 'Nota manual',
      content: context.inputs.notes ?? '',
      retrievedAt: new Date().toISOString(),
      providerId: 'manual',
      metadata: {},
    },
  ],
};

/**
 * Prueba integral de usuario del Sprint 06 (datos 100 % sintéticos).
 * Recorre el flujo completo de los dos negocios y sus casos límite.
 * Sin PostgreSQL se OMITE con el motivo.
 */
const SKIP = 'PostgreSQL no disponible: se requiere la base migrada';
const RUN_ID = `s6${Date.now().toString(36)}`;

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

function userTest(name: string, fn: () => Promise<void>): void {
  if (!dbUp) {
    test(name, { skip: SKIP }, () => {});
    return;
  }
  test(name, fn);
}

type App = Awaited<ReturnType<typeof buildApp>>;

userTest('flujo integral: campañas, discovery, investigación, revisión, informes y evaluaciones por negocio', async () => {
  const app = await buildApp({ logger: false });
  try {
    // 1. Sesión y organización.
    const register = await app.inject({
      method: 'POST', url: '/api/v1/auth/register',
      payload: { email: `s6-${RUN_ID}@test.local`, password: 'Contraseña123', organizationName: `[TEST] Integral ${RUN_ID}` },
    });
    assert.equal(register.statusCode, 201, register.body);
    const { accessToken, memberships } = register.json() as { accessToken: string; memberships: Array<{ organizationId: string }> };
    const organizationId = memberships[0]!.organizationId;
    const auth = { authorization: `Bearer ${accessToken}` };
    const base = `/api/v1/organizations/${organizationId}`;
    const post = (url: string, payload?: unknown) =>
      app.inject({ method: 'POST', url, headers: auth, ...(payload === undefined ? {} : { payload: payload as object }) });
    const get = (url: string) => app.inject({ method: 'GET', url, headers: auth });

    // 2-3. Negocios y productos (El Regio y KMuffis).
    const regio = (await post(`${base}/profiles`, { name: 'Café El Regio' })).json() as { id: string };
    const kmuffis = (await post(`${base}/profiles`, { name: 'KMuffis' })).json() as { id: string };
    const cafe = (await post(`${base}/profiles/${regio.id}/products`, { name: 'Café Castillo 250 g', price: 25000 })).json() as { id: string };
    await post(`${base}/profiles/${regio.id}/products`, { name: 'Café Castillo 500 g', price: 45000 });
    const torta = (await post(`${base}/profiles/${kmuffis.id}/products`, { name: 'Torta artesanal', price: 85000 })).json() as { id: string };

    // 4-5. Una campaña por negocio y prospectos.
    const campaigns = [];
    for (const [profile, name] of [[regio, 'Café'], [kmuffis, 'Repostería']] as const) {
      const response = await post(`${base}/campaigns`, {
        businessProfileId: profile.id,
        name: `[TEST] Campaña ${name} ${RUN_ID}`,
        searchConfig: { providers: ['mock'], keywords: ['hotel'] },
        limits: { maxDiscoveryRuns: 5, maxCandidatesPerRun: 10, maxProspects: 40 },
      });
      assert.ok([200, 201].includes(response.statusCode), response.body);
      campaigns.push((response.json() as { id: string }).id);
    }

    const prospectIds: string[] = [];
    for (const [index, company] of ['[TEST] Hotel Cumbre', '[TEST] Oficina Delta'].entries()) {
      const response = await post(`${base}/prospects`, { companyName: `${company} ${RUN_ID}`, domain: `empresa-${index}-${RUN_ID}.test`, city: 'Bucaramanga' });
      assert.equal(response.statusCode, 201, response.body);
      prospectIds.push((response.json() as { id: string }).id);
    }

    // 6-7. Discovery simulado y asociación de prospectos a la campaña de El Regio.
    const campaignProspects = await get(`${base}/campaigns/${campaigns[0]}/prospects`);
    assert.ok([200, 404].includes(campaignProspects.statusCode));
    for (const prospectId of prospectIds) {
      await app.prisma.campaignProspect.upsert({
        where: { campaignId_prospectId: { campaignId: campaigns[0]!, prospectId } },
        create: { campaignId: campaigns[0]!, prospectId },
        update: {},
      });
    }

    // 8-9. Investigación con el proveedor manual (sin red) y revisión.
    const run = (await post(`${base}/prospects/${prospectIds[0]}/research-runs`, {
      providers: ['manual'],
      notes: 'Hotel de 40 habitaciones con restaurante que sirve café y salón para eventos. Bucket café en la recepción. Oficinas en Bucaramanga.',
      idempotencyKey: `s6-${RUN_ID}`,
    })).json() as { id: string; status: string };
    assert.equal(run.status, 'PENDING');

    const executed = await executeResearch({
      db: app.prisma,
      aiProvider: fakeAi,
      organizationId,
      researchRunId: run.id,
      prospectId: prospectIds[0]!,
      businessProfile: { name: 'Café El Regio', description: 'Café premium', valueProposition: 'Suministro' },
      prospect: { companyName: 'Hotel Cumbre', domain: null, city: 'Bucaramanga', country: 'Colombia', industry: 'hotelería' },
      sourcesProviders: [manualProvider],
      inputs: { notes: 'Hotel con restaurante y salón de eventos para empresas.' },
      config: { maxSources: 5, providers: ['manual'], aiEnabled: true },
    });
    assert.equal(executed.status, 'SUCCEEDED', JSON.stringify(executed.providerStats));

    const detail = (await get(`${base}/research-runs/${run.id}`)).json() as { status: string };
    assert.equal(detail.status, 'SUCCEEDED');

    // 10-11. Hallazgos, evidencias y aceptación con evidencia.
    const findings = (await get(`${base}/research-runs/${run.id}/findings`)).json() as {
      items: Array<{ id: string; kind: string; sourceId: string | null; evidenceQuote: string | null; reviewStatus: string }>;
    };
    assert.ok(findings.items.length > 0);
    assert.ok(findings.items.every((item) => item.kind !== 'VERIFIED_FACT'));
    const withEvidence = findings.items.find((item) => item.sourceId && item.evidenceQuote)!;
    const accepted = await app.inject({ method: 'PATCH', url: `${base}/research-findings/${withEvidence.id}/review`, headers: auth, payload: { decision: 'ACCEPTED', note: 'Revisado' } });
    assert.equal(accepted.statusCode, 200, accepted.body);
    const acceptedBody = accepted.json() as { reviewStatus: string; verificationStatus: string };
    assert.equal(acceptedBody.reviewStatus, 'ACCEPTED');
    assert.notEqual(acceptedBody.verificationStatus, 'HUMAN_VERIFIED', 'aceptar no verifica');

    // 12. Informe.
    assert.equal((await get(`${base}/research-runs/${run.id}/report`)).statusCode, 200);

    // 13-14. Evaluaciones independientes con las rúbricas reales.
    for (const [profile, definition, product] of [[regio, REGIO_RUBRIC, cafe], [kmuffis, KMUFFIS_RUBRIC, torta]] as const) {
      assert.equal(totalWeight(definition), 100);
      const rubric = await post(`${base}/rubrics`, {
        businessProfileId: profile.id,
        // La prueba crea sus propias versiones: el nombre lleva el id de la ejecución
        // para no chocar con una rúbrica ya existente del negocio.
        name: `${definition.name} ${RUN_ID}`,
        criteria: definition.criteria.map((criterion) => ({ key: criterion.key, name: criterion.name, type: criterion.type, weight: criterion.weight, required: criterion.required })),
      });
      assert.equal(rubric.statusCode, 201, rubric.body);
    }

    const assess = (proposalProduct: string, neutralScores: boolean) =>
      post(`${base}/prospects/${prospectIds[0]}/assessments`, {
        businessProfileId: proposalProduct === cafe.id ? regio.id : kmuffis.id,
        researchRunId: run.id,
        proposal: {
          criteria: (proposalProduct === cafe.id ? REGIO_RUBRIC : KMUFFIS_RUBRIC).criteria.map((criterion) => ({
            criterionKey: criterion.key,
            score: neutralScores ? null : 4,
            justification: neutralScores ? 'Sin información suficiente.' : 'Evidencia en la nota.',
            evidenceIds: [],
          })),
          rationale: 'Evaluación sintética del flujo integral.',
          missingInfo: [], recommendedProductIds: [proposalProduct], confidence: 0.5,
        },
      });

    const regioAssessment = (await assess(cafe.id, false)).json() as { id: string; score: number };
    const kmuffisAssessment = (await assess(torta.id, false)).json() as { id: string; score: number };
    assert.ok(regioAssessment.score > 0 && kmuffisAssessment.score > 0);

    // 15. Historial: una evaluación sobre OTRA investigación no sobrescribe la primera.
    //     (La unicidad impide dos evaluaciones del mismo negocio sobre la misma ejecución.)
    const secondRun = (await post(`${base}/prospects/${prospectIds[0]}/research-runs`, {
      providers: ['manual'], notes: 'Segunda nota del hotel con datos adicionales.', idempotencyKey: `s6-2-${RUN_ID}`,
    })).json() as { id: string };
    await executeResearch({
      db: app.prisma, aiProvider: fakeAi, organizationId, researchRunId: secondRun.id, prospectId: prospectIds[0]!,
      businessProfile: { name: 'Café El Regio', description: null, valueProposition: null },
      prospect: { companyName: 'Hotel Cumbre', domain: null, city: 'Bucaramanga', country: 'Colombia', industry: 'hotelería' },
      sourcesProviders: [manualProvider], inputs: { notes: 'Hotel con salón de eventos.' },
      config: { maxSources: 5, providers: ['manual'], aiEnabled: true },
    });
    const neutral = await post(`${base}/prospects/${prospectIds[0]}/assessments`, {
      businessProfileId: regio.id,
      researchRunId: secondRun.id,
      proposal: {
        criteria: REGIO_RUBRIC.criteria.map((criterion) => ({ criterionKey: criterion.key, score: null, justification: 'Sin información suficiente.', evidenceIds: [] })),
        rationale: 'Segunda evaluación sobre una investigación nueva.', missingInfo: [], recommendedProductIds: [], confidence: null,
      },
    });
    assert.equal(neutral.statusCode, 201, neutral.body);
    assert.equal((neutral.json() as { score: number | null }).score, null, 'sin datos no se inventa una puntuación');

    const list = (await get(`${base}/prospects/${prospectIds[0]}/assessments`)).json() as { items: Array<{ id: string; rubricVersion: number }> };
    assert.equal(list.items.length, 3);
    assert.ok(list.items.some((item) => item.id === regioAssessment.id), 'la evaluación anterior se conserva');

    // 16. Aislamiento entre negocios y organizaciones.
    const other = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: `s6-other-${RUN_ID}@test.local`, password: 'Contraseña123', organizationName: `[TEST] Otra ${RUN_ID}` } });
    const otherToken = (other.json() as { accessToken: string }).accessToken;
    assert.equal((await app.inject({ method: 'GET', url: `${base}/prospects/${prospectIds[0]}/assessments`, headers: { authorization: `Bearer ${otherToken}` } })).statusCode, 404);

    // Errores y casos límite.
    assert.equal((await post(`${base}/prospects/${prospectIds[0]}/research-runs`, { providers: ['manual'] })).statusCode, 422, 'notas obligatorias');
    assert.equal((await post(`${base}/prospects/${'00000000-0000-4000-8000-000000000000'}/research-runs`, { providers: ['manual'], notes: 'x' })).statusCode, 404);
    const crossProduct = await post(`${base}/prospects/${prospectIds[0]}/assessments`, {
      businessProfileId: kmuffis.id,
      proposal: { criteria: [], rationale: 'Producto de otro negocio.', missingInfo: [], recommendedProductIds: [cafe.id], confidence: 0.5 },
    });
    assert.equal(crossProduct.statusCode, 422, 'no se recomienda un producto de otro negocio');

    // Sin comunicaciones automáticas: ninguna actividad de envío.
    const activities = await app.prisma.activity.findMany({ where: { organizationId }, select: { activityType: true } });
    assert.ok(!activities.some((activity) => ['MESSAGE_SENT', 'EMAIL_SENT', 'WHATSAPP_SENT'].includes(activity.activityType)));
  } finally {
    await app.close();
  }
});
