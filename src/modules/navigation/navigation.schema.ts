import { z } from 'zod';

import { href, jsonObject, navItem } from '@/core/validation/common.js';

const navKey = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use a key such as header or footer');

/**
 * A navigation menu: `header` (main nav + CTAs), `mobile-extra`, `footer` (link columns + footer copy in `extras`).
 * Mirrors src/content/navigation.ts in the frontend.
 */
export const navigationFields = z.object({
  key: navKey,
  label: z.string().trim().max(120).optional(),
  items: z.array(navItem).max(50).optional(),
  columns: z
    .array(z.object({ title: z.string().trim().min(1).max(120), items: z.array(navItem).max(50) }))
    .max(10)
    .optional(),
  ctas: z
    .array(
      z.object({ key: z.string().trim().min(1).max(60), label: z.string().trim().min(1).max(120), href }),
    )
    .max(10)
    .optional(),
  /** Free-form copy that belongs with the menu (footer about text, copyright, ...). */
  extras: jsonObject.optional(),
});
export type NavigationInput = z.infer<typeof navigationFields>;

export const navigationSchemas = {
  byKey: { params: z.object({ key: navKey }) },
  upsert: { params: z.object({ key: navKey }), body: navigationFields.omit({ key: true }).strict() },
};
