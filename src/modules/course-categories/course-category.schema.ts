import { z } from 'zod';

import { idParams, imageAsset, seoFields, slug } from '@/core/validation/common.js';

/** Subject groupings of the Courses directory and the Home "Study Flexibly" chips. */
export const courseCategoryFields = z.object({
  name: z.string().trim().min(1).max(120),
  slug,
  description: z.string().trim().max(1000).optional(),
  /** Short card text on the website (Home subject cards, menus). */
  summary: z.string().trim().max(300).optional(),
  /** Card / menu image. */
  image: imageAsset.optional(),
  /** lucide icon name, e.g. "Briefcase". */
  icon: z.string().trim().max(40).regex(/^[A-Za-z0-9]*$/, 'Letters and digits only').optional(),
  order: z.number().int().min(0).optional(),
  /** Shown as a chip in the Home "Study Flexibly" section. */
  showOnHome: z.boolean().optional(),
  homeOrder: z.number().int().min(0).nullable().optional(),
  isActive: z.boolean().optional(),
  seo: seoFields.partial().optional(),
});
export type CourseCategoryInput = z.infer<typeof courseCategoryFields>;

export const courseCategorySchemas = {
  create: { body: courseCategoryFields.strict() },
  update: {
    params: idParams,
    body: courseCategoryFields
      .partial()
      .strict()
      .refine((v) => Object.keys(v).length > 0, 'Nothing to update'),
  },
  byId: { params: idParams },
};
