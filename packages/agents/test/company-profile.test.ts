import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertCompanyProfileAllowed,
  companyProfileSchema,
  runCompanyProfileAgent,
} from '../src/research/company-profile.js';
import type { AiProvider } from '@ai-sales/ai-core';

const input = {
  businessProfile: { name: 'Café El Regio', description: 'Café', valueProposition: 'Suministro' },
  prospect: { companyName: 'Hotel Andino', domain: 'hotelandino.test', city: 'Bucaramanga', country: 'Colombia', industry: 'hotelería' },
  focusAreas: [],
  sources: [{ index: 0, url: 'https://hotelandino.test', title: 'Inicio', content: 'Hotel con restaurante y eventos.' }],
};

const profile = (claims: unknown[], identity: Record<string, unknown> = {}) =>
  companyProfileSchema.parse({
    identity: { name: 'Hotel Andino', website: null, industry: null, description: null, ...identity },
    claims,
    missing: [],
  });

const providerReturning = (text: string): AiProvider => ({
  id: 'fake',
  model: 'fake-model',
  complete: async () => ({
    text,
    provider: 'fake',
    model: 'fake-model',
    usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, usageAvailable: true },
  }),
});

test('perfil: una afirmación reportada con cita es válida', () => {
  const parsed = profile([
    { field: 'ACTIVITY', value: 'Hotel con restaurante', kind: 'SOURCE_REPORTED', confidence: 0.8, sourceIndex: 0, evidenceQuote: 'Hotel con restaurante y eventos' },
  ]);
  assert.doesNotThrow(() => assertCompanyProfileAllowed(parsed, 1));
});

test('perfil: SOURCE_REPORTED sin cita se rechaza', () => {
  const parsed = profile([
    { field: 'ACTIVITY', value: 'Hotel', kind: 'SOURCE_REPORTED', confidence: 0.8, sourceIndex: 0, evidenceQuote: null },
  ]);
  assert.throws(() => assertCompanyProfileAllowed(parsed, 1), /cita/);
});

test('perfil: HYPOTHESIS exige justificación', () => {
  const valid = profile([
    { field: 'OTHER', value: 'Podría necesitar café', kind: 'HYPOTHESIS', confidence: 0.3, sourceIndex: null, evidenceQuote: null },
  ]);
  assert.throws(() => assertCompanyProfileAllowed(valid, 1), /justificación/);

  // Un campo fuera del enum no puede colarse: el esquema lo rechaza al parsear.
  assert.equal(
    companyProfileSchema.safeParse({
      identity: { name: null, website: null, industry: null, description: null },
      claims: [
        { field: 'NEEDS_OTHER', value: 'Podría necesitar café', kind: 'HYPOTHESIS', confidence: 0.3, sourceIndex: null, evidenceQuote: null },
      ],
      missing: [],
    }).success,
    false,
  );
});

test('perfil: la IA nunca puede emitir VERIFIED_FACT', () => {
  const attempt = {
    identity: { name: 'X', website: null, industry: null, description: null },
    claims: [
      { field: 'ACTIVITY', value: 'Hecho', kind: 'VERIFIED_FACT' as never, confidence: 1, sourceIndex: 0, evidenceQuote: 'x', rationale: null },
    ],
    missing: [],
  };
  assert.throws(() => assertCompanyProfileAllowed(attempt as never, 1), /VERIFIED_FACT/);
  // Además el propio esquema lo rechaza al parsear.
  assert.equal(companyProfileSchema.safeParse(attempt).success, false);
});

test('perfil: sourceIndex inexistente se rechaza', () => {
  const parsed = profile([
    { field: 'ACTIVITY', value: 'Hotel', kind: 'SOURCE_REPORTED', confidence: 0.5, sourceIndex: 3, evidenceQuote: 'cita' },
  ]);
  assert.throws(() => assertCompanyProfileAllowed(parsed, 1), /sourceIndex 3 inexistente/);
});

test('perfil: sin fuentes no se llama al modelo', async () => {
  let called = false;
  const provider: AiProvider = {
    id: 'fake',
    model: 'fake',
    complete: async () => {
      called = true;
      throw new Error('no debería llamarse');
    },
  };
  const result = await runCompanyProfileAgent(provider, { ...input, sources: [] });
  assert.equal(called, false);
  assert.equal(result.profile.claims.length, 0);
  assert.deepEqual(result.profile.missing, ['Sin fuentes suministradas']);
});

test('perfil: conserva las métricas reales del proveedor', async () => {
  const text = JSON.stringify({
    identity: { name: 'Hotel Andino', website: null, industry: null, description: null },
    claims: [
      { field: 'ACTIVITY', value: 'Hotel con restaurante', kind: 'SOURCE_REPORTED', confidence: 0.9, sourceIndex: 0, evidenceQuote: 'Hotel con restaurante y eventos', rationale: null },
    ],
    missing: [],
  });
  const result = await runCompanyProfileAgent(providerReturning(text), input);
  assert.equal(result.profile.claims.length, 1);
  assert.equal(result.meta.totalTokens, 15);
  assert.equal(result.meta.usageAvailable, true);
});
