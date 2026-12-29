import { lookup } from 'node:dns/promises';
import type { LookupFunction } from 'node:net';
import { checkIp, validateResolvedAddresses, type ResolutionCheck } from './ssrf.js';

/**
 * Resolución DNS con fijación de IP (anti DNS-rebinding).
 *
 * Secuencia:
 * 1. Se resuelven TODAS las direcciones A/AAAA del host.
 * 2. Se validan todas: si una es privada, se bloquea (ver ssrf.ts).
 * 3. Se devuelve la IP elegida, que el fetcher usará para conectar directamente
 *    sin volver a resolver (la opción `lookup` del agente devuelve siempre esa IP).
 *
 * Si un atacante cambia el DNS entre la validación y la conexión, la conexión
 * sigue yendo a la IP validada, no a la nueva.
 */

export type Resolver = (hostname: string) => Promise<string[]>;

/** Resolver real basado en `dns.lookup` (usa el resolver del sistema). */
export const systemResolver: Resolver = async (hostname) => {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => record.address);
};

export interface PinnedResolution extends ResolutionCheck {
  hostname: string;
  addresses: string[];
}

/** Resuelve y valida el host. Lanza si no hay ninguna dirección pública. */
export async function resolveAndPin(
  hostname: string,
  resolver: Resolver = systemResolver,
  addressPolicy: (address: string) => { blocked: boolean; reason?: string } = checkIp,
): Promise<PinnedResolution> {
  let addresses: string[];
  try {
    addresses = await resolver(hostname);
  } catch (error) {
    return {
      hostname,
      addresses: [],
      ok: false,
      reason: 'BLOCKED_PRIVATE_IP',
      detail: `no se pudo resolver ${hostname}: ${error instanceof Error ? error.message : 'error DNS'}`,
    };
  }

  const check = validateResolvedAddresses(addresses, addressPolicy);
  return { hostname, addresses, ...check };
}

/**
 * Crea la función `lookup` que se pasa al agente HTTP: siempre devuelve la IP fijada
 * para el hostname validado (y falla para cualquier otro host).
 */
export function createPinnedLookup(hostname: string, address: string): LookupFunction {
  const expected = hostname.toLowerCase();
  const family = address.includes(':') ? 6 : 4;

  return (requestedHost, options, callback) => {
    if (requestedHost.toLowerCase() !== expected) {
      callback(new Error(`Host no fijado: ${requestedHost}`), '', 0);
      return;
    }
    if (options && typeof options === 'object' && options.all) {
      callback(null, [{ address, family }]);
      return;
    }
    callback(null, address, family);
  };
}
