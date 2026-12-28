import { z } from 'zod';

export const PROSPECT_STATUSES = [
  'NEW',
  'RESEARCHING',
  'RESEARCHED',
  'QUALIFIED',
  'MESSAGE_PREPARED',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
] as const;

export const prospectStatusSchema = z.enum(PROSPECT_STATUSES);

export const createProspectSchema = z.object({
  companyName: z.string().trim().min(2, 'El nombre de la empresa es obligatorio').max(200),
  domain: z.string().trim().max(255).optional(),
  website: z.string().trim().url('URL inválida').max(2000).optional(),
  industry: z.string().trim().max(150).optional(),
  description: z.string().max(5000).optional(),
  address: z.string().max(1000).optional(),
  city: z.string().trim().max(100).optional(),
  country: z.string().trim().max(100).default('Colombia'),
});

export type CreateProspectInput = z.infer<typeof createProspectSchema>;

/** Fila mínima aceptada al importar un CSV de prospectos. */
export const csvProspectRowSchema = z.object({
  company_name: z.string().trim().min(2).max(200),
  domain: z.string().trim().max(255).optional().or(z.literal('')),
  website: z.string().trim().max(2000).optional().or(z.literal('')),
  industry: z.string().trim().max(150).optional().or(z.literal('')),
  city: z.string().trim().max(100).optional().or(z.literal('')),
  country: z.string().trim().max(100).optional().or(z.literal('')),
  email: z.string().trim().max(255).optional().or(z.literal('')),
  contact_name: z.string().trim().max(200).optional().or(z.literal('')),
  job_title: z.string().trim().max(150).optional().or(z.literal('')),
});

export type CsvProspectRow = z.infer<typeof csvProspectRowSchema>;
