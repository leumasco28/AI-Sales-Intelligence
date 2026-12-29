/**
 * Validación de URLs y direcciones para el Web Fetcher (Sprint 04).
 *
 * Módulo PURO: no hace red ni DNS. El fetcher le inyecta la resolución real para
 * poder probar cada caso de forma determinista.
 *
 * Regla de oro: si cualquier dirección resuelta (A o AAAA) está en un rango
 * prohibido, la petición se bloquea. Una dirección IPv4 mapeada en IPv6 se
 * evalúa por su IPv4 embebida.
 */

export type BlockReason =
  | 'INVALID_URL'
  | 'BLOCKED_SCHEME'
  | 'BLOCKED_CREDENTIALS'
  | 'BLOCKED_PORT'
  | 'BLOCKED_HOSTNAME'
  | 'BLOCKED_PRIVATE_IP'
  | 'BLOCKED_REDIRECT'
  | 'BLOCKED_CONTENT_TYPE'
  | 'BLOCKED_SIZE'
  | 'BLOCKED_ROBOTS';

export interface UrlCheck {
  ok: boolean;
  reason?: BlockReason;
  detail?: string;
  normalized?: string;
}

export const ALLOWED_PORTS = new Map<string, number[]>([
  ['http:', [80]],
  ['https:', [443, 80]],
]);

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
  'kubernetes.default',
]);

/** Convierte una IPv4 textual en entero de 32 bits (o null si no es válida). */
export function parseIpv4(address: string): number | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8) | octet;
  }
  return value >>> 0;
}

const inRange = (value: number, base: string, prefix: number): boolean => {
  const baseValue = parseIpv4(base);
  if (baseValue === null) return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (value & mask) === (baseValue & mask);
};

/**
 * Rangos IPv4 prohibidos (privados, locales, reservados y especiales).
 * Incluye metadatos cloud (169.254/16) y CGNAT.
 */
export const BLOCKED_IPV4_RANGES: Array<{ cidr: string; base: string; prefix: number; label: string }> = [
  { cidr: '0.0.0.0/8', base: '0.0.0.0', prefix: 8, label: 'red cero / no enrutable' },
  { cidr: '10.0.0.0/8', base: '10.0.0.0', prefix: 8, label: 'privada' },
  { cidr: '100.64.0.0/10', base: '100.64.0.0', prefix: 10, label: 'CGNAT' },
  { cidr: '127.0.0.0/8', base: '127.0.0.0', prefix: 8, label: 'loopback' },
  { cidr: '169.254.0.0/16', base: '169.254.0.0', prefix: 16, label: 'link-local / metadatos cloud' },
  { cidr: '172.16.0.0/12', base: '172.16.0.0', prefix: 12, label: 'privada' },
  { cidr: '192.0.0.0/24', base: '192.0.0.0', prefix: 24, label: 'asignación especial' },
  { cidr: '192.0.2.0/24', base: '192.0.2.0', prefix: 24, label: 'documentación' },
  { cidr: '192.88.99.0/24', base: '192.88.99.0', prefix: 24, label: 'relay IPv6' },
  { cidr: '192.168.0.0/16', base: '192.168.0.0', prefix: 16, label: 'privada' },
  { cidr: '198.18.0.0/15', base: '198.18.0.0', prefix: 15, label: 'benchmarking' },
  { cidr: '198.51.100.0/24', base: '198.51.100.0', prefix: 24, label: 'documentación' },
  { cidr: '203.0.113.0/24', base: '203.0.113.0', prefix: 24, label: 'documentación' },
  { cidr: '224.0.0.0/4', base: '224.0.0.0', prefix: 4, label: 'multicast' },
  { cidr: '240.0.0.0/4', base: '240.0.0.0', prefix: 4, label: 'reservada' },
  { cidr: '255.255.255.255/32', base: '255.255.255.255', prefix: 32, label: 'broadcast' },
];

/** Resultado de evaluar una IPv4. */
export function checkIpv4(address: string): { blocked: boolean; reason?: string } {
  const value = parseIpv4(address);
  if (value === null) return { blocked: true, reason: 'IPv4 inválida' };
  for (const range of BLOCKED_IPV4_RANGES) {
    if (inRange(value, range.base, range.prefix)) return { blocked: true, reason: `${range.cidr} (${range.label})` };
  }
  return { blocked: false };
}

/** Expande una IPv6 textual a 8 hextetos (soporta `::` y IPv4 final). Devuelve null si es inválida. */
export function parseIpv6(address: string): number[] | null {
  let text = address.trim().toLowerCase();
  if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1);
  // Zona (fe80::1%eth0) fuera: no aporta identidad de red.
  const zone = text.indexOf('%');
  if (zone >= 0) text = text.slice(0, zone);
  if (!text.includes(':')) return null;

  const halves = text.split('::');
  if (halves.length > 2) return null;

  const toGroups = (part: string): number[] | null => {
    if (part === '') return [];
    const groups: number[] = [];
    const pieces = part.split(':');
    for (let index = 0; index < pieces.length; index += 1) {
      const piece = pieces[index] as string;
      if (piece.includes('.')) {
        // IPv4 embebida: solo puede ser el último componente.
        if (index !== pieces.length - 1) return null;
        const v4 = parseIpv4(piece);
        if (v4 === null) return null;
        groups.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(piece)) return null;
        groups.push(parseInt(piece, 16));
      }
    }
    return groups;
  };

  const head = toGroups(halves[0] ?? '');
  const tail = halves.length === 2 ? toGroups(halves[1] ?? '') : [];
  if (head === null || tail === null) return null;

  if (halves.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - tail.length;
  if (fill < 0) return null;
  return [...head, ...Array<number>(fill).fill(0), ...tail];
}

/** Rangos IPv6 prohibidos. */
const BLOCKED_IPV6_PREFIXES: Array<{ prefix: number[]; bits: number; label: string }> = [
  { prefix: [0, 0, 0, 0, 0, 0, 0, 0], bits: 128, label: ':: no especificada' },
  { prefix: [0, 0, 0, 0, 0, 0, 0, 1], bits: 128, label: '::1 loopback' },
  { prefix: [0xfc00, 0, 0, 0, 0, 0, 0, 0], bits: 7, label: 'fc00::/7 ULA' },
  { prefix: [0xfe80, 0, 0, 0, 0, 0, 0, 0], bits: 10, label: 'fe80::/10 link-local' },
  { prefix: [0xff00, 0, 0, 0, 0, 0, 0, 0], bits: 8, label: 'ff00::/8 multicast' },
  { prefix: [0x2002, 0, 0, 0, 0, 0, 0, 0], bits: 16, label: '2002::/16 6to4' },
  { prefix: [0x0100, 0, 0, 0, 0, 0, 0, 0], bits: 64, label: '100::/64 discard' },
  { prefix: [0x2001, 0x0db8, 0, 0, 0, 0, 0, 0], bits: 32, label: '2001:db8::/32 documentación' },
];

function matchesPrefix(groups: number[], prefix: number[], bits: number): boolean {
  let remaining = bits;
  for (let index = 0; index < 8 && remaining > 0; index += 1) {
    const take = Math.min(16, remaining);
    const mask = take === 16 ? 0xffff : (0xffff << (16 - take)) & 0xffff;
    if (((groups[index] ?? 0) & mask) !== ((prefix[index] ?? 0) & mask)) return false;
    remaining -= take;
  }
  return true;
}

/**
 * Evalúa una IPv6. Las IPv4 mapeadas (`::ffff:a.b.c.d`) y compatibles (`::a.b.c.d`)
 * se evalúan por su IPv4 embebida: nunca se tratan como IPv6 "pública".
 */
export function checkIpv6(address: string): { blocked: boolean; reason?: string } {
  const groups = parseIpv6(address);
  if (!groups) return { blocked: true, reason: 'IPv6 inválida' };

  const g6 = groups[6] ?? 0;
  const g7 = groups[7] ?? 0;
  const firstFiveZero = groups.slice(0, 5).every((group) => group === 0);
  const isMapped = firstFiveZero && groups[5] === 0xffff;
  const isCompat = firstFiveZero && groups[5] === 0 && (g6 !== 0 || g7 > 1);
  // NAT64: 64:ff9b::/96 lleva una IPv4 en los últimos 32 bits.
  const isNat64 = groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0);

  if (isMapped || isCompat || isNat64) {
    const embedded = `${(g6 >> 8) & 0xff}.${g6 & 0xff}.${(g7 >> 8) & 0xff}.${g7 & 0xff}`;
    const v4 = checkIpv4(embedded);
    return v4.blocked ? { blocked: true, reason: `IPv4 embebida ${embedded}: ${v4.reason}` } : { blocked: false };
  }

  // 6to4 (2002::/16) embebe la IPv4 en los hextetos 1 y 2.
  if (groups[0] === 0x2002) {
    const hi = groups[1] ?? 0;
    const lo = groups[2] ?? 0;
    const embedded = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return { blocked: true, reason: `6to4 hacia ${embedded}` };
  }

  for (const range of BLOCKED_IPV6_PREFIXES) {
    if (matchesPrefix(groups, range.prefix, range.bits)) return { blocked: true, reason: range.label };
  }
  return { blocked: false };
}

/** Evalúa cualquier dirección (v4 o v6, con o sin corchetes). */
export function checkIp(address: string): { blocked: boolean; reason?: string } {
  const clean = address.trim();
  return clean.includes(':') ? checkIpv6(clean) : checkIpv4(clean);
}

/**
 * Valida una URL antes de resolverla: esquema, credenciales, puerto y host.
 * No sustituye a la comprobación de las IPs resueltas.
 *
 * `allowedPorts` permite restringir aún más (por defecto solo 80/443).
 * Solo las pruebas contra un servidor local usan un puerto distinto.
 */
export function validateUrl(input: string, options: { allowedPorts?: number[] } = {}): UrlCheck {
  if (typeof input !== 'string' || input.trim().length === 0 || input.length > 2000) {
    return { ok: false, reason: 'INVALID_URL', detail: 'longitud inválida' };
  }

  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { ok: false, reason: 'INVALID_URL', detail: 'no es una URL válida' };
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'BLOCKED_SCHEME', detail: url.protocol };
  }
  if (url.username || url.password) {
    return { ok: false, reason: 'BLOCKED_CREDENTIALS' };
  }

  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  const allowed = options.allowedPorts ?? ALLOWED_PORTS.get(url.protocol) ?? [];
  if (!allowed.includes(port)) {
    return { ok: false, reason: 'BLOCKED_PORT', detail: String(port) };
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return { ok: false, reason: 'INVALID_URL', detail: 'sin host' };
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, reason: 'BLOCKED_HOSTNAME', detail: host };
  }

  // Un literal IP se valida directamente.
  if (host.startsWith('[') || host.includes(':')) {
    const check = checkIpv6(host);
    if (check.blocked) return { ok: false, reason: 'BLOCKED_PRIVATE_IP', detail: check.reason };
  } else if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const check = checkIpv4(host);
    if (check.blocked) return { ok: false, reason: 'BLOCKED_PRIVATE_IP', detail: check.reason };
  }

  return { ok: true, normalized: `${url.protocol}//${url.host}${url.pathname === '/' ? '' : url.pathname}${url.search}` };
}

export interface ResolutionCheck {
  ok: boolean;
  reason?: BlockReason;
  detail?: string;
  allowedIp?: string;
}

/**
 * Valida las direcciones resueltas (DNS) y elige una a la que conectarse.
 * Todas deben ser públicas: si una sola es privada, se bloquea (evita rebinding
 * hacia direcciones internas aunque otras resoluciones sean públicas).
 */
export function validateResolvedAddresses(
  addresses: string[],
  addressPolicy: (address: string) => { blocked: boolean; reason?: string } = checkIp,
): ResolutionCheck {
  if (addresses.length === 0) {
    return { ok: false, reason: 'BLOCKED_PRIVATE_IP', detail: 'sin direcciones resueltas' };
  }
  for (const address of addresses) {
    const check = addressPolicy(address);
    if (check.blocked) {
      return { ok: false, reason: 'BLOCKED_PRIVATE_IP', detail: `${address}: ${check.reason}` };
    }
  }
  return { ok: true, allowedIp: addresses[0] };
}

/** ¿Es una redirección aceptable? Solo http(s), sin bajar de https a http. */
export function validateRedirect(from: string, to: string, options: { allowedPorts?: number[] } = {}): UrlCheck {
  const target = validateUrl(to, options);
  if (!target.ok) return target;

  const fromProtocol = new URL(from).protocol;
  const toProtocol = new URL(to).protocol;
  if (fromProtocol === 'https:' && toProtocol === 'http:') {
    return { ok: false, reason: 'BLOCKED_REDIRECT', detail: 'no se permite bajar de https a http' };
  }
  return target;
}
