import { createHash } from 'node:crypto';

/** Serialización determinista: claves ordenadas de forma recursiva. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`;
}

/** Hash SHA-256 del contenido canónico (para aprobaciones inmutables). */
export function hashContent(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}
