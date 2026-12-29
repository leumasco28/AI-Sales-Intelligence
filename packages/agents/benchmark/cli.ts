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
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createAiProvider, MockProvider, OllamaProvider } from '@ai-sales/ai-core';
import { runBenchmark, saveBenchmarkResult } from './run.js';

const target = process.argv[2] ?? 'mock';
const model = process.argv[3];

function buildProvider() {
  switch (target) {
    case 'ollama':
      return new OllamaProvider(model ?? process.env.OLLAMA_MODEL ?? 'llama3.1', {
        baseUrl: process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434',
        timeoutMs: 180_000,
        keepAlive: '5m',
      });
    case 'hosted':
      return createAiProvider({ provider: 'openai-compatible', model });
    case 'mock':
    default:
      return new MockProvider({ scenario: 'normal' });
  }
}

const provider = buildProvider();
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
