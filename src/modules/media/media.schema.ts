import { z } from 'zod';

import { idParams, pagination, searchTerm } from '@/core/validation/common.js';
import { OUTPUT_FORMATS } from '@/services/image.js';

/** Folder paths are lowercase, slash-separated segments: `courses`, `blog/2026`. */
export const folderPath = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) =>
    value
      .split('/')
      .map((segment) =>
        segment
          .trim()
          .replace(/[^a-z0-9-_ ]/g, '')
          .replace(/\s+/g, '-'),
      )
      .filter(Boolean)
      .join('/'),
  )
  .pipe(z.string().max(200));

export const mediaSchemas = {
  list: {
    query: pagination(24, 100).extend({
      search: searchTerm,
      type: z.enum(['image', 'application']).optional(),
      /** `__none__` selects files outside any folder. */
      folder: z.string().trim().max(200).optional(),
    }),
  },
  /** multipart/form-data fields sent with the files. */
  upload: {
    body: z.object({
      folder: folderPath.optional(),
      alt: z.string().trim().max(300).optional(),
      format: z.enum(OUTPUT_FORMATS).optional(),
      quality: z.coerce.number().int().min(1).max(100).optional(),
      maxDimension: z.coerce.number().int().min(200).max(4000).optional(),
    }),
  },
  update: {
    params: idParams,
    body: z
      .object({ alt: z.string().trim().max(300), folder: folderPath })
      .partial()
      .strict()
      .refine((v) => Object.keys(v).length > 0, 'Nothing to update'),
  },
  byId: { params: idParams },
  createFolder: { body: z.object({ path: folderPath.pipe(z.string().min(1, 'Enter a folder name')) }) },
  deleteFolder: {
    query: z.object({
      path: folderPath.pipe(z.string().min(1)),
      deleteFiles: z.enum(['true', 'false']).optional(),
    }),
  },
};
