import { z } from 'zod';

/**
 * Contratos del Discovery Engine (Sprint 02).
 * Los proveedores externos están deshabilitados por defecto: sin configuración
 * explícita solo funcionan `mock` y `csv` (costo cero).
 */

export const PROVIDER_IDS = ['mock', 'csv', 'http-search', 'http-directory'] as const;
export const providerIdSchema = z.enum(PROVIDER_IDS);
export type ProviderId = z.infer<typeof providerIdSchema>;

/** Proveedores que funcionan sin configuración externa ni costo. */
export const FREE_PROVIDER_IDS: readonly ProviderId[] = ['mock', 'csv'];

/** Configuración de búsqueda de una campaña (independiente de `limits`). */
export const searchConfigSchema = z.object({
  providers: z.array(providerIdSchema).min(1).default(['mock']),
  keywords: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  /** Términos que descartan un candidato (se comparan con nombre, sector y descripción). */
  excludedKeywords: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  maxResultsPerProvider: z.number().int().min(1).max(500).default(50),
  minConfidence: z.number().min(0).max(1).default(0),
  includeCustomerProfile: z.boolean().default(true),
});
export type SearchConfig = z.infer<typeof searchConfigSchema>;

/**
 * Límites de consumo de una campaña (independiente de `searchConfig`).
 * `maxAiCalls` se incorporará cuando la IA forme parte del flujo de Discovery.
 */
export const campaignLimitsSchema = z.object({
  maxDiscoveryRuns: z.number().int().min(1).max(1000).default(20),
  maxCandidatesPerRun: z.number().int().min(1).max(1000).default(100),
  maxProspects: z.number().int().min(1).max(100_000).default(1000),
});
export type CampaignLimits = z.infer<typeof campaignLimitsSchema>;

export const createDiscoveryRunSchema = z
  .object({
    providers: z.array(providerIdSchema).min(1).optional(),
    csv: z.string().min(1).max(2_000_000).optional(),
    idempotencyKey: z.string().min(8).max(200).optional(),
  })
  .refine((value) => !value.providers?.includes('csv') || Boolean(value.csv), {
    message: 'El proveedor csv requiere el contenido CSV',
    path: ['csv'],
  });
export type CreateDiscoveryRunInput = z.infer<typeof createDiscoveryRunSchema>;

export const reviewProspectSchema = z.object({
  reviewStatus: z.enum(['ACCEPTED', 'DISCARDED']),
  note: z.string().max(1000).optional(),
});
export type ReviewProspectInput = z.infer<typeof reviewProspectSchema>;

/** Campos de un prospecto que pueden corregirse manualmente durante la revisión. */
export const prospectCorrectionSchema = z
  .object({
    companyName: z.string().trim().min(2).max(200).optional(),
    domain: z.string().trim().max(255).nullable().optional(),
    website: z.string().trim().url().max(2000).nullable().optional(),
    industry: z.string().trim().max(150).nullable().optional(),
    city: z.string().trim().max(100).nullable().optional(),
    country: z.string().trim().max(100).optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    address: z.string().trim().max(1000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Debe enviar al menos un campo' });
export type ProspectCorrectionInput = z.infer<typeof prospectCorrectionSchema>;

/** Campos que forman la identidad usada por `dedupeKey`. */
export const IDENTITY_FIELDS = ['companyName', 'domain', 'city', 'country'] as const;

/** Revisión humana de un candidato, con corrección opcional trazable. */
export const reviewCandidateSchema = reviewProspectSchema.extend({
  // Se registra en ProspectCorrection; nunca sobrescribe los datos del proveedor.
  corrections: prospectCorrectionSchema.optional(),
  correctionReason: z.string().max(500).optional(),
});
export type ReviewCandidateInput = z.infer<typeof reviewCandidateSchema>;

/** Estados de revisión de un candidato (los mismos del enum Prisma ReviewStatus). */
export const REVIEW_STATUSES = ['PENDING', 'ACCEPTED', 'DISCARDED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** Filtros de los candidatos de una campaña. */
export const listCampaignProspectsSchema = z.object({
  reviewStatus: z.enum(REVIEW_STATUSES).optional(),
  discoveryRunId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListCampaignProspectsQuery = z.infer<typeof listCampaignProspectsSchema>;

/** Estados de campaña y transiciones permitidas (única fuente de verdad). */
export const CAMPAIGN_STATUSES = ['DRAFT', 'READY', 'RUNNING', 'PAUSED', 'COMPLETED'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const CAMPAIGN_STATUS_TRANSITIONS: Record<CampaignStatus, readonly CampaignStatus[]> = {
  DRAFT: ['READY'],
  READY: ['RUNNING', 'DRAFT'],
  RUNNING: ['PAUSED', 'COMPLETED'],
  PAUSED: ['RUNNING', 'COMPLETED'],
  COMPLETED: [],
};

export function canTransitionCampaign(from: CampaignStatus, to: CampaignStatus): boolean {
  return CAMPAIGN_STATUS_TRANSITIONS[from].includes(to);
}

/** Estados de DiscoveryRun (mismos nombres en Prisma, API, BullMQ y frontend). */
export const DISCOVERY_RUN_STATUSES = [
  'PENDING',
  'RUNNING',
  'SUCCEEDED',
  'PARTIAL',
  'FAILED',
  'CANCELLED',
] as const;
export type DiscoveryRunStatus = (typeof DISCOVERY_RUN_STATUSES)[number];

/** Un estado terminal ya no cambia ni admite reintentos automáticos. */
export const DISCOVERY_RUN_TERMINAL_STATUSES: readonly DiscoveryRunStatus[] = [
  'SUCCEEDED',
  'PARTIAL',
  'FAILED',
  'CANCELLED',
];

export function isDiscoveryRunTerminal(status: DiscoveryRunStatus): boolean {
  return DISCOVERY_RUN_TERMINAL_STATUSES.includes(status);
}
