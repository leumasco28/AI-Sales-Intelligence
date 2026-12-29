import { z } from 'zod';

/**
 * Contratos del pipeline de Research & Enrichment (Sprint 03).
 * Los valores de enums se declaran aquí una sola vez y las capas los reutilizan
 * como literales: ningún paquete importa enums de Prisma.
 */

// ---------------------------------------------------------------------------
// Proveedores y fuentes
// ---------------------------------------------------------------------------

/** `user-url` se incorporará solo si se aprueba D4 (hoy deshabilitado). */
export const RESEARCH_PROVIDER_IDS = ['manual', 'csv', 'mock'] as const;
export const researchProviderIdSchema = z.enum(RESEARCH_PROVIDER_IDS);
export type ResearchProviderId = z.infer<typeof researchProviderIdSchema>;

/** Proveedores gratuitos que funcionan sin configuración externa. */
export const FREE_RESEARCH_PROVIDER_IDS: readonly ResearchProviderId[] = ['manual', 'csv', 'mock'];

export const RESEARCH_SOURCE_KINDS = [
  'MANUAL_NOTE',
  'CSV_IMPORT',
  'USER_URL',
  'COMPANY_WEBSITE',
  'SEARCH_API',
  'DIRECTORY',
] as const;
export type ResearchSourceKind = (typeof RESEARCH_SOURCE_KINDS)[number];

// ---------------------------------------------------------------------------
// Configuración de campaña / ejecución
// ---------------------------------------------------------------------------

export const researchConfigSchema = z.object({
  providers: z.array(researchProviderIdSchema).min(1).default(['manual']),
  aiEnabled: z.boolean().default(true),
  maxSources: z.number().int().min(1).max(50).default(10),
  minConfidence: z.number().min(0).max(1).default(0),
  focusAreas: z
    .array(z.enum(['ACTIVITY', 'SECTOR', 'SIZE', 'LOCATION', 'PRODUCTS', 'NEEDS', 'BUYING_SIGNALS']))
    .default([]),
});
export type ResearchConfig = z.infer<typeof researchConfigSchema>;

export const createResearchRunSchema = z
  .object({
    idempotencyKey: z.string().min(8).max(200).optional(),
    campaignId: z.string().uuid().optional(),
    providers: z.array(researchProviderIdSchema).min(1).optional(),
    notes: z.string().min(1).max(20_000).optional(),
    csv: z.string().min(1).max(2_000_000).optional(),
  })
  .refine((value) => !value.providers?.includes('manual') || Boolean(value.notes), {
    message: 'El proveedor manual requiere notas',
    path: ['notes'],
  })
  .refine((value) => !value.providers?.includes('csv') || Boolean(value.csv), {
    message: 'El proveedor csv requiere el contenido CSV',
    path: ['csv'],
  });
export type CreateResearchRunInput = z.infer<typeof createResearchRunSchema>;

// ---------------------------------------------------------------------------
// Estados (mismos nombres en Prisma, API, BullMQ y frontend)
// ---------------------------------------------------------------------------

export const RESEARCH_RUN_STATUSES = [
  'PENDING',
  'RUNNING',
  'SUCCEEDED',
  'PARTIAL',
  'FAILED',
  'CANCELLED',
] as const;
export type ResearchRunStatus = (typeof RESEARCH_RUN_STATUSES)[number];

export const RESEARCH_RUN_TERMINAL_STATUSES: readonly ResearchRunStatus[] = [
  'SUCCEEDED',
  'PARTIAL',
  'FAILED',
  'CANCELLED',
];

export function isResearchRunTerminal(status: ResearchRunStatus): boolean {
  return RESEARCH_RUN_TERMINAL_STATUSES.includes(status);
}

// ---------------------------------------------------------------------------
// Hallazgos
// ---------------------------------------------------------------------------

export const FINDING_KINDS = [
  'VERIFIED_FACT',
  'SOURCE_REPORTED',
  'AI_INTERPRETATION',
  'HYPOTHESIS',
  'MISSING',
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

/** Tipos que la IA puede emitir: nunca VERIFIED_FACT ni HYPOTHESIS. */
export const AI_ALLOWED_FINDING_KINDS = ['SOURCE_REPORTED', 'AI_INTERPRETATION', 'MISSING'] as const;

export const VERIFICATION_STATUSES = [
  'UNVERIFIED',
  'CORROBORATED',
  'HUMAN_VERIFIED',
  'REJECTED',
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const FINDING_REVIEW_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED', 'CORRECTED'] as const;
export type FindingReviewStatus = (typeof FINDING_REVIEW_STATUSES)[number];

export const EXTRACTION_METHODS = ['MANUAL', 'CSV_IMPORT', 'AI_EXTRACTION', 'RULE'] as const;
export type ExtractionMethod = (typeof EXTRACTION_METHODS)[number];

export const FINDING_CATEGORIES = [
  'ACTIVITY',
  'SECTOR',
  'SIZE',
  'LOCATION',
  'PRODUCTS',
  'NEEDS',
  'BUYING_SIGNALS',
] as const;
export type FindingCategory = (typeof FINDING_CATEGORIES)[number];

/** Bandas de confianza: no son un booleano de veracidad. */
export function confidenceBand(confidence: number): 'HIGH' | 'MEDIUM' | 'LOW' {
  if (confidence >= 0.75) return 'HIGH';
  if (confidence >= 0.5) return 'MEDIUM';
  return 'LOW';
}

/**
 * Invariantes de verificación que el backend debe imponer.
 * `producer` indica quién origina el estado: la IA nunca puede marcar
 * HUMAN_VERIFIED; una persona sí, al revisar.
 */
export function assertFindingInvariants(input: {
  kind: FindingKind;
  verificationStatus: VerificationStatus;
  reviewStatus: FindingReviewStatus;
  extractionMethod: ExtractionMethod;
  hasCorrection: boolean;
  producer?: 'AI' | 'HUMAN' | 'IMPORT';
}): void {
  if (input.kind === 'VERIFIED_FACT') {
    if (input.verificationStatus !== 'HUMAN_VERIFIED') {
      throw new Error('VERIFIED_FACT requiere verificationStatus HUMAN_VERIFIED');
    }
    if (input.reviewStatus !== 'ACCEPTED' && input.reviewStatus !== 'CORRECTED') {
      throw new Error('VERIFIED_FACT requiere revisión ACCEPTED o CORRECTED');
    }
  }
  if (input.kind === 'AI_INTERPRETATION' && input.extractionMethod !== 'AI_EXTRACTION') {
    throw new Error('AI_INTERPRETATION solo puede originarse en AI_EXTRACTION');
  }
  if ((input.reviewStatus === 'CORRECTED') !== input.hasCorrection) {
    throw new Error('El estado CORRECTED debe coincidir con la existencia de una corrección');
  }
  if (
    (input.producer ?? 'AI') === 'AI' &&
    input.extractionMethod === 'AI_EXTRACTION' &&
    input.verificationStatus === 'HUMAN_VERIFIED'
  ) {
    throw new Error('La IA no puede asignar HUMAN_VERIFIED');
  }
}

// ---------------------------------------------------------------------------
// Revisión humana
// ---------------------------------------------------------------------------

export const reviewFindingSchema = z
  .object({
    decision: z.enum(['ACCEPTED', 'REJECTED', 'CORRECTED']),
    note: z.string().max(1000).optional(),
    corrections: z
      .object({
        claim: z.string().min(3).max(500).optional(),
        kind: z.enum(FINDING_KINDS).optional(),
        confidence: z.number().min(0).max(1).optional(),
        category: z.enum(FINDING_CATEGORIES).optional(),
      })
      .optional(),
    correctionReason: z.string().max(500).optional(),
    /** Obligatorio al corregir a VERIFIED_FACT: procedimiento de verificación documentado. */
    verificationMethod: z.string().max(1000).optional(),
  })
  .refine((value) => value.decision !== 'CORRECTED' || Boolean(value.corrections), {
    message: 'CORRECTED requiere correcciones',
  })
  .refine(
    (value) =>
      value.corrections?.kind !== 'VERIFIED_FACT' ||
      Boolean(value.verificationMethod && value.verificationMethod.trim().length >= 10),
    { message: 'VERIFIED_FACT exige un procedimiento de verificación documentado', path: ['verificationMethod'] },
  );
export type ReviewFindingInput = z.infer<typeof reviewFindingSchema>;

// ---------------------------------------------------------------------------
// Retención (D6): 180 días es un ajuste operativo inicial, no una exigencia legal.
// ---------------------------------------------------------------------------

export const DEFAULT_RAW_CONTENT_RETENTION_DAYS = 180;

export const retentionPolicySchema = z.object({
  rawContentDays: z.number().int().min(1).max(3650).default(DEFAULT_RAW_CONTENT_RETENTION_DAYS),
  keepStructuredFindings: z.boolean().default(true),
});
export type RetentionPolicy = z.infer<typeof retentionPolicySchema>;

export function computeRetentionUntil(retrievedAt: Date, rawContentDays: number): Date {
  return new Date(retrievedAt.getTime() + rawContentDays * 24 * 60 * 60 * 1000);
}

export function isRawContentExpired(retentionUntil: Date | null, now: Date = new Date()): boolean {
  return retentionUntil !== null && retentionUntil.getTime() <= now.getTime();
}
