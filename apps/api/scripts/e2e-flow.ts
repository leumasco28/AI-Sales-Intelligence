/**
 * Flujo completo de extremo a extremo contra la API real (HTTP):
 * sesión → organización → campaña → Discovery (mock) → resultados → revisión con
 * corrección → historial → cancelación. Requiere API, worker, PostgreSQL y Redis.
 *
 * Uso: pnpm --filter @ai-sales/api exec tsx scripts/e2e-flow.ts
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000';
const RUN = `e2e${Date.now().toString(36)}`;

interface ApiError {
  error: { code: string; message: string };
}

let checks = 0;
let failures = 0;

function check(condition: unknown, label: string, detail?: unknown): void {
  checks += 1;
  if (condition) {
    console.log(`  ✔ ${label}`);
  } else {
    failures += 1;
    console.error(`  ✖ ${label}`, detail ?? '');
  }
}

async function call<T>(
  method: string,
  path: string,
  body?: unknown,
  token?: string,
): Promise<{ status: number; data: T & Partial<ApiError> }> {
  const response = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & Partial<ApiError>;
  return { status: response.status, data };
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  console.log('1. Salud del servicio');
  const health = await fetch(`${BASE}/health`);
  check(health.status === 200, 'GET /health responde 200');
  const readyResponse = await fetch(`${BASE}/ready`);
  check(readyResponse.status === 200, 'GET /ready responde 200 (PostgreSQL conectado)');

  console.log('2. Registro e inicio de sesión');
  const register = await call<{ accessToken: string; memberships: Array<{ organizationId: string }> }>(
    'POST', '/auth/register',
    { email: `${RUN}@e2e.local`, password: 'Contraseña123', fullName: 'E2E', organizationName: `Org ${RUN}` },
  );
  check(register.status === 201, 'registro crea usuario y organización', register.data);
  const token = register.data.accessToken;
  const organizationId = register.data.memberships[0]?.organizationId as string;

  const login = await call<{ accessToken: string }>('POST', '/auth/login', {
    email: `${RUN}@e2e.local`, password: 'Contraseña123',
  });
  check(login.status === 200 && Boolean(login.data.accessToken), 'inicio de sesión devuelve token');

  console.log('3. Perfil, producto y campaña');
  const profile = await call<{ id: string }>('POST', `/organizations/${organizationId}/profiles`, { name: 'Perfil E2E', valueProposition: 'Automatización de ventas' }, token);
  check(profile.status === 201, 'se crea el perfil de negocio');
  const product = await call<{ id: string }>('POST', `/organizations/${organizationId}/profiles/${profile.data.id}/products`, { name: 'Paquete E2E', price: 150000 }, token);
  check(product.status === 201, 'se crea el producto');

  const campaign = await call<{ id: string; status: string }>('POST', `/organizations/${organizationId}/campaigns`, {
    businessProfileId: profile.data.id,
    name: `Campaña ${RUN}`,
    targetIndustries: ['logística'],
    targetLocations: [{ country: 'Colombia', city: 'Bogotá' }],
    productIds: [product.data.id],
    searchConfig: { providers: ['mock'], maxResultsPerProvider: 10 },
    limits: { maxDiscoveryRuns: 5, maxCandidatesPerRun: 10, maxProspects: 50 },
  }, token);
  check(campaign.status === 201, 'se crea la campaña con configuración', campaign.data);
  const campaignId = campaign.data.id;
  const campaignBase = `/organizations/${organizationId}/campaigns/${campaignId}`;

  console.log('4. Discovery con Mock');
  const notReady = await call('POST', `${campaignBase}/discovery-runs`, { providers: ['mock'] }, token);
  check(notReady.status === 409, 'una campaña en borrador no ejecuta discovery (409)');
  const ready = await call('PATCH', `${campaignBase}/status`, { status: 'READY' }, token);
  check(ready.status === 200, 'campaña marcada como READY');

  const run = await call<{ id: string; status: string }>('POST', `${campaignBase}/discovery-runs`, {
    providers: ['mock'], idempotencyKey: `e2e-${RUN}-1`,
  }, token);
  check(run.status === 202 && run.data.status === 'PENDING', 'se crea y encola la ejecución', run.data);
  const runId = run.data.id;

  const replay = await call<{ id: string }>('POST', `${campaignBase}/discovery-runs`, {
    providers: ['mock'], idempotencyKey: `e2e-${RUN}-1`,
  }, token);
  check(replay.status === 200 && replay.data.id === runId, 'la misma clave de idempotencia devuelve la misma ejecución');

  console.log('5. Progreso (polling)');
  let status = 'PENDING';
  for (let attempt = 0; attempt < 40 && (status === 'PENDING' || status === 'RUNNING'); attempt += 1) {
    await sleep(500);
    const current = await call<{ status: string }>('GET', `/organizations/${organizationId}/discovery-runs/${runId}`, undefined, token);
    status = current.data.status;
  }
  check(status === 'SUCCEEDED' || status === 'PARTIAL', `la ejecución termina (estado: ${status})`);

  const stats = await call<{ foundCount: number; createdCount: number; providerStats: unknown }>(
    'GET', `/organizations/${organizationId}/discovery-runs/${runId}/stats`, undefined, token,
  );
  check(stats.data.foundCount > 0 && stats.data.createdCount > 0, 'estadísticas persistidas', stats.data);
  check(Array.isArray(stats.data.providerStats), 'estadísticas por proveedor guardadas');

  console.log('6. Resultados');
  const results = await call<{ items: Array<{ prospectId: string; reviewStatus: string; prospect: { companyName: string } }>; total: number }>(
    'GET', `/organizations/${organizationId}/discovery-runs/${runId}/results`, undefined, token,
  );
  check(results.data.total > 0, `resultados disponibles (${results.data.total})`);
  check(results.data.items.every((item) => item.reviewStatus === 'PENDING'), 'todos los candidatos empiezan pendientes');
  const candidate = results.data.items[0];
  check(Boolean(candidate), 'hay un candidato para revisar');

  console.log('7. Revisión, corrección e historial');
  const review = await call<{ reviewStatus: string; correctionId: string | null }>(
    'PATCH', `${campaignBase}/prospects/${candidate?.prospectId}/review`,
    { reviewStatus: 'ACCEPTED', note: 'Revisado en E2E', corrections: { city: 'Medellín' }, correctionReason: 'Corrección E2E' },
    token,
  );
  check(review.status === 200 && review.data.reviewStatus === 'ACCEPTED', 'el candidato se acepta');
  check(Boolean(review.data.correctionId), 'la corrección queda registrada');

  const detail = await call<{ city: string; corrections: Array<{ id: string; changes: unknown }>; sources: unknown[] }>(
    'GET', `/organizations/${organizationId}/prospects/${candidate?.prospectId}`, undefined, token,
  );
  check(detail.data.city === 'Medellín', 'la ciudad corregida se guardó');
  check(detail.data.corrections.length === 1, 'el historial de correcciones está disponible');

  const accepted = await call<{ items: Array<{ reviewStatus: string }> }>(
    'GET', `${campaignBase}/prospects?reviewStatus=ACCEPTED`, undefined, token,
  );
  check(accepted.data.items.length === 1, 'el candidato aceptado se lista aparte');

  console.log('8. Cancelación');
  const second = await call<{ id: string; status: string }>('POST', `${campaignBase}/discovery-runs`, {
    providers: ['mock'], idempotencyKey: `e2e-${RUN}-2`,
  }, token);
  const cancel = await call<{ status: string; cancelRequested: boolean }>(
    'POST', `/organizations/${organizationId}/discovery-runs/${second.data.id}/cancel`, {}, token,
  );
  check(cancel.status === 200 || cancel.status === 202, `la cancelación responde ${cancel.status}`);

  // Con cancelación cooperativa el estado puede seguir PENDING/RUNNING pero debe
  // reflejar cancelRequestedAt, y acabar en un estado terminal.
  const afterCancel = await call<{ status: string; cancelRequestedAt: string | null }>(
    'GET', `/organizations/${organizationId}/discovery-runs/${second.data.id}`, undefined, token,
  );
  check(
    ['CANCELLED', 'SUCCEEDED', 'PARTIAL', 'FAILED'].includes(afterCancel.data.status) ||
      afterCancel.data.cancelRequestedAt !== null,
    `estado coherente tras cancelar: ${afterCancel.data.status} (cancelRequestedAt: ${afterCancel.data.cancelRequestedAt})`,
  );

  let secondStatus = afterCancel.data.status;
  for (let attempt = 0; attempt < 30 && !['CANCELLED', 'SUCCEEDED', 'PARTIAL', 'FAILED'].includes(secondStatus); attempt += 1) {
    await sleep(500);
    secondStatus = (await call<{ status: string }>('GET', `/organizations/${organizationId}/discovery-runs/${second.data.id}`, undefined, token)).data.status;
  }
  check(['CANCELLED', 'SUCCEEDED', 'PARTIAL', 'FAILED'].includes(secondStatus), `la ejecución cancelada termina: ${secondStatus}`);
  const cancelFinished = await call('POST', `/organizations/${organizationId}/discovery-runs/${runId}/cancel`, {}, token);
  check(cancelFinished.status === 409, 'no se cancela una ejecución terminada (409)');

  console.log('9. Aislamiento multi-tenant');
  const other = await call<{ accessToken: string; memberships: Array<{ organizationId: string }> }>(
    'POST', '/auth/register',
    { email: `${RUN}-b@e2e.local`, password: 'Contraseña123', organizationName: `Org B ${RUN}` },
  );
  const otherToken = other.data.accessToken;
  const otherOrg = other.data.memberships[0]?.organizationId as string;
  const crossRun = await call('GET', `/organizations/${otherOrg}/discovery-runs/${runId}`, undefined, otherToken);
  check(crossRun.status === 404, 'B no puede ver una ejecución de A (404)');
  const crossCampaign = await call('GET', `/organizations/${otherOrg}/campaigns/${campaignId}`, undefined, otherToken);
  check(crossCampaign.status === 404, 'B no puede ver una campaña de A (404)');
  const crossReview = await call('PATCH', `/organizations/${otherOrg}/campaigns/${campaignId}/prospects/${candidate?.prospectId}/review`, { reviewStatus: 'DISCARDED' }, otherToken);
  check(crossReview.status === 404, 'B no puede revisar un candidato de A (404)');

  console.log(`\nResultado: ${checks - failures}/${checks} comprobaciones correctas`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error('E2E falló:', error);
  process.exitCode = 1;
});
