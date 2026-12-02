import { z } from 'zod';

import { idParams, imageSrc, objectId } from '@/core/validation/common.js';

const album = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Album keys look like life-at-ju');

/**
 * Photo/video tiles grouped by album: `life-at-ju` (Home "Life at JU" photo carousel), `video-shorts` (Home "Find Out
 * More About Us" self-hosted portrait clips: `src` is the MP4 path, e.g. `/videos/ju-short-1.mp4`; `youtubeId` stays
 * available for YouTube tiles). Same core fields as the source GalleryItem (type, upload, src, poster, width, height,
 * alt, order).
 */
export const galleryFields = z.object({
  album,
  type: z.enum(['photo', 'video']).optional(),
  src: imageSrc,
  upload: objectId.optional(),
  poster: imageSrc.optional(),
  youtubeId: z
    .string()
    .regex(/^[\w-]{6,20}$/)
    .optional(),
  title: z.string().trim().max(200).optional(),
  caption: z.string().trim().max(500).optional(),
  alt: z.string().trim().max(300).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  order: z.number().int().min(0).optional(),
  isPublished: z.boolean().optional(),
});
export type GalleryInput = z.infer<typeof galleryFields>;

export const gallerySchemas = {
  publicList: { query: z.object({ album: album.optional() }) },
  adminList: { query: z.object({ album: album.optional() }) },
  byId: { params: idParams },
  create: { body: galleryFields.strict() },
  /** multipart fields sent with `files`. */
  upload: { body: z.object({ album, alt: z.string().trim().max(300).optional() }) },
  update: {
    params: idParams,
    body: galleryFields
      .partial()
      .strict()
      .refine((v) => Object.keys(v).length > 0, 'Nothing to update'),
  },
  reorder: { body: z.object({ ids: z.array(objectId).min(1).max(500) }) },
};
