import { z } from 'zod';

/** Contratos de entrada/salida de cada agente (sección 5 de la especificación). */

// --- Discovery ---------------------------------------------------------------

export const discoveryInputSchema = z.object({
  organizationId: z.string().uuid(),
  campaignId: z.string().uuid(),
  segment: z.record(z.unknown()).optional(),
  location: z.record(z.unknown()).optional(),
  maxCandidates: z.number().int().min(1).max(100).default(20),
});

export type DiscoveryInput = z.infer<typeof discoveryInputSchema>;

export const discoveryOutputSchema = z.object({
  candidates: z.array(
    z.object({
      companyName: z.string().min(1),
      website: z.string().url().nullable(),
      sourceUrls: z.array(z.string().url()),
      shortDescription: z.string().max(1000),
      confidence: z.number().min(0).max(1),
    }),
  ),
});

export type DiscoveryOutput = z.infer<typeof discoveryOutputSchema>;

// --- Research ----------------------------------------------------------------
// Contrato CANÓNICO único (D8): el pipeline consume este esquema normalizado.
// Los adaptadores de proveedor pueden tener esquemas internos, pero no un contrato paralelo.

export const researchAgentInputSchema = z.object({
  businessProfile: z.object({
    name: z.string(),
    description: z.string().nullable(),
    valueProposition: z.string().nullable(),
  }),
  prospect: z.object({
    companyName: z.string(),
    domain: z.string().nullable(),
    city: z.string().nullable(),
    country: z.string().nullable(),
    industry: z.string().nullable(),
  }),
  focusAreas: z.array(z.string()).default([]),
  // Las fuentes se referencian por ÍNDICE: el modelo nunca inventa URLs.
  sources: z.array(
    z.object({
      index: z.number().int().min(0),
      url: z.string().nullable(),
      title: z.string().nullable(),
      content: z.string().max(50_000),
    }),
  ),
});

export type ResearchAgentInput = z.infer<typeof researchAgentInputSchema>;

/**
 * Salida de extracción del agente de investigación.
 * La IA puede proponer SOURCE_REPORTED, AI_INTERPRETATION, MISSING y HYPOTHESIS
 * (identificada como tal, con justificación). Nunca VERIFIED_FACT: ese tipo solo
 * lo asigna un procedimiento humano de verificación.
 */
export const researchExtractionOutputSchema = z.object({
  summary: z.string().max(5000),
  fitAssessment: z.object({
    level: z.enum(['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN']),
    rationale: z.string().max(1000),
  }),
  findings: z
    .array(
      z.object({
        category: z.enum(['ACTIVITY', 'SECTOR', 'SIZE', 'LOCATION', 'PRODUCTS', 'NEEDS', 'BUYING_SIGNALS']),
        claim: z.string().min(3).max(500),
        kind: z.enum(['SOURCE_REPORTED', 'AI_INTERPRETATION', 'MISSING', 'HYPOTHESIS']),
        confidence: z.number().min(0).max(1),
        sourceIndex: z.number().int().min(0).nullable(),
        evidenceQuote: z.string().max(500).nullable(),
        /** Obligatoria en HYPOTHESIS: por qué se propone aunque no haya evidencia. */
        rationale: z.string().max(500).nullable().default(null),
      }),
    )
    .max(100),
  missing: z.array(z.string().max(300)).max(50),
});

export type ResearchExtractionOutput = z.infer<typeof researchExtractionOutputSchema>;

/** Tipos que la IA puede emitir; VERIFIED_FACT queda excluido por diseño. */
export const AI_ALLOWED_FINDING_KINDS = ['SOURCE_REPORTED', 'AI_INTERPRETATION', 'MISSING', 'HYPOTHESIS'] as const;

/**
 * Valida la salida de la IA contra el contrato y contra las reglas de origen:
 * - no puede atribuirse VERIFIED_FACT;
 * - SOURCE_REPORTED exige una fuente referenciada;
 * - HYPOTHESIS exige justificación y nunca se presenta como hecho confirmado;
 * - sourceIndex debe existir entre las fuentes enviadas.
 */
export function assertAiExtractionAllowed(
  output: ResearchExtractionOutput,
  sourceCount: number,
): void {
  for (const finding of output.findings) {
    if (finding.kind === 'VERIFIED_FACT' as never) {
      throw new Error('La IA no puede emitir VERIFIED_FACT: requiere verificación humana');
    }
    if (!(AI_ALLOWED_FINDING_KINDS as readonly string[]).includes(finding.kind)) {
      throw new Error(`La IA no puede emitir hallazgos de tipo ${String(finding.kind)}`);
    }
    if (finding.sourceIndex !== null && finding.sourceIndex >= sourceCount) {
      throw new Error(`Hallazgo con sourceIndex ${finding.sourceIndex} inexistente (${sourceCount} fuentes)`);
    }
    if (finding.kind === 'SOURCE_REPORTED' && finding.sourceIndex === null) {
      throw new Error('SOURCE_REPORTED requiere una fuente referenciada');
    }
    if (finding.kind === 'HYPOTHESIS' && (!finding.rationale || finding.rationale.trim().length < 10)) {
      throw new Error('HYPOTHESIS requiere una justificación (rationale) de al menos 10 caracteres');
    }
  }
}

// --- Qualification -----------------------------------------------------------

export const qualificationInputSchema = z.object({
  businessProfile: z.object({
    name: z.string(),
    description: z.string().nullable(),
    valueProposition: z.string().nullable(),
  }),
  prospect: z.object({
    companyName: z.string(),
    industry: z.string().nullable(),
    city: z.string().nullable(),
  }),
  research: researchExtractionOutputSchema,
});

export type QualificationInput = z.infer<typeof qualificationInputSchema>;

export const qualificationOutputSchema = z.object({
  score: z.number().int().min(0).max(100),
  rationale: z.string().max(2000),
  criteria: z.array(
    z.object({
      name: z.string().max(200),
      score: z.number().min(0).max(100),
      justification: z.string().max(500),
    }),
  ),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']),
});

export type QualificationOutput = z.infer<typeof qualificationOutputSchema>;

// --- Strategy ----------------------------------------------------------------

export const strategyInputSchema = z.object({
  businessProfile: z.object({
    name: z.string(),
    valueProposition: z.string().nullable(),
  }),
  prospect: z.object({ companyName: z.string(), industry: z.string().nullable() }),
  qualification: qualificationOutputSchema,
  products: z.array(z.object({ name: z.string(), description: z.string().nullable() })),
});

export type StrategyInput = z.infer<typeof strategyInputSchema>;

export const strategyOutputSchema = z.object({
  salesArgument: z.string().max(2000),
  proposal: z.string().max(3000),
  suggestedMessage: z.string().max(2000),
  recommendedChannel: z.enum(['EMAIL', 'PHONE', 'LINKEDIN', 'WHATSAPP', 'OTHER']),
  requiresConfirmation: z.array(z.string().max(300)),
});

export type StrategyOutput = z.infer<typeof strategyOutputSchema>;

export const AGENT_TYPES = ['DISCOVERY', 'RESEARCH', 'QUALIFICATION', 'STRATEGY'] as const;
export type AgentType = (typeof AGENT_TYPES)[number];
