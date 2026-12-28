import { z } from 'zod';

/** Fila del CSV de discovery: cabecera en minúsculas, separador coma (RFC 4180). */
export const discoveryCsvRowSchema = z.object({
  company_name: z.string().trim().min(2).max(200),
  domain: z.string().trim().max(255).optional(),
  website: z.string().trim().max(2000).optional(),
  industry: z.string().trim().max(150).optional(),
  city: z.string().trim().max(100).optional(),
  country: z.string().trim().max(100).optional(),
  description: z.string().trim().max(2000).optional(),
  source_url: z.string().trim().max(2000).optional(),
});

export type DiscoveryCsvRow = z.infer<typeof discoveryCsvRowSchema>;
