import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AiUnavailableError,
  ModelCatalogError,
  ModelRouter,
  loadCatalogFromText,
  parseCatalog,
  selectCandidates,
  tasksWithoutModels,
} from '../src/models/index.js';
import { AiProviderError } from '../src/errors.js';
import type { AiProvider, CompletionRequest, CompletionResponse } from '../src/providers/types.js';

const request: CompletionRequest = { messages: [{ role: 'user', content: 'x' }] };

const ok = (provider: string): CompletionResponse => ({
  text: 'ok',
  provider,
  model: 'm',
  usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, usageAvailable: true },
});

const catalog = parseCatalog({
  version: 1,
  taskDefaults: { COMPANY_EXTRACTION: ['a-free'] },
  models: [
    { id: 'a-free', providerId: 'openrouter', model: 'vendor/a:free', free: true, tasks: ['COMPANY_EXTRACTION'] },
    { id: 'b-free', providerId: 'freellmapi', model: 'vendor/b:free', free: true, tasks: ['COMPANY_EXTRACTION'] },
    { id: 'c-paid', providerId: 'openrouter', model: 'vendor/c', free: false, tasks: ['COMPANY_EXTRACTION'] },
    { id: 'd-other', providerId: 'openrouter', model: 'vendor/d:free', free: true, tasks: ['INTERPRETATION'] },
  ],
});

function fakeFactory(behavior: Record<string, () => Promise<CompletionResponse>>) {
  return (entry: { id: string; providerId: string }): AiProvider => ({
    id: entry.providerId,
    model: entry.id,
    complete: behavior[entry.id] ?? (async () => ok(entry.providerId)),
  });
}

test('catálogo: valida con Zod y rechaza ids duplicados o referencias inexistentes', () => {
  assert.throws(() => parseCatalog({ version: 0 }), ModelCatalogError);
  assert.throws(
    () => parseCatalog({ version: 1, models: [{ id: 'xx1', providerId: 'openrouter', model: 'm', free: true, tasks: [] }] }),
    ModelCatalogError,
  );
  assert.throws(
    () =>
      parseCatalog({
        version: 1,
        models: [
          { id: 'xx1', providerId: 'openrouter', model: 'm', free: true, tasks: ['INTERPRETATION'] },
          { id: 'xx1', providerId: 'openrouter', model: 'n', free: true, tasks: ['INTERPRETATION'] },
        ],
      }),
    /duplicado/,
  );
  assert.throws(
    () => parseCatalog({ version: 1, taskDefaults: { INTERPRETATION: ['no-existe'] }, models: [] }),
    /inexistente/,
  );
});

test('catálogo: un JSON sin modelos no es un error', () => {
  const empty = loadCatalogFromText('{"version": 1}');
  assert.deepEqual(empty.models, []);
  assert.equal(tasksWithoutModels(empty).length, 6);
});

test('selección: por defecto solo modelos gratuitos, con los preferidos primero', () => {
  const candidates = selectCandidates(catalog, 'COMPANY_EXTRACTION');
  assert.deepEqual(candidates.map((model) => model.id), ['a-free', 'b-free']);
  assert.equal(candidates.some((model) => model.id === 'c-paid'), false, 'nunca un modelo de pago por defecto');
});

test('selección: un modelo de pago solo si se pide explícitamente', () => {
  const withPaid = selectCandidates(catalog, 'COMPANY_EXTRACTION', { allowPaid: true });
  assert.equal(withPaid.some((model) => model.id === 'c-paid'), true);
});

test('selección: por tarea, no por negocio', () => {
  assert.deepEqual(selectCandidates(catalog, 'INTERPRETATION').map((model) => model.id), ['d-other']);
});

test('enrutador: usa el primer candidato que responde', async () => {
  const attempts: string[] = [];
  const router = new ModelRouter({
    catalog,
    createProvider: fakeFactory({}),
    onAttempt: (attempt) => attempts.push(`${attempt.entryId}:${attempt.outcome}`),
    retry: { sleep: async () => {} },
  });
  const response = await router.completeForTask('COMPANY_EXTRACTION', request);
  assert.equal(response.provider, 'openrouter');
  assert.deepEqual(attempts, ['a-free:SUCCEEDED']);
});

test('enrutador: hace fallback entre proveedores gratuitos', async () => {
  const attempts: string[] = [];
  const router = new ModelRouter({
    catalog,
    createProvider: fakeFactory({
      'a-free': async () => {
        throw new AiProviderError('caído', 'openrouter', { code: 'SERVER' });
      },
    }),
    retry: { maxAttempts: 1 },
    onAttempt: (attempt) => attempts.push(`${attempt.entryId}:${attempt.outcome}`),
  });
  const response = await router.completeForTask('COMPANY_EXTRACTION', request);
  assert.equal(response.provider, 'freellmapi');
  assert.deepEqual(attempts, ['a-free:FAILED', 'b-free:SUCCEEDED']);
});

test('enrutador: sin proveedor gratuito se detiene de forma controlada', async () => {
  const router = new ModelRouter({
    catalog,
    createProvider: fakeFactory({
      'a-free': async () => {
        throw new AiProviderError('caído', 'openrouter', { code: 'SERVER' });
      },
      'b-free': async () => {
        throw new AiProviderError('sin cuota', 'freellmapi', { code: 'RATE_LIMIT' });
      },
    }),
    retry: { maxAttempts: 1 },
  });

  await assert.rejects(
    () => router.completeForTask('COMPANY_EXTRACTION', request),
    (error: AiUnavailableError) => {
      assert.equal(error.name, 'AiUnavailableError');
      assert.match(error.reason, /fallaron todos/);
      assert.equal(error.attempts.length, 2);
      assert.equal(error.attempts.every((attempt) => attempt.outcome === 'FAILED'), true);
      return true;
    },
  );
});

test('enrutador: una tarea sin modelos no llama a ningún proveedor', async () => {
  let called = false;
  const router = new ModelRouter({
    catalog,
    createProvider: () => ({
      id: 'x',
      model: 'x',
      complete: async () => {
        called = true;
        return ok('x');
      },
    }),
  });
  await assert.rejects(() => router.completeForTask('RUN_COMPARISON', request), AiUnavailableError);
  assert.equal(called, false);
});

test('enrutador: protección ante bucles (máximo de proveedores y sin repeticiones)', async () => {
  const tried: string[] = [];
  const router = new ModelRouter({
    catalog,
    maxProviders: 1,
    createProvider: fakeFactory({
      'a-free': async () => {
        tried.push('a-free');
        throw new AiProviderError('caído', 'openrouter', { code: 'SERVER' });
      },
    }),
    retry: { maxAttempts: 1 },
  });
  await assert.rejects(() => router.completeForTask('COMPANY_EXTRACTION', request), AiUnavailableError);
  assert.deepEqual(tried, ['a-free'], 'solo se intenta un proveedor con maxProviders=1');
});
