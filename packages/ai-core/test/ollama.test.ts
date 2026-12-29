import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AiProviderError } from '../src/errors.js';
import { OllamaProvider, parseRetryAfter } from '../src/adapters/ollama.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function mockFetch(handler: (url: string, init: RequestInit) => Promise<Response> | Response): string[] {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    return handler(url, init ?? {});
  }) as typeof fetch;
  return calls;
}

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

test('Ollama: envía el formato JSON y parsea texto, modelo y uso', async () => {
  let captured: { body?: string; url?: string } = {};
  mockFetch(async (url, init) => {
    captured = { url, body: String(init.body) };
    return jsonResponse({ model: 'llama3.1', message: { content: '{"a":1}' }, prompt_eval_count: 12, eval_count: 8 });
  });

  const provider = new OllamaProvider('llama3.1', { baseUrl: 'http://localhost:11434/' });
  const response = await provider.complete({
    messages: [{ role: 'user', content: 'hola' }],
    responseFormat: 'json',
    temperature: 0.2,
    maxTokens: 100,
  });

  assert.equal(captured.url, 'http://localhost:11434/api/chat');
  const body = JSON.parse(captured.body ?? '{}') as { format?: string; stream?: boolean; options?: { num_predict?: number } };
  assert.equal(body.format, 'json');
  assert.equal(body.stream, false);
  assert.equal(body.options?.num_predict, 100);
  assert.equal(response.text, '{"a":1}');
  assert.equal(response.provider, 'ollama');
  assert.equal(response.model, 'llama3.1');
  assert.deepEqual(response.usage, { inputTokens: 12, outputTokens: 8, totalTokens: 20, usageAvailable: true });
});

test('Ollama: sin métricas no inventa valores (null, no 0)', async () => {
  mockFetch(() => jsonResponse({ message: { content: 'ok' } }));
  const response = await new OllamaProvider('m').complete({ messages: [{ role: 'user', content: 'x' }] });
  assert.deepEqual(response.usage, { inputTokens: null, outputTokens: null, totalTokens: null, usageAvailable: false });
});

test('Ollama: 429 es recuperable y respeta Retry-After', async () => {
  mockFetch(() => jsonResponse({ error: 'lento' }, 429, { 'retry-after': '2' }));
  await assert.rejects(
    () => new OllamaProvider('m').complete({ messages: [{ role: 'user', content: 'x' }] }),
    (error: AiProviderError) => {
      assert.equal(error.code, 'RATE_LIMIT');
      assert.equal(error.retryable, true);
      assert.equal(error.retryAfterMs, 2000);
      assert.equal(error.status, 429);
      return true;
    },
  );
});

test('Ollama: 401 es definitivo (no reintentable)', async () => {
  mockFetch(() => jsonResponse({ error: 'auth' }, 401));
  await assert.rejects(
    () => new OllamaProvider('m').complete({ messages: [{ role: 'user', content: 'x' }] }),
    (error: AiProviderError) => error.code === 'AUTH' && error.retryable === false,
  );
});

test('Ollama: 500 es recuperable', async () => {
  mockFetch(() => jsonResponse({}, 500));
  await assert.rejects(
    () => new OllamaProvider('m').complete({ messages: [{ role: 'user', content: 'x' }] }),
    (error: AiProviderError) => error.code === 'SERVER' && error.retryable === true,
  );
});

test('Ollama: si no está en ejecución, error de red recuperable', async () => {
  mockFetch(() => Promise.reject(new TypeError('fetch failed')));
  await assert.rejects(
    () => new OllamaProvider('m').complete({ messages: [{ role: 'user', content: 'x' }] }),
    (error: AiProviderError) => error.code === 'NETWORK' && error.retryable === true && /Ollama/.test(error.message),
  );
});

test('Ollama: respuesta no JSON → INVALID_RESPONSE no reintentable', async () => {
  mockFetch(() => new Response('no json', { status: 200 }));
  await assert.rejects(
    () => new OllamaProvider('m').complete({ messages: [{ role: 'user', content: 'x' }] }),
    (error: AiProviderError) => error.code === 'INVALID_RESPONSE' && error.retryable === false,
  );
});

test('parseRetryAfter admite segundos y fecha HTTP', () => {
  assert.equal(parseRetryAfter('2'), 2000);
  assert.equal(parseRetryAfter(null), null);
  assert.equal(parseRetryAfter('no-es-numero'), null);
  const now = Date.parse('2026-01-01T00:00:00Z');
  assert.equal(parseRetryAfter('Thu, 01 Jan 2026 00:00:05 GMT', now), 5000);
});
