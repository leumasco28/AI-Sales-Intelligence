/**
 * Utilidades puras de URL para research: no hacen red, solo clasifican texto.
 * Sirven para rechazar destinos locales, privados o de metadatos antes de
 * cualquier descarga (SSRF) y para no guardar URLs que no sean http(s).
 */

const LOCAL_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost', 'ip6-loopback']);

/** Rangos IPv4 bloqueados: loopback, privados, link-local (metadatos cloud) y CGNAT. */
const BLOCKED_IPV4_RANGES: ReadonlyArray<{ base: string; bits: number }> = [
  { base: '0.0.0.0', bits: 8 }, // "esta red"
  { base: '10.0.0.0', bits: 8 },
  { base: '100.64.0.0', bits: 10 }, // CGNAT
  { base: '127.0.0.0', bits: 8 }, // loopback
  { base: '169.254.0.0', bits: 16 }, // link-local / metadatos de instancia
  { base: '172.16.0.0', bits: 12 },
  { base: '192.168.0.0', bits: 16 },
];

/** Devuelve la URL solo si es http(s) válida; en cualquier otro caso, null. */
export function parseHttpUrl(raw: string): URL | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.hostname.length > 0 ? url : null;
  } catch {
    return null;
  }
}

export function isHttpUrl(raw: string): boolean {
  return parseHttpUrl(raw) !== null;
}

/**
 * true si la URL no es http(s) o apunta a un host local, privado o de metadatos.
 * Falla cerrado: lo que no se puede parsear se considera bloqueado.
 */
export function isBlockedUrl(raw: string): boolean {
  const url = parseHttpUrl(raw);
  if (!url) return true;
  return isBlockedHostname(url.hostname);
}

function isBlockedHostname(rawHostname: string): boolean {
  const hostname = rawHostname.trim().toLowerCase().replace(/\.$/, '');
  if (hostname.length === 0) return true;
  if (LOCAL_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost')) return true;
  if (hostname.startsWith('[') || hostname.includes(':')) return isBlockedIpv6(hostname);

  const address = ipv4ToInt(hostname);
  return address !== null && isBlockedIpv4(address);
}

function ipv4ToInt(hostname: string): number | null {
  const parts = hostname.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

function isBlockedIpv4(value: number): boolean {
  return BLOCKED_IPV4_RANGES.some(({ base, bits }) => {
    const baseValue = ipv4ToInt(base);
    if (baseValue === null) return false;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return ((value & mask) >>> 0) === ((baseValue & mask) >>> 0);
  });
}

function isBlockedIpv6(rawHostname: string): boolean {
  const hostname = rawHostname.replace(/^\[/, '').replace(/\]$/, '').toLowerCase();
  if (hostname === '::' || hostname === '::1') return true;

  // IPv4 embebida: ::ffff:127.0.0.1 o su forma hexadecimal ::ffff:7f00:1.
  const mappedPrefix = '::ffff:';
  if (hostname.startsWith(mappedPrefix)) {
    const rest = hostname.slice(mappedPrefix.length);
    const dotted = ipv4ToInt(rest);
    if (dotted !== null) return isBlockedIpv4(dotted);
    const [highText, lowText] = rest.split(':');
    const high = Number.parseInt(highText ?? '', 16);
    const low = Number.parseInt(lowText ?? '', 16);
    if (!Number.isNaN(high) && !Number.isNaN(low)) return isBlockedIpv4(((high << 16) | low) >>> 0);
  }

  const firstHextet = Number.parseInt(hostname.split(':')[0] ?? '', 16);
  if (!Number.isNaN(firstHextet)) {
    if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
    if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  }
  return false;
}
