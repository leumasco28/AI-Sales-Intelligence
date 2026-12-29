import { z } from 'zod';
import { assessmentProposalSchema, rubricCriterionSchema } from '@ai-sales/database';

/** Esquemas de la API de evaluaciones (validados con Zod). */

export const assessmentParams = z.object({
  organizationId: z.string().uuid(),
  prospectId: z.string().uuid(),
});

export const createRubricBody = z.object({
  businessProfileId: z.string().uuid(),
  name: z.string().trim().min(3).max(150),
  criteria: z.array(rubricCriterionSchema).min(1).max(30),
});

export const runAssessmentBody = z.object({
  businessProfileId: z.string().uuid(),
  researchRunId: z.string().uuid().nullish(),
  /** Si se omite, se usa la rúbrica activa del negocio. */
  rubricId: z.string().uuid().optional(),
  proposal: assessmentProposalSchema,
});

export const reviewAssessmentBody = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  note: z.string().max(1000).optional(),
});

export const assessmentIdParams = z.object({
  organizationId: z.string().uuid(),
  assessmentId: z.string().uuid(),
});
