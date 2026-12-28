import type { z } from 'zod';
import { AiValidationError } from '../errors.js';

/**
 * Extrae y valida JSON de una respuesta de modelo.
 * Acepta JSON puro o envuelto en un bloque ```json ... ```.
 */
export function parseAiJson<S extends z.ZodTypeAny>(schema: S, raw: string): z.infer<S> {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    throw new AiValidationError('La respuesta del modelo no es JSON válido');
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new AiValidationError('La respuesta del modelo no cumple el esquema esperado', result.error.flatten());
  }
  return result.data;
}
