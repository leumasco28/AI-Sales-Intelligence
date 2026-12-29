/**
 * Errores del dominio de IA.
 *
 * Nunca incluyen claves, cabeceras de autorización ni cuerpos de petición:
 * solo el proveedor, un código y un mensaje acotado.
 */

export type AiErrorCode =
  | 'AUTH'
  | 'RATE_LIMIT'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'SERVER'
  | 'INVALID_RESPONSE'
  | 'NOT_CONFIGURED'
  | 'UNKNOWN';

export interface AiProviderErrorOptions {
  code?: AiErrorCode;
  /** true solo si repetir la llamada podría funcionar (429, 5xx, timeout, red). */
  retryable?: boolean;
  /** Milisegundos indicados por el servidor (cabecera Retry-After), si existen. */
  retryAfterMs?: number | null;
  /** Estado HTTP, si la llamada llegó a recibir respuesta. */
  status?: number | null;
  cause?: unknown;
}

/** Códigos que justifican reintentar. AUTH e INVALID_RESPONSE nunca se reintentan. */
const RETRYABLE_CODES: ReadonlySet<AiErrorCode> = new Set<AiErrorCode>(['RATE_LIMIT', 'TIMEOUT', 'NETWORK', 'SERVER']);

/** Clasifica un estado HTTP en un código de error. */
export function classifyHttpStatus(status: number): AiErrorCode {
  if (status === 401 || status === 403) return 'AUTH';
  if (status === 429) return 'RATE_LIMIT';
  if (status === 408) return 'TIMEOUT';
  if (status >= 500) return 'SERVER';
  return 'UNKNOWN';
}

/**
 * Error de proveedor de IA: conserva el proveedor sin exponer credenciales.
 * El constructor antiguo `(message, provider)` sigue siendo válido.
 */
export class AiProviderError extends Error {
  readonly code: AiErrorCode;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly status: number | null;

  constructor(
    message: string,
    public readonly provider: string,
    options: AiProviderErrorOptions = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AiProviderError';
    this.code = options.code ?? 'UNKNOWN';
    this.retryable = options.retryable ?? RETRYABLE_CODES.has(this.code);
    this.retryAfterMs = options.retryAfterMs ?? null;
    this.status = options.status ?? null;
  }
}

/** La salida del modelo no cumplió el esquema esperado. */
export class AiValidationError extends Error {
  constructor(
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AiValidationError';
  }
}
