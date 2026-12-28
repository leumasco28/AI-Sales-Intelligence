import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { NormalizedCompany } from '@ai-sales/integrations';
import {
  aggregateRunOutcome,
  buildSourceKey,
  candidateDedupeKey,
  computeEffectiveLimit,
  decideCandidate,
  dedupeBatch,
  isCancellationRequested,
  mergeDiscoveryMeta,
  withTimeout,
  type ExistingProspect,
} from '../src/processors/discovery-pipeline.js';

function company(overrides: Partial<NormalizedCompany> = {}): NormalizedCompany {
  return {
    companyName: 'Acme S.A.S.',
    domain: 'acme.com',
    website: 'https://acme.com',
    industry: 'retail',
    city: 'Bogotá',
    country: 'Colombia',
    description: null,
    sourceUrl: 'https://acme.com/contacto',
    retrievedAt: '2026-01-01T00:00:00.000Z',
    providerId: 'mock',
    confidence: 0.5,
    metadata: {},
    ...overrides,
  };
}

const existing = (id: string, dedupeKey: string, domain: string | null): ExistingProspect => ({
  id,
  dedupeKey,
  domain,
  normalizedName: 'acme',
});

test('candidateDedupeKey prioriza dominio y usa ciudad/país sin dominio', () => {
  assert.equal(candidateDedupeKey(company()), 'domain:acme.com');
  assert.equal(
    candidateDedupeKey(company({ domain: null, companyName: 'Delta Ltda', city: 'Cali', country: 'Colombia' })),
    'name:delta|cali|colombia',
  );
});

test('decideCandidate: misma clave es duplicado (solo enriquece)', () => {
  const decision = decideCandidate(company(), new Map([['domain:acme.com', existing('p1', 'domain:acme.com', 'acme.com')]]), new Map());
  assert.equal(decision.action, 'duplicate');
  assert.equal(decision.matchedProspectId, 'p1');
});

test('decideCandidate: sin dominio y mismo nombre => posible duplicado, sin fusión', () => {
  const decision = decideCandidate(
    company({ domain: null, city: null, country: null }),
    new Map(),
    new Map([['acme', existing('p1', 'domain:acme.com', 'acme.com')]]),
  );
  assert.equal(decision.action, 'possible-duplicate');
  assert.equal(decision.matchedProspectId, 'p1');
  assert.match(decision.reviewNote ?? '', /no se fusiona/);
});

test('decideCandidate: con dominio distinto crea un registro separado', () => {
  const decision = decideCandidate(
    company({ domain: 'acme-digital.com' }),
    new Map([['domain:acme.com', existing('p1', 'domain:acme.com', 'acme.com')]]),
    new Map([['acme', existing('p1', 'domain:acme.com', 'acme.com')]]),
  );
  assert.equal(decision.action, 'create');
});

test('dedupeBatch conserva la primera aparición de cada clave', () => {
  const { unique, duplicatedInBatch } = dedupeBatch([
    company({ companyName: 'Acme' }),
    company({ companyName: 'ACME S.A.S.' }),
    company({ domain: 'otra.com' }),
  ]);
  assert.equal(unique.length, 2);
  assert.equal(duplicatedInBatch, 1);
});

test('empresa descubierta sin dominio y luego con dominio: no se fusiona automáticamente', () => {
  // 1ª ejecución: la empresa aparece sin dominio -> se crea con clave name:.
  const first = decideCandidate(
    company({ companyName: 'Andina Logística', domain: null, city: 'Bogotá', country: 'Colombia' }),
    new Map(),
    new Map(),
  );
  assert.equal(first.action, 'create');
  assert.equal(first.dedupeKey, 'name:andina logistica|bogota|colombia');

  const stored: ExistingProspect = {
    id: 'p1',
    dedupeKey: first.dedupeKey,
    domain: null,
    normalizedName: 'andina logistica',
  };

  // 2ª ejecución: la misma empresa ahora con dominio -> clave distinta, NO se fusiona.
  const second = decideCandidate(
    company({ companyName: 'Andina Logística S.A.S.', domain: 'andinalogistica.com', city: 'Bogotá', country: 'Colombia' }),
    new Map([[stored.dedupeKey, stored]]),
    new Map([[stored.normalizedName, stored]]),
  );
  assert.equal(second.action, 'create');
  assert.equal(second.dedupeKey, 'domain:andinalogistica.com');
  assert.notEqual(second.dedupeKey, stored.dedupeKey);
});

test('computeEffectiveLimit respeta el menor de los topes y nunca es negativo', () => {
  assert.equal(computeEffectiveLimit({ maxResultsPerProvider: 50, maxCandidatesPerRun: 100, maxProspects: 1000, currentProspects: 0 }), 50);
  assert.equal(computeEffectiveLimit({ maxResultsPerProvider: 50, maxCandidatesPerRun: 10, maxProspects: 1000, currentProspects: 0 }), 10);
  assert.equal(computeEffectiveLimit({ maxResultsPerProvider: 50, maxCandidatesPerRun: 100, maxProspects: 100, currentProspects: 100 }), 0);
  assert.equal(computeEffectiveLimit({ maxResultsPerProvider: 50, maxCandidatesPerRun: 100, maxProspects: 100, currentProspects: 150 }), 0);
});

test('buildSourceKey usa proveedor + URL y respeta 300 caracteres', () => {
  assert.equal(buildSourceKey('csv', 'https://x.co/a'), 'csv:https://x.co/a');
  assert.equal(buildSourceKey('csv', null), null);
  assert.equal(buildSourceKey('mock', `https://x.co/${'a'.repeat(400)}`)?.length, 300);
});

test('mergeDiscoveryMeta conserva fuentes previas y no duplica la misma', () => {
  const first = mergeDiscoveryMeta(null, { sources: [{ providerId: 'mock', url: 'https://a.co', retrievedAt: 't1' }] });
  const second = mergeDiscoveryMeta(first, { sources: [{ providerId: 'mock', url: 'https://a.co', retrievedAt: 't2' }] });
  const third = mergeDiscoveryMeta(second, { sources: [{ providerId: 'csv', url: 'https://b.co', retrievedAt: 't3' }] });

  assert.equal(third.sources?.length, 2);
  assert.equal(third.sources?.[0]?.retrievedAt, 't1', 'se conserva la primera evidencia');
  assert.equal(mergeDiscoveryMeta('valor no objeto', { sources: [] }).sources?.length, 0);
});

test('aggregateRunOutcome distingue SUCCEEDED, PARTIAL y FAILED', () => {
  assert.equal(aggregateRunOutcome([{ providerId: 'mock', found: 2, durationMs: 1 }]), 'SUCCEEDED');
  assert.equal(aggregateRunOutcome([
    { providerId: 'mock', found: 2, durationMs: 1 },
    { providerId: 'csv', found: 0, durationMs: 1, error: 'INVALID_CSV' },
  ]), 'PARTIAL');
  assert.equal(aggregateRunOutcome([{ providerId: 'csv', found: 0, durationMs: 1, error: 'INVALID_CSV' }]), 'FAILED');
  assert.equal(aggregateRunOutcome([]), 'FAILED');
});

test('isCancellationRequested refleja cancel_requested_at', () => {
  assert.equal(isCancellationRequested({ cancelRequestedAt: null }), false);
  assert.equal(isCancellationRequested({ cancelRequestedAt: new Date() }), true);
});

test('withTimeout falla si la promesa no termina a tiempo', async () => {
  await assert.rejects(() => withTimeout(new Promise(() => {}), 20, 'proveedor'), /Tiempo agotado/);
  assert.equal(await withTimeout(Promise.resolve('ok'), 1000), 'ok');
});
