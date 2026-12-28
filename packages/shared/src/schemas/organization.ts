import { z } from 'zod';
import { ROLES } from '../constants/roles.js';
import { slugSchema } from './common.js';

export const roleSchema = z.enum(ROLES);

export const createOrganizationSchema = z.object({
  name: z.string().trim().min(2, 'El nombre es obligatorio').max(150),
  slug: slugSchema.optional(),
});

export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;

export const updateOrganizationSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Debe enviar al menos un campo',
  });

export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;

export const inviteMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: roleSchema.default('VIEWER'),
});

export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;

export const updateMemberRoleSchema = z.object({
  role: roleSchema,
});

export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleSchema>;
