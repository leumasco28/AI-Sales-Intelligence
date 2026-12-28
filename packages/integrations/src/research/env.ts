/**
 * Acceso mínimo a variables de entorno.
 * Este paquete no declara tipos de Node: solo necesita `process.env` en runtime,
 * así que se lee desde `globalThis` sin depender de @types/node.
 */
export function readEnv(name: string): string | undefined {
  const runtime = globalThis as unknown as {
    process?: { env?: Record<string, string | undefined> };
  };
  return runtime.process?.env?.[name];
}
