import { AiProviderError } from '../errors.js';
import type { AiProvider, CompletionRequest, CompletionResponse } from '../providers/types.js';

/**
 * SUPUESTO: la API de FreeLLMAPI es compatible con la de OpenAI
 * (`POST {baseUrl}/chat/completions`, cuerpo `messages` + `model`, respuesta con
 * `choices[0].message.content` y `usage.prompt_tokens`/`completion_tokens`).
 * No se ha probado contra el servicio real; el endpoint exacto se desconoce y se
 * configura con `FREELMAPI_BASE_URL` (o el argumento `baseUrl`).
 */
export const DEFAULT_FREELMAPI_BASE_URL = 'https://api.freellmapi.com/v1';

/** Modelo por defecto: marcador de posición, el servicio decide los modelos disponibles. */
export const DEFAULT_FREELMAPI_MODEL = 'freellmapi-default';

interface FreeLLMAPIResponse {
  model?: string;
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

function trimTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, '');
}

/**
 * Proveedor FreeLLMAPI (API compatible con OpenAI).
 *
 * Tiene identidad propia (`id = 'freellmapi'`) para no colisionar con OpenRouter
 * aunque ambos compartan la misma forma de petición.
 */
export class FreeLLMAPIProvider implements AiProvider {
  readonly id = 'freellmapi';

  private readonly baseUrl: string;

  constructor(
    readonly model: string,
    private readonly apiKey: string,
    baseUrl: string = DEFAULT_FREELMAPI_BASE_URL,
  ) {
    this.baseUrl = trimTrailingSlashes(baseUrl);
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages: request.messages,
        temperature: request.temperature,
        max_tokens: request.maxTokens,
        // La API es compatible con OpenAI: `json_object` activa el modo JSON.
        response_format: request.responseFormat === 'json' ? { type: 'json_object' } : undefined,
      }),
    });

    if (!response.ok) {
      // Nunca se incluye la clave en el mensaje de error.
      throw new AiProviderError(`FreeLLMAPI respondió ${response.status}`, this.id);
    }

    const data = (await response.json()) as FreeLLMAPIResponse;
    return {
      text: data.choices?.[0]?.message?.content ?? '',
      provider: this.id,
      model: data.model ?? this.model,
      usage: {
        inputTokens: data.usage?.prompt_tokens ?? null,
        outputTokens: data.usage?.completion_tokens ?? null,
      },
    };
  }
}
