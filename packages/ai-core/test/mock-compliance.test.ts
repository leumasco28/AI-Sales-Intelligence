import assert from 'node:assert/strict';
import test from 'node:test';

// Se importa el contrato REAL de Research (solo lectura). Ruta relativa a propósito:
// ai-core no depende de @ai-sales/agents (agents depende de ai-core) y este test
// no debe introducir un ciclo de dependencias en el grafo de producción.
import {
  assertAiExtractionAllowed,
  researchExtractionOutputSchema,
} from '../../agents/src/contracts.js';
import { MockProvider } from '../src/adapters/mock.js';
import { AiProviderError, AiValidationError } from '../src/errors.js';
import { parseAiJson } from '../src/validation/index.js';

const request = {
  messages: [{ role: 'user' as const, content: 'Investiga el prospecto y extrae hallazgos.' }],
  responseFormat: 'json' as const,
};

async function completeJson(provider: MockProvider): Promise<string> {
  const response = await provider.complete(request);
  return response.text;
}

test('normal: la salida cumple researchExtractionOutputSchema', async () => {
  const text = await completeJson(new MockProvider({ scenario: 'normal' }));
  const output = parseAiJson(researchExtractionOutputSchema, text);

  assert.ok(output.summary.length > 0);
  assert.ok(['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'].includes(output.fitAssessment.level));
  assert.ok(output.findings.length > 0);
});

test('normal: pasa assertAiExtractionAllowed con 2 fuentes', async () => {
  const text = await completeJson(new MockProvider());
  const output = parseAiJson(researchExtractionOutputSchema, text);

  // No lanza: sourceIndex válidos y SOURCE_REPORTED siempre con fuente.
  assertAiExtractionAllowed(output, 2);

  const kinds = new Set(output.findings.map((finding) => finding.kind));
  assert.ok(kinds.has('SOURCE_REPORTED'), 'debe simular un hecho reportado');
  assert.ok(kinds.has('AI_INTERPRETATION'), 'debe simular una interpretación de IA');
  assert.ok(!kinds.has('VERIFIED_FACT'), 'VERIFIED_FACT es de revisión humana');
  assert.ok(!kinds.has('HYPOTHESIS'), 'HYPOTHESIS es de revisión humana');
});

test('normal: es determinista', async () => {
  const first = await completeJson(new MockProvider());
  const second = await completeJson(new MockProvider());
  assert.equal(first, second);
});

test('missing: cumple el esquema y declara información faltante', async () => {
  const text = await completeJson(new MockProvider({ scenario: 'missing' }));
  const output = parseAiJson(researchExtractionOutputSchema, text);

  assertAiExtractionAllowed(output, 1);
  assert.ok(output.missing.length > 0);
  assert.ok(output.findings.some((finding) => finding.kind === 'MISSING'));
  assert.equal(output.fitAssessment.level, 'UNKNOWN');
});

test('incomplete: cumple el esquema con evidencia parcial', async () => {
  const text = await completeJson(new MockProvider({ scenario: 'incomplete' }));
  const output = parseAiJson(researchExtractionOutputSchema, text);

  assertAiExtractionAllowed(output, 1);
  assert.ok(output.missing.length > 0);
  const reported = output.findings.find((finding) => finding.kind === 'SOURCE_REPORTED');
  assert.ok(reported, 'debe haber al menos un hallazgo reportado');
  assert.equal(reported.evidenceQuote, null, 'la evidencia está incompleta a propósito');
});

test('error: el proveedor lanza AiProviderError', async () => {
  const provider = new MockProvider({ scenario: 'error' });
  await assert.rejects(
    provider.complete(request),
    (error: unknown) => error instanceof AiProviderError && error.provider === 'mock',
  );
});

test('invalid-json: parseAiJson rechaza la salida', async () => {
  const text = await completeJson(new MockProvider({ scenario: 'invalid-json' }));
  assert.throws(
    () => parseAiJson(researchExtractionOutputSchema, text),
    (error: unknown) => error instanceof AiValidationError,
  );
});

test('invalid-schema: parseAiJson rechaza un tipo reservado al humano y confianza fuera de rango', async () => {
  const text = await completeJson(new MockProvider({ scenario: 'invalid-schema' }));
  assert.throws(
    () => parseAiJson(researchExtractionOutputSchema, text),
    (error: unknown) => error instanceof AiValidationError,
  );
});

test('formato texto: no devuelve JSON cuando no se pide', async () => {
  const provider = new MockProvider();
  const response = await provider.complete({ messages: request.messages });
  assert.ok(response.text.startsWith('[respuesta simulada]'));
  assert.throws(() => JSON.parse(response.text));
});
