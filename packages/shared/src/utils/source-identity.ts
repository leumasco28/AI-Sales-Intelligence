/**
 * Identidad de fuentes de investigación.
 *
 * Hay CUATRO conceptos distintos que no deben confundirse:
 *
 * 1. Unicidad técnica (`sourceKey`): clave de base de datos por prospecto
 *    (`@@unique([prospectId, sourceKey])`). Evita insertar dos veces EL MISMO texto
 *    de la misma procedencia. Es una clave técnica, no una afirmación semántica.
 *
 * 2. Normalización de URL (`normalizeSourceUrl`): transformación sintáctica
 *    (esquema y host en minúsculas, sin puerto por defecto, sin fragmento, sin
 *    barra final en la raíz). NO unifica `https://acme.com` con `https://www.acme.com/contacto`,
 *    ni reordena parámetros de query: son URLs distintas a nivel técnico.
 *
 * 3. Identidad lógica de la fuente: dos URLs pueden representar la misma fuente
 *    de negocio (el sitio de la misma empresa). Eso se resuelve por dominio del
 *    PROSPECTO (`buildDedupeKey`) y por deduplicación en memoria del lote
 *    (`(url, contentHash)`), nunca por la `sourceKey`.
 *
 * 4. Deduplicación de prospectos (`buildDedupeKey`): dominio normalizado o
 *    nombre + ciudad + país. Es la única capa que decide si dos hallazgos son
 *    de la misma empresa.
 *
 * Consecuencia: `sourceKey` igual ⇒ mismo texto de la misma procedencia;
 * `sourceKey` distinta NO implica empresas o fuentes distintas.
 */

export const SOURCE_KEY_MAX_LENGTH = 300;

/** Marcador para fuentes sin URL (notas manuales), que usan `note:<id>`. */
export const NOTE_SOURCE_PREFIX = 'note:';

/**
 * Normalización técnica de una URL http(s):
 * - esquema y host en minúsculas, sin puerto por defecto;
 * - sin fragmento (`#...`), que no identifica el recurso;
 * - barra final de la raíz eliminada;
 * - ruta y query se conservan tal cual (el orden de parámetros NO se reordena).
 *
 * Devuelve null si no es una URL http/https válida.
 */
export function normalizeSourceUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (trimmed.length === 0) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname) return null;

  const path = url.pathname === '/' ? '' : url.pathname;
  return `${url.protocol}//${url.host}${path}${url.search}`;
}

/**
 * Hash determinista no criptográfico (FNV-1a de 32 bits) para truncar claves largas.
 * Su único fin es evitar colisiones por truncamiento; no es una medida de seguridad.
 */
export function shortHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Clave técnica de una fuente:
 * - con URL: `<providerId>:<url normalizada>` (truncada con hash a 300 caracteres);
 * - sin URL: `note:<fallbackId>` (obligatorio para notas manuales).
 */
export function buildSourceKey(providerId: string, url: string | null | undefined, fallbackId?: string): string {
  const normalized = normalizeSourceUrl(url);

  if (!normalized) {
    if (!fallbackId) {
      throw new Error('Una fuente sin URL requiere un identificador (fallbackId) para su sourceKey');
    }
    return `${NOTE_SOURCE_PREFIX}${fallbackId}`.slice(0, SOURCE_KEY_MAX_LENGTH);
  }

  const key = `${providerId}:${normalized}`;
  if (key.length <= SOURCE_KEY_MAX_LENGTH) return key;

  const hash = shortHash(key);
  return `${key.slice(0, SOURCE_KEY_MAX_LENGTH - hash.length - 1)}:${hash}`;
}
