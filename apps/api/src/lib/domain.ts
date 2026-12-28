/**
 * Normaliza un dominio para deduplicación:
 * minúsculas, sin protocolo, sin "www.", sin ruta, query, puerto ni punto final.
 * Devuelve null cuando no queda un dominio utilizable.
 */
export function normalizeDomain(input: string | null | undefined): string | null {
  if (!input) return null;

  let value = input.trim().toLowerCase();
  if (value.length === 0) return null;

  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  value = value.split(/[/?#]/)[0] ?? '';
  value = value.replace(/^www\./, '');
  value = value.replace(/:\d+$/, '');
  value = value.replace(/\.$/, '');

  return value.length > 0 ? value : null;
}
