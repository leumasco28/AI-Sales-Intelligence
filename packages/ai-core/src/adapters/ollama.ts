import { AiProviderError } from '../errors.js';
import type { AiProvider, CompletionRequest, CompletionResponse } from '../providers/types.js';

interface OllamaChatResponse {
  model?: string;
  message?: { content?: string };
  prompt_eval_count?: number;
  eval_count?: number;
}

/** Proveedor local compatible con la API de Ollama (/api/chat). */
export class OllamaProvider implements AiProvider {
  readonly id = 'ollama';

  constructor(
    readonly model: string,
    private readonly baseUrl = 'http://localhost:11434',
  ) {}

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const response = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        messages: request.messages,
        stream: false,
        format: request.responseFormat === 'json' ? 'json' : undefined,
        options: {
          temperature: request.temperature,
          num_predict: request.maxTokens,
        },
      }),
    });

    if (!response.ok) {
      throw new AiProviderError(`Ollama respondió ${response.status}`, this.id);
    }

    const data = (await response.json()) as OllamaChatResponse;
    return {
      text: data.message?.content ?? '',
      provider: this.id,
      model: data.model ?? this.model,
      usage: {
        inputTokens: data.prompt_eval_count ?? null,
        outputTokens: data.eval_count ?? null,
      },
    };
  }
}
