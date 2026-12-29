#!/usr/bin/env tsx
/**
 * Benchmark de IA (Sprint 04, Fase 0).
 *
 * Uso:
 *   pnpm --filter @ai-sales/agents benchmark:mock
 *   pnpm --filter @ai-sales/agents benchmark:ollama [modelo]
 *   pnpm --filter @ai-sales/agents benchmark:hosted   (solo si hay credenciales configuradas)
 *
 * Nunca habilita un proveedor por sí mismo: usa la configuración del entorno.
 * Los resultados se guardan en benchmark/results/<proveedor>-<fecha>.json.
 */
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  AiUnavailableError,
  ModelRouter,
  MockProvider,
  createAiProvider,
  loadCatalogFromText,
  type ModelEntry,
} from '@ai-sales/ai-core';
import { runBenchmark, saveBenchmarkResult } from './run.js';

const target = process.argv[2] ?? 'mock';
const model = process.argv[3];

/** Construye el proveedor de una entrada del catálogo SIN permitir modelos de pago. */
function createProviderForEntry(entry: ModelEntry) {
  switch (entry.providerId) {
    case 'openrouter':
      return createAiProvider({ provider: 'openrouter', model: entry.model });
    case 'freellmapi':
      return createAiProvider({ provider: 'freellmapi', model: entry.model });
    case 'mock':
      return new MockProvider({ scenario: 'normal' });
  }
}

async function buildProvider() {
  if (target === 'mock') return new MockProvider({ scenario: 'normal' });

  // Sin credenciales no se ejecuta nada: nunca se simulan resultados.
  const configured =
    target === 'openrouter'
      ? Boolean(process.env.OPENROUTER_API_KEY)
      : target === 'freellmapi'
        ? Boolean(process.env.FREELMAPI_API_KEY)
        : false;
  if (!configured) {
    console.error(
      `Proveedor "${target}" no disponible: falta su API key en el entorno.\n` +
        'Configúrala en .env (ignorado por Git) y vuelve a intentarlo. No se ejecuta el benchmark sin credenciales.',
    );
    process.exit(2);
  }

  // Catálogo configurable: solo se usan modelos marcados como gratuitos.
  const catalogPath = resolve(process.cwd(), '../../config/ai-models.json');
  const catalog = loadCatalogFromText(await readFile(catalogPath, 'utf8'));
  const router = new ModelRouter({
    catalog,
    createProvider: createProviderForEntry,
    retry: { maxAttempts: 2, sleep: async (ms) => new Promise((done) => setTimeout(done, ms)) },
    onAttempt: (attempt) => console.log(`  intento ${attempt.providerId}/${attempt.model}: ${attempt.outcome}`),
  });

  // Envoltorio que usa el modelo solicitado (o el primero disponible del catálogo).
  const requested = catalog.models.find((entry) => model && entry.model === model) ??
    catalog.models.find((entry) => entry.providerId === target && entry.free);
  if (!requested) {
    throw new AiUnavailableError('COMPANY_EXTRACTION', `no hay modelo gratuito configurado para ${target}`);
  }

  return {
    id: requested.providerId,
    model: requested.model,
    complete: (request: Parameters<ModelRouter['completeForTask']>[1]) =>
      router.completeForTask('COMPANY_EXTRACTION', request),
  };
}

const provider = await buildProvider();
console.log(`Benchmark con ${provider.id} (${provider.model})…`);

const result = await runBenchmark(provider, { onProgress: (message) => console.log(`  · ${message}`) });

const dir = resolve(process.cwd(), 'benchmark/results');
await mkdir(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = resolve(dir, `${provider.id}-${stamp}.json`);
await saveBenchmarkResult(result, file);

console.log('\nResumen');
for (const task of result.tasks) {
  const mark = task.score.status === 'PASS' ? '✔' : task.score.status === 'FAIL' ? '✖' : '!';
  console.log(`  ${mark} ${task.taskId}. ${task.name} — ${task.score.score}`);
  for (const check of task.score.checks.filter((item) => !item.passed)) {
    console.log(`      falló: ${check.check}${check.detail ? ` (${check.detail.slice(0, 120)})` : ''}`);
  }
  if (task.error) console.log(`      error: ${task.error}`);
}
console.log(
  `\nAprobadas ${result.summary.passed}/${result.tasks.length} · media ${result.summary.averageScore} · ` +
    `tokens ${result.summary.totalTokens ?? 'desconocidos'} · latencia media ${result.summary.averageLatencyMs ?? 'desconocida'} ms`,
);
console.log(`Resultado guardado en ${file}`);
