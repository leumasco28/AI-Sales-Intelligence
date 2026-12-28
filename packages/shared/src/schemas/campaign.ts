import { z } from 'zod';
import { uuidSchema } from './common.js';
import { campaignLimitsSchema, searchConfigSchema } from './discovery.js';

export const campaignStatusSchema = z.enum(['DRAFT', 'READY', 'RUNNING', 'PAUSED', 'COMPLETED']);

const locationSchema = z.object({
  country: z.string().trim().min(2).max(100),
  city: z.string().trim().max(100).optional(),
});

export const createCampaignSchema = z.object({
  businessProfileId: uuidSchema,
  name: z.string().trim().min(2).max(150),
  objective: z.string().max(5000).optional(),
  targetIndustries: z.array(z.string().trim().min(1).max(150)).max(20).default([]),
  targetLocations: z.array(locationSchema).max(20).default([]),
  customerProfile: z.record(z.unknown()).optional(),
  productIds: z.array(uuidSchema).max(50).default([]),
  searchConfig: searchConfigSchema.optional(),
  limits: campaignLimitsSchema.optional(),
});

export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;

export const updateCampaignSchema = createCampaignSchema
  .omit({ businessProfileId: true })
  .partial()
  .extend({
    // Semántica PATCH: ausente = sin cambios; null = limpiar; valor = reemplazar.
    customerProfile: z.record(z.unknown()).nullable().optional(),
    searchConfig: searchConfigSchema.nullable().optional(),
    limits: campaignLimitsSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Debe enviar al menos un campo',
  });

export type UpdateCampaignInput = z.infer<typeof updateCampaignSchema>;

export const updateCampaignStatusSchema = z.object({
  status: campaignStatusSchema,
});

export type UpdateCampaignStatusInput = z.infer<typeof updateCampaignStatusSchema>;
