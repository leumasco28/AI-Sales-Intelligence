import type { AiProvider, CompletionRequest, CompletionResponse, CompletionUsage } from '../providers/types.js';

/** Métricas de una llamada, sin prompt ni claves. */
export interface CallMetrics {
  provider: string;
  model: string;
  usage: CompletionUsage;
  durationMs: number;
  ok: boolean;
  errorCode?: string;
}

export interface MeteringOptions {
  /** Recibe las métricas de cada llamada (persistencia inyectada por el llamador). */
  onCall: (metrics: CallMetrics) => void | Promise<void>;
  /** Reloj inyectable para pruebas. */
  now?: () => number;
}

/**
 * Decorador que mide cada llamada y la reporta al llamador.
 * No altera la respuesta ni inventa métricas: si el proveedor no las aporta,
 * se conservan como null.
 */
export function withMetering(provider: AiProvider, options: MeteringOptions): AiProvider {
  const now = options.now ?? Date.now;

  return {
    id: provider.id,
    model: provider.model,
    async complete(request: CompletionRequest): Promise<CompletionResponse> {
      const started = now();
      try {
        const response = await provider.complete(request);
        await options.onCall({
          provider: response.provider,
          model: response.model,
          usage: response.usage,
          durationMs: now() - started,
          ok: true,
        });
        return response;
      } catch (error) {
        const code =
          error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : 'UNKNOWN';
        await options.onCall({
          provider: provider.id,
          model: provider.model,
          usage: {
            inputTokens: null,
            outputTokens: null,
            totalTokens: null,
            usageAvailable: false,
          },
          durationMs: now() - started,
          ok: false,
          errorCode: code,
        });
        throw error;
      }
    },
  };
}
