import type { z } from 'zod';
import { ValidationError } from './errors.js';

/** Valida datos externos contra un esquema Zod o lanza ValidationError (422). */
export function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new ValidationError(result.error.flatten());
  }
  return result.data;
}
