/**
 * Lectura de variables de entorno sin depender de `@types/node`
 * (el paquete ai-core no declara tipos de Node).
 */
export function readEnv(name: string): string | undefined {
  const runtime = globalThis as { process?: { env?: Record<string, string | undefined> } };
  return runtime.process?.env?.[name];
}
