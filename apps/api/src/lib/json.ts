import { Prisma } from '@ai-sales/database';

/**
 * Convierte un objeto JSON arbitrario (validado por Zod) al tipo de entrada JSON de Prisma.
 * El valor proviene de `request.body`, por lo que es serializable; se normaliza
 * mediante JSON para eliminar `undefined` y tipos no admitidos.
 */
export function toInputJson(value: Record<string, unknown> | undefined): Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/**
 * Semántica de PATCH para columnas JSON:
 *  - `undefined` (campo ausente): no se modifica;
 *  - `null`: se limpia la columna (`JsonNull`);
 *  - cualquier otro valor: se reemplaza completo.
 */
export function toJsonUpdate<T>(
  value: T | null | undefined,
): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.JsonNull;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/** Igual que `toInputJson`, pero admite `null` explícito para columnas JSON nullable. */
export function toNullableInputJson(
  value: Record<string, unknown> | null | undefined,
): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.JsonNull;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
