import { z } from 'zod';

export const uuidSchema = z.string().uuid('Se esperaba un UUID válido');

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const slugSchema = z
  .string()
  .min(2, 'El slug debe tener al menos 2 caracteres')
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug inválido: use minúsculas, números y guiones');
