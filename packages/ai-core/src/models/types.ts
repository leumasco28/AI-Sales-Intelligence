import { z } from 'zod';

/**
 * Tareas de IA del producto. Cada una puede usar un modelo distinto
 * (no se asume un único modelo para todo el negocio).
 */
export const AI_TASKS = [
  'COMPANY_EXTRACTION',
  'EVIDENCE_CLASSIFICATION',
  'MISSING_INFO',
  'INTERPRETATION',
  'BUSINESS_ASSESSMENT',
  'RUN_COMPARISON',
] as const;
export type AiTask = (typeof AI_TASKS)[number];

export const AI_TASK_DESCRIPTIONS: Record<AiTask, string> = {
  COMPANY_EXTRACTION: 'Extracción de información empresarial de las fuentes.',
  EVIDENCE_CLASSIFICATION: 'Clasificación de evidencias y confianza.',
  MISSING_INFO: 'Identificación de información faltante.',
  INTERPRETATION: 'Interpretación de la información (nunca hechos).',
  BUSINESS_ASSESSMENT: 'Evaluación comercial por perfil de negocio.',
  RUN_COMPARISON: 'Comparación entre investigaciones.',
};

/** Proveedores que el enrutador puede usar. */
export const AI_PROVIDER_IDS = ['openrouter', 'freellmapi', 'mock'] as const;
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

/** Precio publicado por el proveedor (USD por millón de tokens). null = desconocido. */
export const modelPricingSchema = z.object({
  promptPerMTok: z.number().min(0).nullable(),
  completionPerMTok: z.number().min(0).nullable(),
});
export type ModelPricing = z.infer<typeof modelPricingSchema>;

/** Entrada del catálogo: un modelo concreto de un proveedor. */
export const modelEntrySchema = z.object({
  /** Identificador estable del catálogo (no el id del proveedor). */
  id: z.string().min(3).max(100),
  providerId: z.enum(AI_PROVIDER_IDS),
  /** Identificador que usa el proveedor (p. ej. `vendor/model:free`). */
  model: z.string().min(1).max(200),
  /**
   * Modalidad gratuita VERIFICADA. Solo `true` permite usarlo por defecto;
   * nunca se deduce del nombre del modelo.
   */
  free: z.boolean(),
  /** Precio observado en el proveedor. Desconocido = null (nunca se asume 0). */
  pricing: modelPricingSchema.nullable().default(null),
  /** Tareas para las que se ha validado (o se pretende validar) este modelo. */
  tasks: z.array(z.enum(AI_TASKS)).min(1),
  contextWindow: z.number().int().positive().nullable().default(null),
  /** Fecha (AAAA-MM-DD) en que se comprobó precio y disponibilidad. */
  verifiedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  notes: z.string().max(500).nullable().default(null),
});
export type ModelEntry = z.infer<typeof modelEntrySchema>;

/** Catálogo configurable: se edita sin tocar el código de los agentes. */
export const modelCatalogSchema = z.object({
  version: z.number().int().positive(),
  /** Orden de preferencia por tarea (ids del catálogo). */
  taskDefaults: z.record(z.enum(AI_TASKS), z.array(z.string())).default({}),
  models: z.array(modelEntrySchema).default([]),
});
export type ModelCatalog = z.infer<typeof modelCatalogSchema>;
