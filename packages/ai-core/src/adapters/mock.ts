import type { AiProvider, CompletionRequest, CompletionResponse } from '../providers/types.js';

/**
 * Proveedor simulado: determinista y sin red. Permite desarrollar y probar
 * todo el flujo sin claves ni modelos instalados.
 */
export class MockProvider implements AiProvider {
  readonly id = 'mock';
  readonly model = 'mock-model';

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const lastUser = [...request.messages].reverse().find((message) => message.role === 'user');
    const prompt = lastUser?.content ?? '';

    const text =
      request.responseFormat === 'json'
        ? JSON.stringify({
            mock: true,
            summary: prompt.slice(0, 200),
            confidence: 0.5,
            items: [],
          })
        : `[respuesta simulada] ${prompt.slice(0, 300)}`;

    return {
      text,
      provider: this.id,
      model: this.model,
      usage: { inputTokens: null, outputTokens: null },
    };
  }
}
