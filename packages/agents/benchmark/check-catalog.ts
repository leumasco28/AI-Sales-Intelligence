#!/usr/bin/env tsx
/**
 * Verifica el catálogo local (config/ai-models.json) contra el catálogo PÚBLICO
 * de OpenRouter (https://openrouter.ai/api/v1/models), que no requiere clave.
 *
 * Comprueba, para cada modelo de OpenRouter del catálogo local:
 * - que sigue existiendo;
 * - que su precio actual sigue siendo 0/0 (si está marcado como gratuito);
 * - que el precio actual no subió sin que el catálogo local lo refleje.
 *
 * NO habilita ningún proveedor ni realiza llamadas de inferencia.
 * Sale con código 1 si hay discrepancias (para poder usarlo en CI manual).
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadCatalogFromText } from '@ai-sales/ai-core';

interface RemoteModel {
  id: string;
  pricing?: { prompt?: string; completion?: string };
  context_length?: number;
}

const CATALOG_PATH = resolve(process.cwd(), '../../config/ai-models.json');
const MODELS_URL = 'https://openrouter.ai/api/v1/models';

async function fetchRemote(): Promise<RemoteModel[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(MODELS_URL, { signal: controller.signal, headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`OpenRouter respondió ${response.status}`);
    const data = (await response.json()) as { data?: RemoteModel[] };
    return data.data ?? [];
  } finally {
    clearTimeout(timer);
  }
}

const local = loadCatalogFromText(await readFile(CATALOG_PATH, 'utf8'));
const openRouterEntries = local.models.filter((entry) => entry.providerId === 'openrouter');

if (openRouterEntries.length === 0) {
  console.log('El catálogo local no tiene modelos de OpenRouter: nada que verificar.');
  process.exit(0);
}

let remote: RemoteModel[];
try {
  remote = await fetchRemote();
} catch (error) {
  // Sin red no se inventa un resultado: se informa y se sale sin marcar éxito.
  console.error(`No se pudo consultar el catálogo de OpenRouter: ${error instanceof Error ? error.message : 'error de red'}`);
  console.error('No se declara nada verificado.');
  process.exit(2);
}

const byId = new Map(remote.map((model) => [model.id, model]));
let problems = 0;

for (const entry of openRouterEntries) {
  const found = byId.get(entry.model);
  if (!found) {
    problems += 1;
    console.log(`✖ ${entry.id}: ${entry.model} ya no aparece en el catálogo de OpenRouter`);
    continue;
  }

  const prompt = Number(found.pricing?.prompt ?? NaN);
  const completion = Number(found.pricing?.completion ?? NaN);
  const isZero = prompt === 0 && completion === 0;

  if (entry.free && !isZero) {
    problems += 1;
    console.log(`✖ ${entry.id}: marcado gratuito pero ahora cuesta ${prompt}/${completion} por token → NO usarlo`);
  } else if (entry.free && isZero) {
    console.log(`✔ ${entry.id}: ${entry.model} sigue gratuito (0/0), contexto ${found.context_length ?? 'desconocido'}`);
  }

  if (entry.contextWindow && found.context_length && entry.contextWindow !== found.context_length) {
    console.log(`  · ${entry.id}: contexto local ${entry.contextWindow} ≠ remoto ${found.context_length}`);
  }
}

console.log(problems === 0 ? '\nCatálogo verificado: todos los modelos gratuitos siguen a 0/0.' : `\n${problems} problema(s): actualiza config/ai-models.json antes de usar esos modelos.`);
process.exit(problems === 0 ? 0 : 1);
