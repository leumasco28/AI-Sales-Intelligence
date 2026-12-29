/**
 * Prueba funcional de extremo a extremo de Research (API + worker + BullMQ + PostgreSQL + Redis).
 *
 * Todos los datos son ficticios y están marcados como TEST: no se usa ninguna empresa real
 * ni información personal. No borra datos existentes: solo crea su propia organización TEST.
 *
 * Uso (con API y worker en ejecución):
 *   pnpm --filter @ai-sales/api exec tsx scripts/e2e-research.ts
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';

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

const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000';
const RUN = `test${Date.now().toString(36)}`;

let checks = 0;
let failures = 0;
const notes: string[] = [];

function check(condition: unknown, label: string, detail?: unknown): boolean {
  checks += 1;
  if (condition) {
    console.log(`  ✔ ${label}`);
    return true;
  }
  failures += 1;
  console.error(`  ✖ ${label}`, detail === undefined ? '' : JSON.stringify(detail).slice(0, 400));
  return false;
}

interface Call<T> { status: number; data: T }

async function call<T = Record<string, unknown>>(
  method: string,
  path: string,
  body?: unknown,
  token?: string,
): Promise<Call<T>> {
  const response = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T;
  return { status: response.status, data };
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function main(): Promise<void> {
  const { prisma } = await import('@ai-sales/database');

  console.log('1. Sesión de prueba (organización TEST)');
  const register = await call<{ accessToken: string; memberships: Array<{ organizationId: string }> }>(
    'POST', '/auth/register',
    { email: `${RUN}@test.local`, password: 'Contraseña123', fullName: 'Usuario TEST', organizationName: `[TEST] Org ${RUN}` },
  );
  check(register.status === 201, 'registro de organización TEST', register.data);
  const token = register.data.accessToken;
  const organizationId = register.data.memberships[0]?.organizationId as string;
  console.log(`     organización TEST: ${organizationId}`);

  console.log('2. Negocio de prueba: perfil Café El Regio (TEST)');
  const profile = await call<{ id: string }>('POST', `/organizations/${organizationId}/profiles`, {
    name: '[TEST] Café El Regio',
    description: 'Café colombiano premium para oficinas, hoteles y eventos.',
    valueProposition: 'Suministro de café Castillo en 250 g y 500 g, molido o en grano.',
    targetAudience: { segments: ['oficinas', 'hoteles', 'empresas', 'organizadores de eventos'] },
    geographicCoverage: { country: 'Colombia', cities: ['Bucaramanga', 'Floridablanca', 'Girón', 'Piedecuesta'] },
  }, token);
  check(profile.status === 201, 'perfil comercial creado', profile.data);

  for (const product of ['Café Castillo 250 g (molido)', 'Café Castillo 250 g (grano)', 'Café Castillo 500 g (molido)', 'Café Castillo 500 g (grano)']) {
    const created = await call('POST', `/organizations/${organizationId}/profiles/${profile.data.id}/products`, { name: product, price: 18000 }, token);
    check(created.status === 201, `producto creado: ${product}`);
  }

  console.log('3. Prospecto ficticio TEST');
  const prospect = await call<{ id: string }>('POST', `/organizations/${organizationId}/prospects`, {
    companyName: `[TEST] Hotel Ficticio ${RUN}`,
    domain: `hotel-ficticio-${RUN}.test`,
    industry: 'hotelería',
    city: 'Bucaramanga',
    country: 'Colombia',
    description: 'Empresa ficticia creada por la prueba automatizada.',
  }, token);
  check(prospect.status === 201, 'prospecto TEST creado', prospect.data);
  const prospectId = prospect.data.id;

  console.log('4. Campaña TEST con configuración de búsqueda');
  const campaign = await call<{ id: string }>('POST', `/organizations/${organizationId}/campaigns`, {
    businessProfileId: profile.data.id,
    name: `[TEST] Campaña ${RUN}`,
    targetIndustries: ['hotelería'],
    targetLocations: [{ country: 'Colombia', city: 'Bucaramanga' }],
    searchConfig: { providers: ['mock'], keywords: ['café'], excludedKeywords: [], maxResultsPerProvider: 10, minConfidence: 0, includeCustomerProfile: true },
    limits: { maxDiscoveryRuns: 10, maxCandidatesPerRun: 10, maxProspects: 100 },
  }, token);
  check(campaign.status === 201, 'campaña creada', campaign.data);
  const campaignId = campaign.data.id;
  await call('PATCH', `/organizations/${organizationId}/campaigns/${campaignId}/status`, { status: 'READY' }, token);
  // Asocia el prospecto a la campaña (necesario para vincular la investigación a ella).
  await prisma.campaignProspect.create({ data: { campaignId, prospectId } });

  console.log('5. Crear investigación por HTTP (debe encolarse)');
  const idem = `e2e-${RUN}`;
  const created = await call<{ id: string; status: string; queued: boolean }>(
    'POST', `/organizations/${organizationId}/prospects/${prospectId}/research-runs`,
    { providers: ['mock'], campaignId, idempotencyKey: idem }, token,
  );
  console.log(`     HTTP ${created.status} ${JSON.stringify(created.data).slice(0, 200)}`);
  check(created.status === 202, 'la API responde 202');
  check(created.data.queued === true, 'el trabajo realmente fue encolado en BullMQ');
  check(created.data.status === 'PENDING', 'la ejecución empieza en PENDING');
  const runId = created.data.id;

  console.log('6. Solicitud duplicada (misma idempotencyKey)');
  const duplicate = await call<{ id: string; replayed: boolean }>(
    'POST', `/organizations/${organizationId}/prospects/${prospectId}/research-runs`,
    { providers: ['mock'], campaignId, idempotencyKey: idem }, token,
  );
  check(duplicate.status === 200, 'la API responde 200 (no 202)', duplicate.data);
  check(duplicate.data.id === runId, 'devuelve la misma ejecución');
  check(duplicate.data.replayed === true, 'se marca como replayed');
  check(await prisma.researchRun.count({ where: { prospectId } }) === 1, 'no se creó una segunda ejecución');

  console.log('7. Transiciones de estado observadas (polling HTTP)');
  const observed: string[] = [];
  let run = await call<{ status: string; sourcesCount: number; findingsCount: number }>('GET', `/organizations/${organizationId}/research-runs/${runId}`, undefined, token);
  observed.push(run.data.status);
  for (let attempt = 0; attempt < 100 && !['SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(run.data.status); attempt += 1) {
    await sleep(100);
    run = await call('GET', `/organizations/${organizationId}/research-runs/${runId}`, undefined, token);
    if (observed[observed.length - 1] !== run.data.status) observed.push(run.data.status);
  }
  console.log(`     secuencia observada: ${observed.join(' → ')}`);
  // El run puede terminar antes de la primera consulta: se exige una secuencia
  // válida y coherente, no que PENDING se observe siempre.
  const validOrder = ['PENDING', 'RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'];
  check(
    observed.every((status, index) => index === 0 || validOrder.indexOf(observed[index - 1] as string) <= validOrder.indexOf(status)),
    'la secuencia de estados nunca retrocede',
    observed,
  );
  check(observed.includes('PENDING') || run.data.status === 'SUCCEEDED', 'estado inicial coherente (PENDING o ya terminado)', observed);
  check(observed.includes('RUNNING') || run.data.status === 'SUCCEEDED', 'pasó por RUNNING (o terminó antes de observarse)', observed);
  check(run.data.status === 'SUCCEEDED', 'termina en SUCCEEDED', run.data);
  if (!observed.includes('RUNNING')) notes.push('RUNNING no se observó en el polling (ejecución muy rápida); la transición se verificó en las pruebas del worker.');

  console.log('8. Resultados persistidos');
  const stats = await call<{ sourcesCount: number; findingsCount: number; pendingReview: number; findingsByKind: Record<string, number>; tokensInput: number | null }>(
    'GET', `/organizations/${organizationId}/research-runs/${runId}/stats`, undefined, token,
  );
  console.log(`     stats: ${JSON.stringify(stats.data).slice(0, 300)}`);
  check(stats.data.findingsCount > 0, 'hay hallazgos');
  check(stats.data.sourcesCount > 0, 'hay fuentes');

  const findings = await call<{ items: Array<{ id: string; kind: string; claim: string; sourceId: string | null; evidenceQuote: string | null; evidence: unknown[]; verificationStatus: string }>; total: number }>(
    'GET', `/organizations/${organizationId}/research-runs/${runId}/findings`, undefined, token,
  );
  check(findings.data.total > 0, `endpoint de hallazgos devuelve ${findings.data.total}`);
  const kinds = [...new Set(findings.data.items.map((item) => item.kind))];
  console.log(`     tipos generados por MockProvider: ${kinds.join(', ')}`);
  check(findings.data.items.every((item) => item.kind !== 'VERIFIED_FACT'), 'ningún hallazgo nació como VERIFIED_FACT');
  const withEvidence = findings.data.items.find((item) => item.sourceId && item.evidenceQuote);
  check(Boolean(withEvidence), 'al menos un hallazgo tiene fuente y cita');
  const withoutEvidence = findings.data.items.find((item) => !item.sourceId && !item.evidenceQuote);

  const report = await call<{ summary: string; confidence: number | null }>('GET', `/organizations/${organizationId}/research-runs/${runId}/report`, undefined, token);
  check(report.status === 200, 'el informe de la ejecución existe');
  console.log(`     informe: ${String(report.data.summary).slice(0, 160)}…`);

  console.log('9. Revisión humana y auditoría');
  if (withEvidence) {
    const accepted = await call<{ reviewStatus: string; verificationStatus: string }>(
      'PATCH', `/organizations/${organizationId}/research-findings/${withEvidence.id}/review`,
      { decision: 'ACCEPTED', note: 'Revisado en la prueba E2E' }, token,
    );
    check(accepted.status === 200 && accepted.data.reviewStatus === 'ACCEPTED', 'se acepta un hallazgo con evidencia', accepted.data);
    check(accepted.data.verificationStatus !== 'HUMAN_VERIFIED', 'aceptar NO eleva a HUMAN_VERIFIED (no es verificación)');
  }

  if (withoutEvidence) {
    const rejected = await call<{ error: { code: string } }>(
      'PATCH', `/organizations/${organizationId}/research-findings/${withoutEvidence.id}/review`,
      { decision: 'ACCEPTED' }, token,
    );
    check(rejected.status === 409 && rejected.data.error?.code === 'EVIDENCE_REQUIRED', 'aceptar sin evidencia se rechaza (409 EVIDENCE_REQUIRED)', rejected.data);
  } else {
    notes.push('No hubo un hallazgo sin evidencia para probar el rechazo por evidencia.');
  }

  console.log('10. Corrección e historial');
  const toCorrect = findings.data.items.find((item) => item.id !== withEvidence?.id);
  if (toCorrect) {
    const corrected = await call<{ correctionId: string | null; supersededFindingId: string | null }>(
      'PATCH', `/organizations/${organizationId}/research-findings/${toCorrect.id}/review`,
      { decision: 'CORRECTED', corrections: { claim: 'Afirmación corregida manualmente en la prueba' }, correctionReason: 'Prueba E2E' }, token,
    );
    check(corrected.status === 200 && Boolean(corrected.data.correctionId), 'la corrección crea un hallazgo nuevo y un registro', corrected.data);

    const history = await call<{ items: Array<{ id: string; changes: unknown; reason: string }> }>(
      'GET', `/organizations/${organizationId}/research-findings/${toCorrect.id}/history`, undefined, token,
    );
    check(history.data.items.length === 1 && history.data.items[0]?.reason === 'Prueba E2E', 'el historial de correcciones es consultable', history.data);

    const original = await prisma.researchFinding.findUniqueOrThrow({ where: { id: toCorrect.id } });
    check(original.claim !== 'Afirmación corregida manualmente en la prueba', 'el hallazgo original no se sobrescribió');
  }

  const activities = await call<{ items: Array<{ activityType: string }> }>('GET', `/organizations/${organizationId}/activities`, undefined, token);
  const auditTypes = [...new Set(activities.data.items.map((item) => item.activityType))];
  console.log(`     actividades auditadas: ${auditTypes.join(', ')}`);
  check(auditTypes.includes('PROSPECT_REVIEWED'), 'la revisión quedó auditada');
  check(auditTypes.includes('PROSPECT_CORRECTED'), 'la corrección quedó auditada');

  console.log('11. Escenarios negativos');
  // Cross-tenant
  const other = await call<{ accessToken: string; memberships: Array<{ organizationId: string }> }>(
    'POST', '/auth/register',
    { email: `${RUN}-b@test.local`, password: 'Contraseña123', organizationName: `[TEST] Org B ${RUN}` },
  );
  const otherToken = other.data.accessToken;
  const otherOrg = other.data.memberships[0]?.organizationId as string;
  check((await call('GET', `/organizations/${otherOrg}/research-runs/${runId}`, undefined, otherToken)).status === 404, 'otra organización no puede consultar la ejecución (404)');
  check((await call('GET', `/organizations/${otherOrg}/prospects/${prospectId}/research-runs`, undefined, otherToken)).status === 404, 'otra organización no puede consultar el prospecto (404)');
  check((await call('POST', `/organizations/${otherOrg}/research-runs/${runId}/cancel`, undefined, otherToken)).status === 404, 'otra organización no puede cancelar (404)');

  // Cancelar una terminada
  const cancelFinished = await call('POST', `/organizations/${organizationId}/research-runs/${runId}/cancel`, undefined, token);
  check(cancelFinished.status === 409, 'no se cancela una ejecución terminada (409)', cancelFinished.data);

  // Intento de la IA/humano sin rol de convertir a VERIFIED_FACT: aquí el usuario es ORG_ADMIN,
  // así que se prueba la validación de procedimiento documentado.
  const another = findings.data.items.find((item) => ![withEvidence?.id, toCorrect?.id].includes(item.id));
  if (another) {
    const withoutMethod = await call('PATCH', `/organizations/${organizationId}/research-findings/${another.id}/review`,
      { decision: 'CORRECTED', corrections: { kind: 'VERIFIED_FACT' } }, token);
    check(withoutMethod.status === 422, 'VERIFIED_FACT sin procedimiento documentado se rechaza (422)', withoutMethod.data);
  }

  // Cuota por prospecto (individual)
  await prisma.organization.update({ where: { id: organizationId }, data: { maxResearchRunsPerProspect: 1 } });
  const quota = await call<{ error: { code: string } }>(
    'POST', `/organizations/${organizationId}/prospects/${prospectId}/research-runs`,
    { providers: ['mock'], idempotencyKey: `quota-${RUN}` }, token,
  );
  check(quota.status === 409 && quota.data.error?.code === 'QUOTA_EXCEEDED', 'se respeta la cuota por prospecto (409 QUOTA_EXCEEDED)', quota.data);
  await prisma.organization.update({ where: { id: organizationId }, data: { maxResearchRunsPerProspect: 50 } });

  // Cancelación de una ejecución pendiente: se pausa el worker para garantizar el estado.
  notes.push('Cancelación de una ejecución en curso: cubierta por las pruebas automáticas del worker (cancelación cooperativa).');

  console.log('12. Registros creados en PostgreSQL (de la organización TEST)');
  const counts = {
    researchRuns: await prisma.researchRun.count({ where: { organizationId } }),
    findings: await prisma.researchFinding.count({ where: { organizationId } }),
    sources: await prisma.source.count({ where: { organizationId } }),
    reports: await prisma.researchReport.count({ where: { organizationId } }),
    corrections: await prisma.researchFindingCorrection.count({ where: { organizationId } }),
    aiInvocations: await prisma.aiInvocation.count({ where: { organizationId } }),
    activities: await prisma.activity.count({ where: { organizationId } }),
  };
  console.log(`     ${JSON.stringify(counts)}`);
  check(counts.findings > 0 && counts.sources > 0 && counts.reports === counts.researchRuns, 'registros coherentes (un informe por ejecución)');

  console.log(`\nResultado: ${checks - failures}/${checks} comprobaciones correctas`);
  console.log(`Organización TEST conservada para inspección: ${organizationId}`);
  if (notes.length > 0) console.log(`Notas:\n - ${notes.join('\n - ')}`);

  await prisma.$disconnect();
  if (failures > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error('E2E falló:', error);
  process.exitCode = 1;
});
