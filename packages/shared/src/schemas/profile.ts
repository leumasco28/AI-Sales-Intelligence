import { z } from 'zod';

const jsonObjectSchema = z.record(z.unknown());

export const createBusinessProfileSchema = z.object({
  name: z.string().trim().min(2, 'El nombre es obligatorio').max(150),
  description: z.string().max(5000).optional(),
  valueProposition: z.string().max(5000).optional(),
  targetAudience: jsonObjectSchema.optional(),
  geographicCoverage: jsonObjectSchema.optional(),
});

export type CreateBusinessProfileInput = z.infer<typeof createBusinessProfileSchema>;

export const updateBusinessProfileSchema = createBusinessProfileSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Debe enviar al menos un campo',
  });

export type UpdateBusinessProfileInput = z.infer<typeof updateBusinessProfileSchema>;

export const createProductSchema = z.object({
  name: z.string().trim().min(2).max(150),
  description: z.string().max(5000).optional(),
  price: z.coerce.number().nonnegative().optional(),
  currency: z.string().length(3).default('COP'),
  active: z.boolean().default(true),
});

export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = createProductSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Debe enviar al menos un campo',
  });

export type UpdateProductInput = z.infer<typeof updateProductSchema>;
