import { AiProviderError } from '../errors.js';
import type { AiProvider, CompletionRequest, CompletionResponse } from '../providers/types.js';

export interface RetryOptions {
  /** Número máximo de intentos (incluido el primero). Por defecto 3. */
  maxAttempts?: number;
  /** Espera base en ms; crece exponencialmente. Por defecto 1000. */
  baseDelayMs?: number;
  /** Tope de la espera. Por defecto 30 000 ms. */
  maxDelayMs?: number;
  /**
   * Jitter: fracción aleatoria (0-1) sobre la espera calculada.
   * Con 1 se usa full jitter; por defecto 0.25.
   */
  jitter?: number;
  /** Inyectable para pruebas (por defecto, setTimeout real). */
  sleep?: (ms: number) => Promise<void>;
  /** Inyectable para pruebas (por defecto, Math.random). */
  random?: () => number;
  /** Callback de observación de cada intento fallido (sin datos sensibles). */
  onRetry?: (info: { attempt: number; code: string; delayMs: number }) => void;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Decide si un error merece otro intento.
 * Solo se reintentan errores de proveedor marcados como recuperables;
 * los errores de validación (salida inválida, según el contrato Zod) nunca se reintentan aquí.
 */
export function isRetryable(error: unknown): error is AiProviderError {
  return error instanceof AiProviderError && error.retryable;
}

/** Espera para el intento `attempt` (1-based): exponencial, con tope y jitter. */
export function computeDelay(attempt: number, options: RetryOptions = {}, retryAfterMs: number | null = null): number {
  const base = options.baseDelayMs ?? 1000;
  const max = options.maxDelayMs ?? 30_000;
  const jitter = options.jitter ?? 0.25;
  const random = options.random ?? Math.random;

  if (retryAfterMs !== null && retryAfterMs > 0) return Math.min(retryAfterMs, max);

  const exponential = Math.min(base * 2 ** (attempt - 1), max);
  const spread = exponential * jitter * random();
  return Math.round(Math.min(exponential + spread, max));
}

/**
 * Envuelve un proveedor con reintentos y backoff exponencial con jitter.
 * Respeta Retry-After cuando el proveedor lo indica.
 */
export function withRetry(provider: AiProvider, options: RetryOptions = {}): AiProvider {
  const maxAttempts = options.maxAttempts ?? 3;
  const sleep = options.sleep ?? defaultSleep;

  return {
    id: provider.id,
    model: provider.model,
    async complete(request: CompletionRequest): Promise<CompletionResponse> {
      let lastError: unknown;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          return await provider.complete(request);
        } catch (error) {
          lastError = error;
          if (!isRetryable(error) || attempt === maxAttempts) break;

          const delayMs = computeDelay(attempt, options, error.retryAfterMs);
          options.onRetry?.({ attempt, code: error.code, delayMs });
          await sleep(delayMs);
        }
      }
      throw lastError;
    },
  };
}
