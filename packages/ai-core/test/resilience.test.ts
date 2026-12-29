import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AiProviderError } from '../src/errors.js';
import { computeDelay, isRetryable, withMetering, withRetry } from '../src/resilience/index.js';
import type { AiProvider, CompletionRequest, CompletionResponse } from '../src/providers/types.js';

const request: CompletionRequest = { messages: [{ role: 'user', content: 'x' }] };

const response = (): CompletionResponse => ({
  text: 'ok',
  provider: 'fake',
  model: 'fake-model',
  usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5, usageAvailable: true },
});

function fakeProvider(handler: (attempt: number) => Promise<CompletionResponse>): AiProvider & { attempts: number } {
  const provider = {
    id: 'fake',
    model: 'fake-model',
    attempts: 0,
    async complete(): Promise<CompletionResponse> {
      provider.attempts += 1;
      return handler(provider.attempts);
    },
  };
  return provider;
}

const noSleep = async (): Promise<void> => {};

test('withRetry reintenta solo errores recuperables', async () => {
  const provider = fakeProvider(async (attempt) => {
    if (attempt < 3) throw new AiProviderError('429', 'fake', { code: 'RATE_LIMIT' });
    return response();
  });
  const retried = withRetry(provider, { sleep: noSleep, random: () => 0 });
  assert.deepEqual(await retried.complete(request), response());
  assert.equal(provider.attempts, 3);
});

test('withRetry no reintenta errores definitivos', async () => {
  const provider = fakeProvider(async () => {
    throw new AiProviderError('401', 'fake', { code: 'AUTH' });
  });
  await assert.rejects(() => withRetry(provider, { sleep: noSleep }).complete(request), /401/);
  assert.equal(provider.attempts, 1);
});

test('withRetry agota los intentos y propaga el último error', async () => {
  const provider = fakeProvider(async () => {
    throw new AiProviderError('500', 'fake', { code: 'SERVER' });
  });
  await assert.rejects(() => withRetry(provider, { maxAttempts: 3, sleep: noSleep }).complete(request), /500/);
  assert.equal(provider.attempts, 3);
});

test('withRetry respeta Retry-After', async () => {
  const waits: number[] = [];
  const provider = fakeProvider(async (attempt) => {
    if (attempt === 1) throw new AiProviderError('429', 'fake', { code: 'RATE_LIMIT', retryAfterMs: 1500 });
    return response();
  });
  await withRetry(provider, { sleep: async (ms) => { waits.push(ms); } }).complete(request);
  assert.deepEqual(waits, [1500]);
});

test('withRetry no reintenta errores de validación', async () => {
  const provider = fakeProvider(async () => {
    throw new Error('esquema inválido');
  });
  await assert.rejects(() => withRetry(provider, { sleep: noSleep }).complete(request), /esquema inválido/);
  assert.equal(provider.attempts, 1);
  assert.equal(isRetryable(new Error('x')), false);
});

test('computeDelay es exponencial, con tope y determinista sin jitter', () => {
  assert.equal(computeDelay(1, { baseDelayMs: 100, jitter: 0 }), 100);
  assert.equal(computeDelay(2, { baseDelayMs: 100, jitter: 0 }), 200);
  assert.equal(computeDelay(3, { baseDelayMs: 100, jitter: 0 }), 400);
  assert.equal(computeDelay(10, { baseDelayMs: 100, maxDelayMs: 500, jitter: 0 }), 500);
  assert.equal(computeDelay(1, { baseDelayMs: 100, jitter: 0 }, 42), 42);
});

test('withMetering registra métricas reales y fallos sin datos sensibles', async () => {
  const calls: Array<{ ok: boolean; total: number | null; code?: string }> = [];
  const now = (() => { let t = 0; return () => (t += 5); })();

  const okProvider = withMetering(fakeProvider(async () => response()), {
    now,
    onCall: (metrics) => calls.push({ ok: metrics.ok, total: metrics.usage.totalTokens }),
  });
  await okProvider.complete(request);

  const failing = withMetering(
    fakeProvider(async () => {
      throw new AiProviderError('boom con clave sk-secreta', 'fake', { code: 'SERVER' });
    }),
    { now, onCall: (metrics) => calls.push({ ok: metrics.ok, total: metrics.usage.totalTokens, code: metrics.errorCode }) },
  );
  await assert.rejects(() => failing.complete(request));

  assert.deepEqual(calls, [
    { ok: true, total: 5 },
    { ok: false, total: null, code: 'SERVER' },
  ]);
  assert.equal(JSON.stringify(calls).includes('sk-secreta'), false, 'nunca se registra el secreto');
});
