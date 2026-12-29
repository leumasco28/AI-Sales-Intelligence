import type { AiProvider, CompletionRequest, CompletionResponse } from '../providers/types.js';
import { withRetry, type RetryOptions } from '../resilience/retry-provider.js';
import { selectCandidates } from './catalog.js';
import type { AiTask, ModelCatalog, ModelEntry } from './types.js';

/**
 * Enrutado de modelos por tarea con fallback SOLO entre proveedores gratuitos.
 *
 * Garantías:
 * - Nunca se elige un modelo de pago de forma automática (el catálogo filtra `free`).
 * - Si no queda ningún proveedor gratuito disponible, se lanza un error controlado
 *   (`AiUnavailableError`) con el motivo y los intentos registrados.
 * - Protección ante bucles: no se repite un candidato y hay un máximo de intentos.
 * - Cada intento se registra (proveedor, modelo, resultado) sin claves ni prompts.
 */

export interface AttemptRecord {
  providerId: string;
  model: string;
  entryId: string;
  outcome: 'SUCCEEDED' | 'FAILED' | 'SKIPPED';
  errorCode?: string;
  errorMessage?: string;
  durationMs?: number;
}

/** No hay ningún proveedor gratuito que pueda atender la tarea. */
export class AiUnavailableError extends Error {
  constructor(
    public readonly task: AiTask,
    public readonly reason: string,
    public readonly attempts: AttemptRecord[] = [],
  ) {
    super(`Sin proveedor gratuito disponible para ${task}: ${reason}`);
    this.name = 'AiUnavailableError';
  }
}

export interface ModelRouterOptions {
  catalog: ModelCatalog;
  /** Construye el proveedor de una entrada (inyectable para pruebas). */
  createProvider: (entry: ModelEntry) => AiProvider;
  /** Política de reintentos POR proveedor. */
  retry?: RetryOptions;
  /** Máximo de proveedores distintos a intentar (protección ante bucles). */
  maxProviders?: number;
  /** Registro de intentos (auditoría, sin datos sensibles). */
  onAttempt?: (attempt: AttemptRecord) => void;
  /** Permite modelos de pago SOLO si se pasa explícitamente. Nunca por defecto. */
  allowPaid?: boolean;
}

export class ModelRouter {
  constructor(private readonly options: ModelRouterOptions) {}

  /** Proveedor con reintentos para un modelo concreto (sin fallback). */
  providerForEntry(entry: ModelEntry): AiProvider {
    const base = this.options.createProvider(entry);
    return withRetry(base, this.options.retry ?? {});
  }

  /**
   * Ejecuta una petición para la tarea indicada probando los candidatos en orden.
   * Devuelve la respuesta del primero que funcione.
   */
  async completeForTask(task: AiTask, request: CompletionRequest): Promise<CompletionResponse> {
    const candidates = selectCandidates(this.options.catalog, task, { allowPaid: this.options.allowPaid });
    if (candidates.length === 0) {
      throw new AiUnavailableError(task, 'el catálogo no tiene modelos disponibles para esta tarea');
    }

    const maxProviders = Math.max(1, this.options.maxProviders ?? 3);
    const attempts: AttemptRecord[] = [];
    const tried = new Set<string>();

    for (const entry of candidates.slice(0, maxProviders)) {
      // Protección ante bucles: nunca se repite una entrada.
      if (tried.has(entry.id)) continue;
      tried.add(entry.id);

      const started = Date.now();
      try {
        const provider = this.providerForEntry(entry);
        const response = await provider.complete(request);
        const attempt: AttemptRecord = {
          providerId: entry.providerId,
          model: entry.model,
          entryId: entry.id,
          outcome: 'SUCCEEDED',
          durationMs: Date.now() - started,
        };
        attempts.push(attempt);
        this.options.onAttempt?.(attempt);
        return response;
      } catch (error) {
        const attempt: AttemptRecord = {
          providerId: entry.providerId,
          model: entry.model,
          entryId: entry.id,
          outcome: 'FAILED',
          errorCode: error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : 'UNKNOWN',
          errorMessage: error instanceof Error ? error.message.slice(0, 300) : 'Error desconocido',
          durationMs: Date.now() - started,
        };
        attempts.push(attempt);
        this.options.onAttempt?.(attempt);
      }
    }

    const failed = attempts.map((attempt) => `${attempt.providerId}/${attempt.model}: ${attempt.errorCode ?? attempt.outcome}`);
    throw new AiUnavailableError(task, `fallaron todos los candidatos gratuitos (${failed.join('; ')})`, attempts);
  }
}
