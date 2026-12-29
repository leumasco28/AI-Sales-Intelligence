import { z } from 'zod';
import {
  campaignLimitsSchema,
  createResearchRunSchema,
  researchConfigSchema,
  reviewFindingSchema,
  FINDING_REVIEW_STATUSES,
  type ResearchConfig,
} from '@ai-sales/shared';

/**
 * Esquemas y reglas puras de la Research HTTP API.
 * Se prueban unitariamente sin base de datos.
 */

export const orgParams = z.object({ organizationId: z.string().uuid() });
export const prospectParams = orgParams.extend({ prospectId: z.string().uuid() });
export const runParams = orgParams.extend({ runId: z.string().uuid() });
export const findingParams = orgParams.extend({ findingId: z.string().uuid() });

export const createRunBodySchema = createResearchRunSchema;

export const listRunsQuery = z.object({
  status: z.string().max(30).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const listFindingsQuery = z.object({
  kind: z.string().max(30).optional(),
  reviewStatus: z.enum(FINDING_REVIEW_STATUSES).optional(),
  category: z.string().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const manualSourceBody = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  url: z.string().trim().url().max(2000).optional(),
  notes: z.string().trim().min(1).max(20_000),
});

export const reviewBodySchema = reviewFindingSchema;

/**
 * Configuración efectiva de una ejecución:
 * config del run > researchConfig de la campaña > valores por defecto.
 */
export function resolveResearchConfig(
  runConfig: unknown,
  campaignConfig: unknown,
): ResearchConfig {
  const defaults = researchConfigSchema.parse({});
  const campaign = researchConfigSchema.safeParse(campaignConfig ?? {});
  const run = researchConfigSchema.partial().safeParse(runConfig ?? {});

  const base = campaign.success ? campaign.data : defaults;
  if (!run.success) return base;
  return researchConfigSchema.parse({ ...base, ...stripUndefined(run.data) });
}

function stripUndefined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>;
}

/** Límites de campaña (con valores por defecto si la campaña no los define). */
export function resolveCampaignLimits(limits: unknown): ReturnType<typeof campaignLimitsSchema.parse> {
  const parsed = campaignLimitsSchema.safeParse(limits ?? {});
  return parsed.success ? parsed.data : campaignLimitsSchema.parse({});
}

/** Límite efectivo de fuentes: el menor entre la configuración y el límite de campaña. */
export function effectiveMaxSources(config: ResearchConfig, maxSourcesPerRun: number): number {
  return Math.max(1, Math.min(config.maxSources, maxSourcesPerRun));
}

/** Un run solo se puede cancelar si no está terminado. */
export function isCancellable(status: string): boolean {
  return !['SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(status);
}

/**
 * `VERIFIED_FACT` solo lo puede fijar un MANAGER o superior con procedimiento documentado.
 * Esta comprobación es la misma que aplica el servicio de revisión.
 */
export function canAssignVerifiedFact(
  role: string,
  corrections: { kind?: string } | undefined,
  verificationMethod: string | undefined,
): boolean {
  if (corrections?.kind !== 'VERIFIED_FACT') return true;
  const isManager = ['MANAGER', 'ORGANIZATION_ADMIN', 'SUPERADMIN'].includes(role);
  return isManager && Boolean(verificationMethod && verificationMethod.trim().length >= 10);
}

export interface DomainErrorDescription {
  status: number;
  code: string;
  message: string;
}

/**
 * Traduce los códigos de error de los servicios de dominio a HTTP coherente.
 * Los servicios lanzan `Error('CÓDIGO: mensaje')`; aquí se decide el status.
 */
export function describeDomainError(error: unknown): DomainErrorDescription | null {
  if (!(error instanceof Error)) return null;
  const match = /^([A-Z_]+):\s*(.*)$/.exec(error.message);
  if (!match) return null;

  const [, code = '', detail = ''] = match;
  const message = detail || code;
  switch (code) {
    case 'NOT_FOUND':
      return { status: 404, code, message };
    case 'FORBIDDEN':
      return { status: 403, code, message };
    case 'VALIDATION':
      return { status: 422, code, message };
    case 'CONFLICT':
    case 'EVIDENCE_REQUIRED':
    case 'INVALID_EVIDENCE':
    case 'VERIFICATION_REQUIRED':
    case 'QUOTA_EXCEEDED':
      return { status: 409, code, message };
    case 'RUN_NOT_TERMINABLE':
      return { status: 409, code, message };
    default:
      return null;
  }
}
