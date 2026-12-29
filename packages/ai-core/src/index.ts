import {
  DEFAULT_FREELMAPI_BASE_URL,
  DEFAULT_FREELMAPI_MODEL,
  FreeLLMAPIProvider,
} from './adapters/freellmapi.js';
import { MockProvider } from './adapters/mock.js';
import { DEFAULT_OLLAMA_BASE_URL, OllamaProvider } from './adapters/ollama.js';
import { OpenAICompatibleProvider } from './adapters/openai-compatible.js';
import { OpenRouterProvider } from './adapters/openrouter.js';
import { readEnv } from './env.js';
import type { AiProvider, AiProviderConfig } from './providers/types.js';

export type {
  AiProvider,
  AiProviderConfig,
  ChatMessage,
  CompletionRequest,
  CompletionResponse,
  CompletionUsage,
} from './providers/types.js';
export { buildUsage } from './providers/types.js';

export { MockProvider } from './adapters/mock.js';
export type { MockProviderOptions, MockScenario } from './adapters/mock.js';
export { DEFAULT_OLLAMA_BASE_URL, OllamaProvider, parseRetryAfter } from './adapters/ollama.js';
export type { OllamaProviderOptions } from './adapters/ollama.js';
export { OpenAICompatibleProvider } from './adapters/openai-compatible.js';
export type { OpenAICompatibleOptions } from './adapters/openai-compatible.js';
export { OpenRouterProvider } from './adapters/openrouter.js';
export {
  DEFAULT_FREELMAPI_BASE_URL,
  DEFAULT_FREELMAPI_MODEL,
  FreeLLMAPIProvider,
} from './adapters/freellmapi.js';
export { AiProviderError, AiValidationError, classifyHttpStatus } from './errors.js';
export type { AiErrorCode, AiProviderErrorOptions } from './errors.js';
export {
  computeDelay,
  isRetryable,
  withMetering,
  withRetry,
} from './resilience/index.js';
export type { CallMetrics, MeteringOptions, RetryOptions } from './resilience/index.js';
export { BASE_SYSTEM_PROMPT, wrapUntrustedContent } from './prompts/index.js';
export { parseAiJson } from './validation/index.js';
export * from './models/index.js';

/**
 * Fábrica: selecciona el proveedor según la configuración, sin acoplar la lógica comercial.
 * Los proveedores externos solo se crean si hay clave configurada; nunca por defecto.
 */
export function createAiProvider(config: AiProviderConfig): AiProvider {
  switch (config.provider) {
    case 'ollama':
      return new OllamaProvider(config.model ?? readEnv('OLLAMA_MODEL') ?? 'llama3.1', {
        baseUrl: config.baseUrl ?? readEnv('OLLAMA_BASE_URL') ?? DEFAULT_OLLAMA_BASE_URL,
        timeoutMs: Number(readEnv('AI_TIMEOUT_MS') ?? 120_000),
      });
    case 'openrouter':
      if (!config.apiKey) {
        throw new Error('OpenRouter requiere una API key configurada');
      }
      return new OpenRouterProvider(config.model ?? 'openrouter/auto', config.apiKey, config.baseUrl);
    case 'openai-compatible': {
      // Proveedor alojado intercambiable: se identifica por AI_PROVIDER_ID.
      const apiKey = config.apiKey ?? readEnv('HOSTED_AI_API_KEY');
      const baseUrl = config.baseUrl ?? readEnv('HOSTED_AI_BASE_URL');
      if (!apiKey || !baseUrl) {
        throw new Error('El proveedor alojado requiere HOSTED_AI_API_KEY y HOSTED_AI_BASE_URL');
      }
      return new OpenAICompatibleProvider({
        baseUrl,
        apiKey,
        model: config.model ?? readEnv('HOSTED_AI_MODEL') ?? 'default',
        providerId: readEnv('HOSTED_AI_PROVIDER_ID') ?? 'hosted',
        timeoutMs: Number(readEnv('AI_TIMEOUT_MS') ?? 120_000),
      });
    }
    case 'freellmapi': {
      // FreeLLMAPI se configura por entorno o por AiProviderConfig.
      const apiKey = config.apiKey ?? readEnv('FREELMAPI_API_KEY');
      if (!apiKey) {
        throw new Error('FreeLLMAPI requiere una API key (FREELMAPI_API_KEY)');
      }
      const baseUrl = config.baseUrl ?? readEnv('FREELMAPI_BASE_URL') ?? DEFAULT_FREELMAPI_BASE_URL;
      return new FreeLLMAPIProvider(config.model ?? DEFAULT_FREELMAPI_MODEL, apiKey, baseUrl);
    }
    case 'mock':
    default:
      return new MockProvider();
  }
}
