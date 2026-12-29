import { AI_TASKS, modelCatalogSchema, type AiTask, type ModelCatalog, type ModelEntry } from './types.js';

/**
 * Catálogo de modelos: validación y selección (sin E/S).
 * El archivo JSON del catálogo lo lee el consumidor (CLI o API), de modo que
 * este paquete no dependa de los tipos de Node.
 */


export class ModelCatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelCatalogError';
  }
}

/** Valida y normaliza un catálogo ya leído. */
export function parseCatalog(json: unknown): ModelCatalog {
  const parsed = modelCatalogSchema.safeParse(json);
  if (!parsed.success) {
    throw new ModelCatalogError(`Catálogo de modelos inválido: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }

  const ids = new Set<string>();
  for (const model of parsed.data.models) {
    if (ids.has(model.id)) throw new ModelCatalogError(`Id de modelo duplicado en el catálogo: ${model.id}`);
    ids.add(model.id);

    // Regla estricta: "gratuito" solo con precio conocido y cero, y fecha de verificación.
    // Un precio desconocido o incompleto NUNCA se interpreta como gratuito.
    if (model.free) {
      const prompt = model.pricing?.promptPerMTok;
      const completion = model.pricing?.completionPerMTok;
      if (prompt !== 0 || completion !== 0) {
        throw new ModelCatalogError(
          `El modelo ${model.id} está marcado como gratuito pero su precio no es 0/0 conocido (${String(prompt)}/${String(completion)}). Verifícalo en el proveedor.`,
        );
      }
      if (!model.verifiedAt) {
        throw new ModelCatalogError(`El modelo ${model.id} está marcado como gratuito sin fecha de verificación`);
      }
    }
  }

  for (const [task, order] of Object.entries(parsed.data.taskDefaults)) {
    for (const id of order ?? []) {
      if (!ids.has(id)) throw new ModelCatalogError(`La tarea ${task} referencia un modelo inexistente: ${id}`);
    }
  }

  return parsed.data;
}

/** Lee el catálogo desde texto JSON (el archivo lo lee el consumidor). */
export function loadCatalogFromText(text: string): ModelCatalog {
  try {
    return parseCatalog(JSON.parse(text));
  } catch (error) {
    if (error instanceof ModelCatalogError) throw error;
    throw new ModelCatalogError(`Catálogo de modelos no es JSON válido: ${error instanceof Error ? error.message : 'desconocido'}`);
  }
}

/**
 * Modelos candidatos para una tarea, en orden:
 * 1. los indicados en `taskDefaults[task]`;
 * 2. el resto de modelos gratuitos que declaran soportar la tarea.
 *
 * Por defecto NUNCA se incluyen modelos de pago.
 */
export function selectCandidates(
  catalog: ModelCatalog,
  task: AiTask,
  options: { allowPaid?: boolean; providerId?: ModelEntry['providerId'] } = {},
): ModelEntry[] {
  const allowPaid = options.allowPaid === true;
  const eligible = catalog.models.filter(
    (model) =>
      model.tasks.includes(task) &&
      (allowPaid || model.free) &&
      (options.providerId === undefined || model.providerId === options.providerId),
  );

  const byId = new Map(eligible.map((model) => [model.id, model]));
  const preferred = (catalog.taskDefaults[task] ?? [])
    .map((id) => byId.get(id))
    .filter((model): model is ModelEntry => Boolean(model));

  const preferredIds = new Set(preferred.map((model) => model.id));
  const rest = eligible.filter((model) => !preferredIds.has(model.id));
  return [...preferred, ...rest];
}

/** Comprueba si una tarea tiene al menos un modelo utilizable. */
export function hasCandidate(catalog: ModelCatalog, task: AiTask): boolean {
  return selectCandidates(catalog, task).length > 0;
}

/** Tareas sin ningún modelo gratuito disponible. */
export function tasksWithoutModels(catalog: ModelCatalog): AiTask[] {
  return AI_TASKS.filter((task) => !hasCandidate(catalog, task));
}
