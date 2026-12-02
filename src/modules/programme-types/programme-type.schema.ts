import { z } from 'zod';

import { href, idParams, imageSrc, slug } from '@/core/validation/common.js';

/**
 * Programme types (study levels / modes): the live WordPress `course-tag` taxonomy (Undergraduate, Postgraduate,
 * Foundation, Distance Learning, CERTHE, FdA/FdSc, HNC/HND) and the Home programme carousel cards (`homeProgrammes`
 * in the frontend's src/content/home.ts). Courses reference them by slug in `programmeTypes`.
 */
export const programmeTypeFields = z.object({
  name: z.string().trim().min(1).max(120),
  slug,
  description: z.string().trim().max(1000).optional(),
  /** Card icon (SVG under /images/icons or an uploaded file); null removes it. */
  iconSrc: imageSrc.nullable().optional(),
  /** Card link (the frontend has no per-type archive yet, so `/courses`). */
  href: href.optional(),
  order: z.number().int().min(0).optional(),
  /** Shown as a card in the Home programme carousel. */
  showOnHome: z.boolean().optional(),
  isActive: z.boolean().optional(),
});
export type ProgrammeTypeInput = z.infer<typeof programmeTypeFields>;

export const programmeTypeSchemas = {
  create: { body: programmeTypeFields.strict() },
  update: {
    params: idParams,
    body: programmeTypeFields
      .partial()
      .strict()
      .refine((v) => Object.keys(v).length > 0, 'Nothing to update'),
  },
  byId: { params: idParams },
};
