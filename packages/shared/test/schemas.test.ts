import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDedupeKey,
  campaignLimitsSchema,
  canTransitionCampaign,
  createDiscoveryRunSchema,
  isDiscoveryRunTerminal,
  prospectCorrectionSchema,
  searchConfigSchema,
} from '@ai-sales/shared';

test('dedupeKey prioriza el dominio normalizado', () => {
  assert.equal(
    buildDedupeKey({ companyName: 'Acme S.A.S.', domain: 'https://WWW.Acme.com/x', city: 'Bogotá' }),
    'domain:acme.com',
  );
});

test('sin dominio usa nombre + ciudad + país', () => {
  const key = buildDedupeKey({
    companyName: 'Panadería La Ñandú Ltda',
    city: 'Medellín',
    country: 'Colombia',
  });
  assert.equal(key, 'name:panaderia la nandu|medellin|colombia');

  // Omitir partes vacías mantiene compatibilidad con claves anteriores.
  assert.equal(buildDedupeKey({ companyName: 'Acme S.A.S.' }), 'name:acme');
});

test('la misma empresa en ciudades distintas no se fusiona', () => {
  const a = buildDedupeKey({ companyName: 'Servicios Delta', city: 'Bogotá', country: 'Colombia' });
  const b = buildDedupeKey({ companyName: 'Servicios Delta', city: 'Cali', country: 'Colombia' });
  assert.notEqual(a, b);
});

test('no hay fusión por similitud aproximada', () => {
  const acme = buildDedupeKey({ companyName: 'Acme', city: 'Bogotá' });
  const acmeDigital = buildDedupeKey({ companyName: 'Acme Digital', city: 'Bogotá' });
  const acmeTypo = buildDedupeKey({ companyName: 'Acmé', city: 'Bogotá' });
  assert.notEqual(acme, acmeDigital);
  assert.equal(acme, acmeTypo, 'solo se normalizan acentos/formato, no se corrige ortografía');
});

test('searchConfig aplica valores por defecto y solo proveedores gratuitos', () => {
  const config = searchConfigSchema.parse({});
  assert.deepEqual(config.providers, ['mock']);
  assert.equal(config.maxResultsPerProvider, 50);
  assert.equal(searchConfigSchema.safeParse({ providers: [] }).success, false);
  assert.equal(searchConfigSchema.safeParse({ providers: ['pagado'] }).success, false);
  assert.equal(searchConfigSchema.safeParse({ minConfidence: 2 }).success, false);
  assert.equal(searchConfigSchema.safeParse({ maxResultsPerProvider: 501 }).success, false);
});

test('limits aplica valores por defecto y no incluye maxAiCalls', () => {
  const limits = campaignLimitsSchema.parse({});
  assert.equal(limits.maxDiscoveryRuns, 20);
  assert.equal(limits.maxCandidatesPerRun, 100);
  assert.equal(limits.maxProspects, 1000);
  assert.equal('maxAiCalls' in limits, false);
  assert.equal(campaignLimitsSchema.safeParse({ maxProspects: 0 }).success, false);
  assert.equal(campaignLimitsSchema.safeParse({ maxDiscoveryRuns: 1001 }).success, false);
});

test('createDiscoveryRun exige CSV cuando se selecciona el proveedor csv', () => {
  assert.equal(createDiscoveryRunSchema.safeParse({ providers: ['csv'] }).success, false);
  assert.equal(
    createDiscoveryRunSchema.safeParse({ providers: ['csv'], csv: 'company_name\nAcme' }).success,
    true,
  );
  assert.equal(createDiscoveryRunSchema.safeParse({ providers: ['mock'] }).success, true);
  assert.equal(
    createDiscoveryRunSchema.safeParse({ providers: ['csv'], csv: 'x'.repeat(2_000_001) }).success,
    false,
    'el CSV no puede superar 2 MB',
  );
  assert.equal(createDiscoveryRunSchema.safeParse({ idempotencyKey: 'corto' }).success, false);
});

test('prospectCorrection valida campos y rechaza objetos vacíos', () => {
  assert.equal(prospectCorrectionSchema.safeParse({}).success, false);
  assert.equal(prospectCorrectionSchema.safeParse({ city: 'Bogotá' }).success, true);
  assert.equal(prospectCorrectionSchema.safeParse({ website: 'no-es-url' }).success, false);
  assert.equal(prospectCorrectionSchema.safeParse({ domain: null }).success, true);
  assert.equal(prospectCorrectionSchema.safeParse({ companyName: 'A' }).success, false);
});

test('transiciones de campaña permitidas', () => {
  assert.equal(canTransitionCampaign('DRAFT', 'READY'), true);
  assert.equal(canTransitionCampaign('READY', 'RUNNING'), true);
  assert.equal(canTransitionCampaign('RUNNING', 'PAUSED'), true);
  assert.equal(canTransitionCampaign('PAUSED', 'RUNNING'), true);
  assert.equal(canTransitionCampaign('COMPLETED', 'RUNNING'), false);
  assert.equal(canTransitionCampaign('DRAFT', 'RUNNING'), false);
  assert.equal(canTransitionCampaign('DRAFT', 'DRAFT'), false);
});

test('estados terminales de DiscoveryRun', () => {
  assert.equal(isDiscoveryRunTerminal('SUCCEEDED'), true);
  assert.equal(isDiscoveryRunTerminal('PARTIAL'), true);
  assert.equal(isDiscoveryRunTerminal('FAILED'), true);
  assert.equal(isDiscoveryRunTerminal('CANCELLED'), true);
  assert.equal(isDiscoveryRunTerminal('PENDING'), false);
  assert.equal(isDiscoveryRunTerminal('RUNNING'), false);
});
