import { z } from 'zod';

import { idParams, pagination, searchTerm } from '@/core/validation/common.js';

/**
 * Roles, most to least privileged:
 *  - super_admin: everything, including managing admins.
 *  - admin: content + submissions (personal data) + site settings + editor accounts.
 *  - editor: content only (courses, blog, pages, SEO, media, gallery, testimonials, navigation).
 * The source backend's single `admin` role maps to `admin`.
 */
export const ROLES = ['super_admin', 'admin', 'editor'] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

export const ROLE_RANK: Record<Role, number> = { editor: 1, admin: 2, super_admin: 3 };

export const email = z.email('Enter a valid email address').trim().toLowerCase().max(254);
export const password = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128)
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/[0-9]/, 'Include at least one number');
export const personName = z.string().trim().min(1, 'Enter a name').max(120);

export const userSchemas = {
  list: { query: pagination(50).extend({ search: searchTerm, role: roleSchema.optional() }) },
  create: {
    body: z.object({
      name: personName,
      email,
      password,
      role: roleSchema.default('editor'),
    }),
  },
  invite: { body: z.object({ name: personName, email, role: roleSchema.default('editor') }) },
  resendInvite: { params: idParams },
  get: { params: idParams },
  update: {
    params: idParams,
    body: z
      .object({ name: personName, role: roleSchema, isActive: z.boolean() })
      .partial()
      .refine((value) => Object.keys(value).length > 0, 'Nothing to update'),
  },
  resetPassword: { params: idParams, body: z.object({ password }) },
  remove: { params: idParams },
};

export type InviteUserInput = z.infer<typeof userSchemas.invite.body>;
export type CreateUserInput = z.infer<typeof userSchemas.create.body>;
export type UpdateUserInput = z.infer<typeof userSchemas.update.body>;
