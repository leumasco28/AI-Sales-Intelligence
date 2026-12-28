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

export const researchInputSchema = z.object({
  organizationId: z.string().uuid(),
  prospectId: z.string().uuid(),
  availableSources: z.array(z.object({ url: z.string().url(), content: z.string().max(50_000) })),
});

export type ResearchInput = z.infer<typeof researchInputSchema>;

export const researchOutputSchema = z.object({
  companyProfile: z.string().max(5000),
  economicActivity: z.string().max(1000).nullable(),
  productsAndServices: z.array(z.string().max(300)),
  potentialNeeds: z.array(z.string().max(300)),
  evidence: z.array(z.object({ claim: z.string().max(500), sourceUrl: z.string().url().nullable() })),
  notFound: z.array(z.string().max(300)),
});

export type ResearchOutput = z.infer<typeof researchOutputSchema>;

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
  research: researchOutputSchema,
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
