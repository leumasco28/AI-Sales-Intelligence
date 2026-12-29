import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AiProviderError, buildUsage, parseAiJson, withRetry } from '../src/index.js';
import { researchExtractionOutputSchema } from '../../agents/src/contracts.js';
import type { AiProvider, CompletionRequest, CompletionResponse } from '../src/index.js';

/**
 * Resiliencia del contrato de IA ante fallos y respuestas malformadas.
 * Usa proveedores simulados (sin red ni credenciales) y datos sintéticos.
 */

const request: CompletionRequest = { messages: [{ role: 'user', content: 'datos sintéticos' }], responseFormat: 'json' };

const providerThatFailsThenSucceeds = (failures: number, error: () => Error) => {
  let calls = 0;
  const provider: AiProvider = {
    id: 'simulado',
    model: 'simulado',
    complete: async (): Promise<CompletionResponse> => {
      calls += 1;
      if (calls <= failures) throw error();
      return { text: '{}', provider: 'simulado', model: 'simulado', usage: buildUsage(null, null) };
    },
  };
  return { provider, calls: () => calls };
};

test('reintenta un 429 y respeta el tiempo indicado', async () => {
  const waits: number[] = [];
  const { provider, calls } = providerThatFailsThenSucceeds(1, () => new AiProviderError('límite', 'simulado', { code: 'RATE_LIMIT', retryAfterMs: 750 }));
  await withRetry(provider, { sleep: async (ms) => { waits.push(ms); } }).complete(request);
  assert.equal(calls(), 2);
  assert.deepEqual(waits, [750]);
});

test('no reintenta una autenticación fallida ni una respuesta malformada', async () => {
  for (const code of ['AUTH', 'INVALID_RESPONSE'] as const) {
    const { provider, calls } = providerThatFailsThenSucceeds(3, () => new AiProviderError('fallo', 'simulado', { code }));
    await assert.rejects(() => withRetry(provider, { sleep: async () => {} }).complete(request));
    assert.equal(calls(), 1, code);
  }
});

test('un timeout se reintenta y termina en error controlado', async () => {
  const { provider, calls } = providerThatFailsThenSucceeds(10, () => new AiProviderError('tiempo', 'simulado', { code: 'TIMEOUT' }));
  await assert.rejects(() => withRetry(provider, { maxAttempts: 2, sleep: async () => {} }).complete(request), /tiempo/);
  assert.equal(calls(), 2);
});

test('una respuesta no JSON falla con un error de validación, no con una excepción genérica', () => {
  assert.throws(() => parseAiJson(researchExtractionOutputSchema, 'esto no es JSON'), /no es JSON válido/);
});

test('una respuesta JSON incompleta se rechaza sin guardar datos inventados', () => {
  const incomplete = JSON.stringify({ summary: 'solo resumen' });
  assert.throws(() => parseAiJson(researchExtractionOutputSchema, incomplete), /no cumple el esquema/);
});

test('una respuesta con VERIFIED_FACT de la IA se rechaza en el contrato', () => {
  const malicious = JSON.stringify({
    summary: 'resumen sintético',
    fitAssessment: { level: 'HIGH', rationale: 'r' },
    findings: [
      { category: 'ACTIVITY', claim: 'Hecho verificado', kind: 'VERIFIED_FACT', confidence: 1, sourceIndex: 0, evidenceQuote: 'cita' },
    ],
    missing: [],
  });
  assert.throws(() => parseAiJson(researchExtractionOutputSchema, malicious), /no cumple el esquema/);
});

test('las métricas desconocidas se representan como null, nunca como 0', () => {
  assert.deepEqual(buildUsage(null, null), { inputTokens: null, outputTokens: null, totalTokens: null, usageAvailable: false });
  assert.deepEqual(buildUsage(7, null), { inputTokens: 7, outputTokens: null, totalTokens: null, usageAvailable: true });
  assert.deepEqual(buildUsage(7, 3), { inputTokens: 7, outputTokens: 3, totalTokens: 10, usageAvailable: true });
});
