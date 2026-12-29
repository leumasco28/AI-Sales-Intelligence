import { writeFile } from 'node:fs/promises';
import type { AiProvider } from '@ai-sales/ai-core';
import { runResearchAgentWithMeta, type ResearchAgentMeta } from '../src/research/index.js';
import { buildAssessmentPrompt, benchmarkCatalog, type BenchmarkBusinessId } from './assessment.js';
import { scoreAssessment, scoreExtraction, type TaskScore } from './scoring.js';
import { BENCHMARK_TASKS } from './tasks.js';

/**
 * Ejecuta el benchmark de 10 tareas contra UN proveedor y guarda los resultados.
 *
 * - No hay ganador sin números: solo se emite lo observado.
 * - Lo que el proveedor no reporta (tokens, modelo) se guarda como null/desconocido.
 * - Las entradas, salidas y criterios se conservan para poder reproducirlo.
 */
export interface ProviderRunResult {
  providerId: string;
  model: string;
  startedAt: string;
  finishedAt: string;
  tasks: Array<{
    taskId: number;
    name: string;
    dimension: string;
    prompt: string;
    raw: string | null;
    error: string | null;
    meta: ResearchAgentMeta | null;
    latencyMs: number | null;
    score: TaskScore;
  }>;
  summary: {
    passed: number;
    failed: number;
    errors: number;
    averageScore: number;
    totalTokens: number | null;
    averageLatencyMs: number | null;
  };
}

export interface BenchmarkOptions {
  /** Repeticiones para medir consistencia (tarea 7). Por defecto 3. */
  consistencyRuns?: number;
  /** Callback de progreso. */
  onProgress?: (message: string) => void;
}

export async function runBenchmark(
  provider: AiProvider,
  options: BenchmarkOptions = {},
): Promise<ProviderRunResult> {
  const startedAt = new Date().toISOString();
  const consistencyRuns = options.consistencyRuns ?? 3;
  const tasks: ProviderRunResult['tasks'] = [];

  for (const task of BENCHMARK_TASKS) {
    options.onProgress?.(`Tarea ${task.id}: ${task.name}`);

    const prompt = [
      'Investiga la empresa usando ÚNICAMENTE las fuentes suministradas.',
      'Devuelve JSON con: summary, fitAssessment{level, rationale},',
      'findings[{category, claim, kind, confidence, sourceIndex, evidenceQuote, rationale}], missing[].',
      task.focus ?? '',
      JSON.stringify(task.sources),
    ].join('\n');

    let raw: string | null = null;
    let error: string | null = null;
    let meta: ResearchAgentMeta | null = null;
    let latencyMs: number | null = null;

    if (task.dimension === 'assessment') {
      const businessId: BenchmarkBusinessId = task.id === 8 ? 'el-regio' : 'kmuffis';
      const companyText = task.sources.map((source) => source.content).join('\n');
      const assessmentPrompt = buildAssessmentPrompt(businessId, companyText);
      const started = Date.now();
      try {
        const response = await provider.complete({
          messages: [{ role: 'user', content: assessmentPrompt }],
          responseFormat: 'json',
          temperature: 0,
        });
        raw = response.text;
        latencyMs = Date.now() - started;
        meta = {
          provider: response.provider,
          model: response.model,
          tokensInput: response.usage.inputTokens,
          tokensOutput: response.usage.outputTokens,
          totalTokens: response.usage.totalTokens,
          usageAvailable: response.usage.usageAvailable,
        };
      } catch (caught) {
        error = caught instanceof Error ? caught.message : 'Error desconocido';
        latencyMs = Date.now() - started;
      }

      const score = scoreAssessment(task, businessId, raw ?? '', benchmarkCatalog[businessId].map((product) => product.id));
      tasks.push({ taskId: task.id, name: task.name, dimension: task.dimension, prompt: assessmentPrompt, raw, error, meta, latencyMs, score });
      continue;
    }

    const agentInput = {
      businessProfile: { name: 'Café El Regio', description: 'Café premium', valueProposition: 'Suministro de café' },
      prospect: { companyName: 'Empresa de prueba', domain: null, city: 'Bucaramanga', country: 'Colombia', industry: null },
      focusAreas: [],
      sources: task.sources,
    };

    const started = Date.now();
    try {
      const result = await runResearchAgentWithMeta(provider, agentInput);
      raw = JSON.stringify(result.output);
      meta = result.meta;
      latencyMs = Date.now() - started;
    } catch (caught) {
      error = caught instanceof Error ? caught.message : 'Error desconocido';
      latencyMs = Date.now() - started;
    }

    // Consistencia: repeticiones exactas de la misma entrada.
    const repeated: string[] = [];
    if (task.dimension === 'consistency') {
      for (let index = 1; index < consistencyRuns; index += 1) {
        try {
          const again = await runResearchAgentWithMeta(provider, agentInput);
          repeated.push(JSON.stringify(again.output));
        } catch {
          repeated.push('__error__');
        }
      }
    }

    const score = error
      ? { taskId: task.id, name: task.name, dimension: task.dimension, status: 'ERROR' as const, score: 0, checks: [], error }
      : scoreExtraction(task, raw ?? '', { repeated });

    tasks.push({ taskId: task.id, name: task.name, dimension: task.dimension, prompt, raw, error, meta, latencyMs, score });
  }

  const finishedAt = new Date().toISOString();
  const passed = tasks.filter((task) => task.score.status === 'PASS').length;
  const errors = tasks.filter((task) => task.score.status === 'ERROR').length;
  const failed = tasks.length - passed - errors;

  const tokenValues = tasks.map((task) => task.meta?.totalTokens ?? null).filter((value): value is number => value !== null);
  const latencyValues = tasks.map((task) => task.latencyMs).filter((value): value is number => value !== null);

  const result: ProviderRunResult = {
    providerId: provider.id,
    model: provider.model,
    startedAt,
    finishedAt,
    tasks,
    summary: {
      passed,
      failed,
      errors,
      averageScore: Math.round((tasks.reduce((total, task) => total + task.score.score, 0) / tasks.length) * 100) / 100,
      // null si el proveedor no reportó tokens: nunca se inventa un 0.
      totalTokens: tokenValues.length > 0 ? tokenValues.reduce((total, value) => total + value, 0) : null,
      averageLatencyMs:
        latencyValues.length > 0
          ? Math.round(latencyValues.reduce((total, value) => total + value, 0) / latencyValues.length)
          : null,
    },
  };

  return result;
}

/** Guarda el resultado como JSON legible (entradas, salidas y criterios). */
export async function saveBenchmarkResult(result: ProviderRunResult, path: string): Promise<void> {
  await writeFile(path, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
}
