import { AiProviderError } from '../errors.js';
import type { AiProvider, CompletionRequest, CompletionResponse } from '../providers/types.js';

interface OpenRouterResponse {
  model?: string;
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/** Proveedor externo opcional vía OpenRouter (requiere clave configurada). */
export class OpenRouterProvider implements AiProvider {
  readonly id = 'openrouter';

  constructor(
    readonly model: string,
    private readonly apiKey: string,
    private readonly baseUrl = 'https://openrouter.ai/api/v1',
  ) {}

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
        // OpenRouter reenvía este campo a los modelos que soportan modo JSON.
        response_format: request.responseFormat === 'json' ? { type: 'json_object' } : undefined,
      }),
    });

    if (!response.ok) {
      throw new AiProviderError(`OpenRouter respondió ${response.status}`, this.id);
    }

    const data = (await response.json()) as OpenRouterResponse;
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
