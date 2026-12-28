import { z } from 'zod';
import { uuidSchema } from './common.js';

export const CAMPAIGN_STATUSES = ['DRAFT', 'READY', 'RUNNING', 'PAUSED', 'COMPLETED'] as const;
export const campaignStatusSchema = z.enum(CAMPAIGN_STATUSES);

export const createCampaignSchema = z.object({
  businessProfileId: uuidSchema,
  name: z.string().trim().min(2).max(150),
  objective: z.string().max(5000).optional(),
  targetSegment: z.record(z.unknown()).optional(),
  location: z.record(z.unknown()).optional(),
});

export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;

export const updateCampaignStatusSchema = z.object({
  status: campaignStatusSchema,
});

export type UpdateCampaignStatusInput = z.infer<typeof updateCampaignStatusSchema>;
