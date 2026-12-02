import { z } from 'zod';

import { idParams, imageAsset, objectId, slug } from '@/core/validation/common.js';

/** One block of a member's full bio (the "Read more" popup): a paragraph, a sub-heading or a bullet list. */
export const bioBlock = z.discriminatedUnion('type', [
  z.object({ type: z.literal('p'), text: z.string().trim().min(1).max(5000) }),
  z.object({ type: z.literal('heading'), text: z.string().trim().min(1).max(300) }),
  z.object({ type: z.literal('list'), items: z.array(z.string().trim().min(1).max(500)).min(1).max(50) }),
]);
export type BioBlock = z.infer<typeof bioBlock>;

/**
 * About page "Meet Our Experts" cards, mirroring the frontend `TeamMember` type (src/content/about-us.ts). The section
 * heading/intro stays in `pages` (about-us → `meetOurExperts`); the members live here so they can be edited/reordered.
 */
export const teamMemberFields = z.object({
  /** Stable key (from the name), used for idempotent seeding and as a React key. */
  slug,
  name: z.string().trim().min(1).max(120),
  role: z.string().trim().min(1).max(200),
  company: z.string().trim().max(200).optional(),
  photo: imageAsset,
  /** Card teaser (may end with an ellipsis, as on the live card). */
  summary: z.string().trim().max(2000).optional(),
  bio: z.array(bioBlock).max(50).optional(),
  order: z.number().int().min(0).optional(),
  isPublished: z.boolean().optional(),
});
export type TeamMemberInput = z.infer<typeof teamMemberFields>;

export const teamMemberSchemas = {
  byId: { params: idParams },
  create: { body: teamMemberFields.strict() },
  update: {
    params: idParams,
    body: teamMemberFields
      .partial()
      .strict()
      .refine((v) => Object.keys(v).length > 0, 'Nothing to update'),
  },
  reorder: { body: z.object({ ids: z.array(objectId).min(1).max(200) }) },
};
