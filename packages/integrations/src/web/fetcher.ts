import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { IncomingMessage } from 'node:http';
import { createPinnedLookup, resolveAndPin, type Resolver } from './dns-guard.js';
import { checkIp, validateRedirect, validateUrl, type BlockReason } from './ssrf.js';

/**
 * Fetcher HTTP endurecido del Web Research Provider.
 *
 * Controles aplicados en cada petición (incluidas las redirecciones):
 * - Solo http(s), sin credenciales, puerto estándar y host no local.
 * - DNS resuelto y validado una vez; la conexión va a la IP fijada (anti-rebinding).
 * - Comprobación de la IP efectiva del socket tras conectar.
 * - TLS verificado con SNI del hostname original.
 * - Agente propio por petición: no hay proxy implícito ni sockets reutilizados.
 * - Redirecciones manuales, máximo `maxRedirects`, revalidadas una a una.
 * - Tiempo máximo, tamaño máximo DESCOMPRIMIDO y tipos de contenido permitidos.
 *
 * El fetcher NO decide si una URL es legal: el llamador consulta robots.txt y los
 * términos del sitio. robots.txt tampoco es una autorización legal.
 */

export const DEFAULT_ALLOWED_CONTENT_TYPES = ['text/html', 'text/plain', 'application/xhtml+xml'] as const;

export interface FetchLimits {
  maxRedirects?: number;
  maxBytes?: number;
  timeoutMs?: number;
  allowedContentTypes?: readonly string[];
  userAgent?: string;
  /** Puertos permitidos (por defecto 80/443). Solo las pruebas contra un servidor local usan otro. */
  allowedPorts?: number[];
  /**
   * Política de direcciones inyectable. Por defecto la estricta de ssrf.ts.
   * Solo las pruebas contra un servidor local inyectan una política que permite loopback;
   * el código de producción nunca la cambia.
   */
  addressPolicy?: (address: string) => { blocked: boolean; reason?: string };
}

export const DEFAULT_FETCH_LIMITS: Required<FetchLimits> = {
  maxRedirects: 5,
  maxBytes: 2 * 1024 * 1024,
  timeoutMs: 20_000,
  allowedContentTypes: DEFAULT_ALLOWED_CONTENT_TYPES,
  userAgent: 'AISalesIntelligence/1.0 (+research; contacto: dev@ai-sales.local)',
  allowedPorts: [80, 443],
  // La política estricta es el comportamiento por defecto (se aplica si no se pasa otra).
  addressPolicy: checkIp,
};

export interface FetchResult {
  ok: boolean;
  url: string;
  finalUrl: string | null;
  status: number | null;
  contentType: string | null;
  bytes: number;
  body: string | null;
  redirects: string[];
  reason?: BlockReason | 'HTTP_ERROR' | 'TIMEOUT' | 'NETWORK' | 'TOO_MANY_REDIRECTS';
  detail?: string;
  resolvedIp?: string;
}

interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
  truncated: boolean;
  remoteAddress?: string;
}

function headerValue(headers: RawResponse['headers'], name: string): string | null {
  const value = headers[name];
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

/** Elige el decodificador según Content-Encoding. */
function decoderFor(encoding: string | null) {
  switch ((encoding ?? '').toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return createGunzip();
    case 'deflate':
      return createInflate();
    case 'br':
      return createBrotliDecompress();
    default:
      return null;
  }
}

/**
 * Petición HTTP simple con IP fijada. No sigue redirecciones.
 * El tamaño se cuenta sobre el cuerpo DESCOMPRIMIDO.
 */
async function requestOnce(
  url: URL,
  address: string,
  limits: Required<FetchLimits>,
): Promise<RawResponse> {
  const isHttps = url.protocol === 'https:';
  const request = isHttps ? httpsRequest : httpRequest;
  const lookup = createPinnedLookup(url.hostname, address);

  return new Promise<RawResponse>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };

    const req = request(
      {
        protocol: url.protocol,
        hostname: url.hostname, // SNI y cabecera Host con el nombre original
        port: url.port || (isHttps ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        // Sin proxy implícito ni reutilización de sockets.
        agent: false,
        lookup,
        headers: {
          Host: url.host,
          'User-Agent': limits.userAgent,
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
          'Accept-Encoding': 'gzip, deflate, br',
        },
      },
      (response: IncomingMessage) => {
        const headers = response.headers as RawResponse['headers'];
        const decoder = decoderFor(headerValue(headers, 'content-encoding'));
        const stream = decoder ? response.pipe(decoder) : response;

        const chunks: Buffer[] = [];
        let bytes = 0;
        let truncated = false;

        stream.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > limits.maxBytes) {
            truncated = true;
            response.destroy();
            req.destroy();
            finish(() =>
              resolve({
                status: response.statusCode ?? 0,
                headers,
                body: Buffer.concat(chunks).subarray(0, limits.maxBytes),
                truncated,
                remoteAddress: response.socket.remoteAddress ?? undefined,
              }),
            );
            return;
          }
          chunks.push(chunk);
        });

        stream.on('end', () =>
          finish(() =>
            resolve({
              status: response.statusCode ?? 0,
              headers,
              body: Buffer.concat(chunks),
              truncated,
              remoteAddress: response.socket.remoteAddress ?? undefined,
            }),
          ),
        );
        stream.on('error', (error: Error) => finish(() => reject(error)));
      },
    );

    req.setTimeout(limits.timeoutMs, () => {
      req.destroy(new Error('TIMEOUT'));
    });

    req.on('socket', (socket) => {
      socket.once('connect', () => {
        // Verificación de la IP efectiva: debe ser la fijada.
        const remote = socket.remoteAddress ?? '';
        const normalized = remote.startsWith('::ffff:') ? remote.slice(7) : remote;
        if (normalized !== address) {
          req.destroy(new Error(`IP efectiva distinta (${normalized} ≠ ${address})`));
        }
      });
    });

    req.on('error', (error: Error) => finish(() => reject(error)));
    req.end();
  });
}

/**
 * Descarga una URL siguiendo redirecciones de forma manual y segura.
 * `resolver` es inyectable para probar DNS-rebinding sin red real.
 */
export async function safeFetch(
  input: string,
  options: FetchLimits & { resolver?: Resolver } = {},
): Promise<FetchResult> {
  const limits: Required<FetchLimits> = { ...DEFAULT_FETCH_LIMITS, ...options };
  const redirects: string[] = [];

  const initial = validateUrl(input, { allowedPorts: options.allowedPorts });
  if (!initial.ok || !initial.normalized) {
    return { ok: false, url: input, finalUrl: null, status: null, contentType: null, bytes: 0, body: null, redirects, reason: initial.reason, detail: initial.detail };
  }

  let current = initial.normalized;

  for (let hop = 0; hop <= limits.maxRedirects; hop += 1) {
    const url = new URL(current);
    const resolution = await resolveAndPin(url.hostname, options.resolver, options.addressPolicy);
    if (!resolution.ok || !resolution.allowedIp) {
      return { ok: false, url: input, finalUrl: current, status: null, contentType: null, bytes: 0, body: null, redirects, reason: resolution.reason ?? 'BLOCKED_PRIVATE_IP', detail: resolution.detail };
    }

    let raw: RawResponse;
    try {
      raw = await requestOnce(url, resolution.allowedIp, limits);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'error de red';
      return {
        ok: false, url: input, finalUrl: current, status: null, contentType: null, bytes: 0, body: null, redirects,
        reason: message === 'TIMEOUT' ? 'TIMEOUT' : /IP efectiva/.test(message) ? 'BLOCKED_PRIVATE_IP' : 'NETWORK',
        detail: message,
        resolvedIp: resolution.allowedIp,
      };
    }

    // Redirecciones: se revalida el destino completo antes de seguir.
    if ([301, 302, 303, 307, 308].includes(raw.status)) {
      const location = headerValue(raw.headers, 'location');
      if (!location) {
        return { ok: false, url: input, finalUrl: current, status: raw.status, contentType: null, bytes: 0, body: null, redirects, reason: 'HTTP_ERROR', detail: 'redirección sin Location' };
      }
      const target = new URL(location, current).toString();
      // Se registra el destino intentado aunque sea bloqueado: es un fallo de seguridad auditable.
      redirects.push(target);
      const redirectCheck = validateRedirect(current, target, { allowedPorts: options.allowedPorts });
      if (!redirectCheck.ok) {
        return { ok: false, url: input, finalUrl: current, status: raw.status, contentType: null, bytes: 0, body: null, redirects, reason: redirectCheck.reason ?? 'BLOCKED_REDIRECT', detail: redirectCheck.detail };
      }
      // Detección de bucles.
      if (redirects.filter((item) => item === target).length > 1 || target === current) {
        return { ok: false, url: input, finalUrl: current, status: raw.status, contentType: null, bytes: 0, body: null, redirects, reason: 'BLOCKED_REDIRECT', detail: 'bucle de redirección' };
      }
      current = target;
      continue;
    }

    const contentType = (headerValue(raw.headers, 'content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? null;
    if (!contentType || !limits.allowedContentTypes.includes(contentType)) {
      return {
        ok: false, url: input, finalUrl: current, status: raw.status, contentType, bytes: raw.body.length, body: null, redirects,
        reason: 'BLOCKED_CONTENT_TYPE', detail: contentType ?? 'sin content-type',
      };
    }

    if (raw.truncated) {
      return {
        ok: false, url: input, finalUrl: current, status: raw.status, contentType, bytes: raw.body.length, body: null, redirects,
        reason: 'BLOCKED_SIZE', detail: `supera ${limits.maxBytes} bytes`,
      };
    }

    if (raw.status >= 400) {
      return { ok: false, url: input, finalUrl: current, status: raw.status, contentType, bytes: raw.body.length, body: null, redirects, reason: 'HTTP_ERROR', detail: `HTTP ${raw.status}` };
    }

    return {
      ok: true, url: input, finalUrl: current, status: raw.status, contentType, bytes: raw.body.length,
      body: raw.body.toString('utf8'), redirects, resolvedIp: resolution.allowedIp,
    };
  }

  return { ok: false, url: input, finalUrl: current, status: null, contentType: null, bytes: 0, body: null, redirects, reason: 'TOO_MANY_REDIRECTS' };
}
