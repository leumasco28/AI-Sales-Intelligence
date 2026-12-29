import { AiProviderError, classifyHttpStatus } from '../errors.js';
import { buildUsage, type AiProvider, type CompletionRequest, type CompletionResponse } from '../providers/types.js';

interface OllamaChatResponse {
  model?: string;
  message?: { content?: string };
  prompt_eval_count?: number;
  eval_count?: number;
  done?: boolean;
}

export interface OllamaProviderOptions {
  baseUrl?: string;
  /** Tiempo máximo por llamada en milisegundos (0 = sin límite). */
  timeoutMs?: number;
  /** Tiempo que el modelo permanece cargado en memoria tras la llamada. */
  keepAlive?: string;
}

export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';

/**
 * Proveedor local compatible con la API de Ollama (`POST /api/chat`).
 * Con `format: 'json'` Ollama restringe la salida a JSON válido.
 */
export class OllamaProvider implements AiProvider {
  readonly id = 'ollama';

  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly keepAlive: string | undefined;

  constructor(
    readonly model: string,
    options: OllamaProviderOptions | string = {},
  ) {
    // Compatibilidad: el segundo argumento antes era la URL como string.
    const opts: OllamaProviderOptions = typeof options === 'string' ? { baseUrl: options } : options;
    this.baseUrl = (opts.baseUrl ?? DEFAULT_OLLAMA_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.keepAlive = opts.keepAlive;
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const controller = this.timeoutMs > 0 ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : undefined;

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller?.signal,
        body: JSON.stringify({
          model: this.model,
          messages: request.messages,
          stream: false,
          format: request.responseFormat === 'json' ? 'json' : undefined,
          keep_alive: this.keepAlive,
          options: {
            temperature: request.temperature,
            num_predict: request.maxTokens,
          },
        }),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new AiProviderError(`Ollama no respondió en ${this.timeoutMs} ms`, this.id, {
          code: 'TIMEOUT',
          retryable: true,
          cause: error,
        });
      }
      throw new AiProviderError('No se pudo conectar con Ollama (¿está en ejecución?)', this.id, {
        code: 'NETWORK',
        retryable: true,
        cause: error,
      });
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (!response.ok) {
      const code = classifyHttpStatus(response.status);
      throw new AiProviderError(`Ollama respondió ${response.status}`, this.id, {
        code,
        status: response.status,
        retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
      });
    }

    let data: OllamaChatResponse;
    try {
      data = (await response.json()) as OllamaChatResponse;
    } catch (error) {
      throw new AiProviderError('Ollama devolvió una respuesta que no es JSON', this.id, {
        code: 'INVALID_RESPONSE',
        cause: error,
      });
    }

    return {
      text: data.message?.content ?? '',
      provider: this.id,
      model: data.model ?? this.model,
      usage: buildUsage(data.prompt_eval_count ?? null, data.eval_count ?? null),
    };
  }
}

/** Lee Retry-After (segundos o fecha HTTP). Devuelve null si no es válido. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return null;
  return Math.max(0, date - now);
}
