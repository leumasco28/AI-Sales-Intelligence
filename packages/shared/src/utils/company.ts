/**
 * Normalización de identidad empresarial compartida por API, agentes e integraciones.
 * Es la base de la deduplicación de prospectos.
 */

const LEGAL_SUFFIXES = [
  's.a.s',
  'sas',
  's.a',
  'sa',
  'ltda',
  'limitada',
  'inc',
  'llc',
  'corp',
  'corporation',
  'co',
  'cia',
  's.l',
  'sl',
  'gmbh',
  'bv',
  'plc',
] as const;

/** Quita acentos y pasa a minúsculas preservando el resto de caracteres. */
export function foldText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Forma válida de un nombre de host: etiquetas alfanuméricas separadas por puntos. */
const HOSTNAME_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * Normaliza un dominio: minúsculas, sin protocolo, sin "www.", sin ruta,
 * query, puerto ni punto final. Devuelve null si no queda un dominio utilizable
 * o si el resultado no tiene forma de nombre de host (p. ej. HTML o texto).
 */
export function normalizeDomain(input: string | null | undefined): string | null {
  if (!input) return null;

  let value = foldText(input.trim());
  if (value.length === 0) return null;

  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  value = value.split(/[/?#]/)[0] ?? '';
  value = value.replace(/^www\./, '');
  value = value.replace(/:\d+$/, '');
  value = value.replace(/\.$/, '');

  if (value.length === 0 || !HOSTNAME_PATTERN.test(value)) return null;
  return value;
}

/**
 * Normaliza el nombre de una empresa: sin acentos, minúsculas, sin puntuación,
 * sin sufijos societarios y con espacios colapsados.
 * `Distribuidora Andina S.A.S.` -> `distribuidora andina`
 */
export function normalizeCompanyName(input: string): string {
  // Los puntos se eliminan primero para que "S.A.S." quede como "sas" y sí coincida
  // con la lista de sufijos societarios.
  const cleaned = foldText(input)
    .replace(/\./g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let value = cleaned;
  let changed = true;
  while (changed) {
    changed = false;
    for (const suffix of LEGAL_SUFFIXES) {
      const pattern = new RegExp(`(?:^|\\s)${suffix.replace(/\./g, '\\.')}$`);
      const stripped = value.replace(pattern, '').trim();
      if (stripped !== value && stripped.length > 0) {
        value = stripped;
        changed = true;
      }
    }
  }

  // Nunca se vacía el nombre: si todo era sufijo, se conserva el texto original limpio.
  return value.length > 0 ? value : cleaned;
}

/**
 * Clave de deduplicación dentro de una organización (decisión aprobada en Sprint 02):
 *  - `domain:<dominio>` cuando hay dominio;
 *  - `name:<nombre>|<ciudad>|<país>` en su ausencia (las partes vacías se omiten).
 * Nunca fusiona por similitud aproximada: cada clave distinta es un prospecto distinto.
 */
export function buildDedupeKey(input: {
  companyName: string;
  domain?: string | null;
  city?: string | null;
  country?: string | null;
}): string {
  const domain = normalizeDomain(input.domain);
  if (domain) return `domain:${domain}`;

  const parts = [
    normalizeCompanyName(input.companyName),
    normalizeCompanyName(input.city ?? ''),
    normalizeCompanyName(input.country ?? ''),
  ].filter((part) => part.length > 0);

  return `name:${parts.join('|')}`;
}
