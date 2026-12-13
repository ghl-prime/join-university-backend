import { z } from 'zod';

import { idParams, imageSrc } from '@/core/validation/common.js';

/** Student reviews (Home "Read More Reviews on Google"), mirroring the frontend `Review` type (name, avatar, date, text). */
export const testimonialFields = z.object({
  name: z.string().trim().min(1).max(120),
  initial: z.string().trim().max(2).optional(),
  /** Relative label as shown on Google ("2 months ago"); the frontend derives it from `reviewedAt` when absent. */
  timeAgo: z.string().trim().max(60).optional(),
  /** Review date (ISO, e.g. `2026-10-30`). */
  reviewedAt: z.coerce.date().optional(),
  /** Some Google reviews are rating-only, so the text may be empty. */
  text: z.string().trim().max(3000),
  rating: z.number().int().min(1).max(5).optional(),
  avatarTone: z.enum(['navy', 'coral']).optional(),
  avatarUrl: imageSrc.optional(),
  source: z.enum(['google', 'manual']).optional(),
  sourceUrl: z.url().optional(),
  order: z.number().int().min(0).optional(),
  isPublished: z.boolean().optional(),
});
export type TestimonialInput = z.infer<typeof testimonialFields>;

export const testimonialSchemas = {
  publicList: { query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }) },
  byId: { params: idParams },
  create: { body: testimonialFields.strict() },
  update: {
    params: idParams,
    body: testimonialFields
      .partial()
      .strict()
      .refine((v) => Object.keys(v).length > 0, 'Nothing to update'),
  },
};
