import { AiProviderError, classifyHttpStatus } from '../errors.js';
import { buildUsage, type AiProvider, type CompletionRequest, type CompletionResponse } from '../providers/types.js';
import { parseRetryAfter } from './ollama.js';

interface ChatCompletionResponse {
  model?: string;
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

export interface OpenAICompatibleOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Identidad del proveedor concreto (p. ej. 'groq', 'mistral', 'openrouter'). */
  providerId: string;
  timeoutMs?: number;
  /** Cabeceras adicionales requeridas por el proveedor (nunca se registran). */
  extraHeaders?: Record<string, string>;
}

/**
 * Proveedor alojado genérico con el formato de la API de chat completions de OpenAI.
 *
 * Sirve para cualquier servicio compatible (Groq, Mistral, Gemini por su endpoint
 * compatible, OpenRouter…) sin acoplar la lógica comercial: el proveedor concreto
 * se elige por configuración, no por código.
 *
 * No se habilita por sí solo: la fábrica exige la clave y el diseño obliga a
 * verificarlo con el benchmark antes de usarlo en el piloto.
 */
export class OpenAICompatibleProvider implements AiProvider {
  readonly id: string;
  readonly model: string;

  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly extraHeaders: Record<string, string>;

  constructor(options: OpenAICompatibleOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.id = options.providerId;
    this.timeoutMs = options.timeoutMs ?? 120_000;
    this.extraHeaders = options.extraHeaders ?? {};
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const controller = this.timeoutMs > 0 ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : undefined;

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
          ...this.extraHeaders,
        },
        signal: controller?.signal,
        body: JSON.stringify({
          model: this.model,
          messages: request.messages,
          temperature: request.temperature,
          max_tokens: request.maxTokens,
          response_format: request.responseFormat === 'json' ? { type: 'json_object' } : undefined,
        }),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new AiProviderError(`${this.id} no respondió en ${this.timeoutMs} ms`, this.id, {
          code: 'TIMEOUT',
          retryable: true,
          cause: error,
        });
      }
      throw new AiProviderError(`No se pudo conectar con ${this.id}`, this.id, {
        code: 'NETWORK',
        retryable: true,
        cause: error,
      });
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (!response.ok) {
      // Nunca se incluye la clave ni las cabeceras en el mensaje.
      throw new AiProviderError(`${this.id} respondió ${response.status}`, this.id, {
        code: classifyHttpStatus(response.status),
        status: response.status,
        retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
      });
    }

    let data: ChatCompletionResponse;
    try {
      data = (await response.json()) as ChatCompletionResponse;
    } catch (error) {
      throw new AiProviderError(`${this.id} devolvió una respuesta que no es JSON`, this.id, {
        code: 'INVALID_RESPONSE',
        cause: error,
      });
    }

    return {
      text: data.choices?.[0]?.message?.content ?? '',
      provider: this.id,
      model: data.model ?? this.model,
      usage: buildUsage(data.usage?.prompt_tokens ?? null, data.usage?.completion_tokens ?? null),
    };
  }
}
