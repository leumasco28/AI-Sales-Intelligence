import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import {
  DEFAULT_FREELMAPI_BASE_URL,
  FreeLLMAPIProvider,
} from '../src/adapters/freellmapi.js';
import { createAiProvider } from '../src/index.js';
import { AiProviderError } from '../src/errors.js';

interface CapturedCall {
  url: string;
  init: RequestInit | undefined;
}

const originalFetch = globalThis.fetch;
const calls: CapturedCall[] = [];

/** Reemplaza `fetch` por uno simulado: ningún test toca la red. */
function mockFetch(
  handler: (call: CapturedCall) => { status?: number; body?: unknown } = () => ({
    body: {
      model: 'served-model',
      choices: [{ message: { content: '{"ok":true}' } }],
      usage: { prompt_tokens: 11, completion_tokens: 7 },
    },
  }),
): void {
  calls.length = 0;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: CapturedCall = { url: String(input), init };
    calls.push(call);
    const result = handler(call);
    const status = result.status ?? 200;
    return new Response(JSON.stringify(result.body ?? {}), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.FREELMAPI_API_KEY;
  delete process.env.FREELMAPI_BASE_URL;
});

test('envía la petición a {baseUrl}/chat/completions con cabeceras correctas', async () => {
  mockFetch();
  const provider = new FreeLLMAPIProvider('model-x', 'secret-key', 'https://llm.example.test/v1/');

  await provider.complete({
    messages: [{ role: 'user', content: 'Hola' }],
    temperature: 0.2,
    maxTokens: 128,
    responseFormat: 'json',
  });

  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.ok(call);
  assert.equal(call.url, 'https://llm.example.test/v1/chat/completions');

  const headers = call.init?.headers as Record<string, string>;
  assert.equal(headers['Content-Type'], 'application/json');
  assert.equal(headers.Authorization, 'Bearer secret-key');

  const body = JSON.parse(String(call.init?.body)) as Record<string, unknown>;
  assert.equal(body.model, 'model-x');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'Hola' }]);
  assert.equal(body.temperature, 0.2);
  assert.equal(body.max_tokens, 128);
  assert.deepEqual(body.response_format, { type: 'json_object' });
});

test('sin responseFormat json no envía response_format', async () => {
  mockFetch();
  const provider = new FreeLLMAPIProvider('model-x', 'secret-key', 'https://llm.example.test/v1');

  await provider.complete({ messages: [{ role: 'user', content: 'Hola' }] });

  const body = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>;
  assert.equal(body.response_format, undefined);
});

test('parsea texto, modelo y uso de la respuesta', async () => {
  mockFetch();
  const provider = new FreeLLMAPIProvider('model-x', 'secret-key', 'https://llm.example.test/v1');

  const response = await provider.complete({ messages: [{ role: 'user', content: 'Hola' }] });

  assert.equal(response.text, '{"ok":true}');
  assert.equal(response.provider, 'freellmapi');
  assert.equal(response.model, 'served-model');
  assert.deepEqual(response.usage, {
    inputTokens: 11,
    outputTokens: 7,
    totalTokens: 18,
    usageAvailable: true,
  });
});

test('una respuesta no-ok lanza AiProviderError sin filtrar la clave', async () => {
  mockFetch(() => ({ status: 401, body: { error: 'unauthorized' } }));
  const provider = new FreeLLMAPIProvider('model-x', 'secret-key', 'https://llm.example.test/v1');

  await assert.rejects(
    provider.complete({ messages: [{ role: 'user', content: 'Hola' }] }),
    (error: unknown) =>
      error instanceof AiProviderError &&
      error.provider === 'freellmapi' &&
      !error.message.includes('secret-key'),
  );
});

test('createAiProvider lee FREELMAPI_BASE_URL y FREELMAPI_API_KEY del entorno', async () => {
  mockFetch();
  process.env.FREELMAPI_API_KEY = 'env-key';
  process.env.FREELMAPI_BASE_URL = 'https://env.example.test/v1';

  const provider = createAiProvider({ provider: 'freellmapi', model: 'env-model' });
  assert.equal(provider.id, 'freellmapi');

  await provider.complete({ messages: [{ role: 'user', content: 'Hola' }] });

  assert.equal(calls[0]?.url, 'https://env.example.test/v1/chat/completions');
  const headers = calls[0]?.init?.headers as Record<string, string>;
  assert.equal(headers.Authorization, 'Bearer env-key');
});

test('createAiProvider usa la URL base por defecto si no se configura', async () => {
  mockFetch();
  process.env.FREELMAPI_API_KEY = 'env-key';

  const provider = createAiProvider({ provider: 'freellmapi' });
  await provider.complete({ messages: [{ role: 'user', content: 'Hola' }] });

  assert.equal(calls[0]?.url, `${DEFAULT_FREELMAPI_BASE_URL}/chat/completions`);
});

test('createAiProvider exige la API key de FreeLLMAPI', () => {
  assert.throws(
    () => createAiProvider({ provider: 'freellmapi' }),
    /FREELMAPI_API_KEY/,
  );
});

test('OpenRouter y FreeLLMAPI coexisten con identidades distintas', () => {
  process.env.FREELMAPI_API_KEY = 'env-key';
  const free = createAiProvider({ provider: 'freellmapi' });
  const openrouter = createAiProvider({ provider: 'openrouter', apiKey: 'or-key' });

  assert.equal(free.id, 'freellmapi');
  assert.equal(openrouter.id, 'openrouter');
  assert.notEqual(free.id, openrouter.id);
});
