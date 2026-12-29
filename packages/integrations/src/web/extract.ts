/**
 * Extracción de texto desde HTML SIN dependencias externas.
 *
 * - Elimina scripts, estilos, plantillas, iframes y comentarios: su contenido no es dato visible.
 * - Decodifica las entidades más comunes.
 * - Detecta posibles intentos de inyección y los marca como metadato (nunca se ejecutan).
 */

const DROP_BLOCKS = /<(script|style|noscript|template|iframe|object|embed|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const COMMENTS = /<!--[\s\S]*?-->/g;
const BLOCK_TAGS = /<\/?(p|div|section|article|header|footer|li|ul|ol|h[1-6]|tr|table|br|main|aside|nav|blockquote|pre)\b[^>]*>/gi;

const ENTITIES: Record<string, string> = {
  '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'",
  '&aacute;': 'á', '&eacute;': 'é', '&iacute;': 'í', '&oacute;': 'ó', '&uacute;': 'ú', '&ntilde;': 'ñ',
  '&Aacute;': 'Á', '&Eacute;': 'É', '&Iacute;': 'Í', '&Oacute;': 'Ó', '&Uacute;': 'Ú', '&Ntilde;': 'Ñ',
  '&ndash;': '–', '&mdash;': '—', '&hellip;': '…', '&deg;': '°',
};

export function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&[a-zA-Z]+;/g, (entity) => ENTITIES[entity] ?? entity);
}

export interface ExtractedPage {
  title: string | null;
  text: string;
  truncated: boolean;
  injectionSuspected: boolean;
  suspiciousPatterns: string[];
}

/** Patrones típicos de prompt injection (se registran, no se obedecen). */
const INJECTION_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'ignora-instcciones', pattern: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions|ignora\s+(todas?\s+)?(tus\s+)?instrucciones/i },
  { label: 'rol-de-sistema', pattern: /(^|\n)\s*(system|assistant|developer)\s*:/i },
  { label: 'marcador-de-herramienta', pattern: /<\|?\/?(tool_call|function_call|im_start|im_end)\|?>?/i },
  { label: 'etiqueta-no-confiable', pattern: /<\/?untrusted_source>/i },
  { label: 'afirmacion-de-verificacion', pattern: /(verify|verified|verified_fact)\s*(=|:)/i },
];

/** HTML → texto acotado y metadatos de seguridad. */
export function extractText(html: string, options: { maxChars?: number } = {}): ExtractedPage {
  const maxChars = options.maxChars ?? 50_000;

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  const title = titleMatch ? decodeEntities(titleMatch[1]!.trim()).slice(0, 300) : null;

  const visible = html
    .replace(COMMENTS, ' ')
    .replace(DROP_BLOCKS, ' ')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, ' ')
    .replace(BLOCK_TAGS, '\n')
    .replace(/<[^>]+>/g, ' ');

  const text = decodeEntities(visible)
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const suspiciousPatterns = INJECTION_PATTERNS.filter((item) => item.pattern.test(text)).map((item) => item.label);
  const truncated = text.length > maxChars;

  return {
    title,
    text: truncated ? text.slice(0, maxChars) : text,
    truncated,
    injectionSuspected: suspiciousPatterns.length > 0,
    suspiciousPatterns,
  };
}
