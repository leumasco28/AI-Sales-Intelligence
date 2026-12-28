import {
  DEFAULT_FREELMAPI_BASE_URL,
  DEFAULT_FREELMAPI_MODEL,
  FreeLLMAPIProvider,
} from './adapters/freellmapi.js';
import { MockProvider } from './adapters/mock.js';
import { OllamaProvider } from './adapters/ollama.js';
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

export { MockProvider } from './adapters/mock.js';
export type { MockProviderOptions, MockScenario } from './adapters/mock.js';
export { OllamaProvider } from './adapters/ollama.js';
export { OpenRouterProvider } from './adapters/openrouter.js';
export {
  DEFAULT_FREELMAPI_BASE_URL,
  DEFAULT_FREELMAPI_MODEL,
  FreeLLMAPIProvider,
} from './adapters/freellmapi.js';
export { AiProviderError, AiValidationError } from './errors.js';
export { BASE_SYSTEM_PROMPT, wrapUntrustedContent } from './prompts/index.js';
export { parseAiJson } from './validation/index.js';

/** Fábrica: selecciona el proveedor según la configuración, sin acoplar la lógica comercial. */
export function createAiProvider(config: AiProviderConfig): AiProvider {
  switch (config.provider) {
    case 'ollama':
      return new OllamaProvider(config.model ?? 'llama3.1', config.baseUrl);
    case 'openrouter':
      if (!config.apiKey) {
        throw new Error('OpenRouter requiere una API key configurada');
      }
      return new OpenRouterProvider(config.model ?? 'openrouter/auto', config.apiKey, config.baseUrl);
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
