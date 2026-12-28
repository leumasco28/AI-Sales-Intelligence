/** Error de proveedor de IA: conserva el proveedor sin exponer credenciales. */
export class AiProviderError extends Error {
  constructor(
    message: string,
    public readonly provider: string,
  ) {
    super(message);
    this.name = 'AiProviderError';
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
