import { z } from 'zod';

import {
  idParams,
  imageAsset,
  pagination,
  queryBool,
  searchTerm,
  seoFields,
  slug,
  slugParams,
} from '@/core/validation/common.js';

/**
 * Course content, mirroring the frontend `Course` type (src/types/index.ts) so the website can render API data with
 * the components it already has. Document shapes carry no zod defaults (defaults live in the Mongoose model) so the
 * same objects work for create, partial update and seed validation.
 */

/** One block of a detail-page tab; `content` uses the frontend's tiny markup (lists, **bold**, [links](...)). */
export const courseBlock = z.discriminatedUnion('type', [
  z.object({ type: z.literal('heading'), text: z.string().max(500) }),
  z.object({ type: z.literal('text'), content: z.string().max(20_000) }),
  z.object({ type: z.literal('accordion'), title: z.string().max(500), content: z.string().max(20_000) }),
  z.object({ type: z.literal('chip'), text: z.string().max(200) }),
]);
export type CourseBlock = z.infer<typeof courseBlock>;

export const courseTab = z.object({
  label: z.string().trim().min(1).max(120),
  /** Each section is one card/container of blocks. */
  sections: z.array(z.array(courseBlock).max(100)).max(50),
});

export const curriculumModule = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().max(5000).optional(),
});

/** A label/value row from the live course "Quick facts" table (duration, study mode, fees, start dates...). */
export const courseFact = z.object({
  label: z.string().trim().min(1).max(120),
  value: z.string().trim().max(1000),
});

export const courseFields = z.object({
  slug,
  title: z.string().trim().min(1).max(300),
  /** Shorter label used in the Courses directory (defaults to `title`). */
  directoryTitle: z.string().trim().max(300).optional(),
  /** Course category name (must exist in course categories). */
  category: z.string().trim().min(1).max(120),
  /** Programme type slugs (must exist in programme types), e.g. ['postgraduate', 'distance-learning']. */
  programmeTypes: z.array(slug).max(10).optional(),
  /** Study level from the live site's course tags (Undergraduate - BSc (Hons), Postgraduate, FdA/FdSc ...). */
  level: z.string().trim().max(120).optional(),
  /** Quick-facts table rows (duration, study mode, campuses, start dates, fees, entry requirements ...). */
  facts: z.array(courseFact).max(40).optional(),
  /** Tuition fee rows (the `facts` whose label mentions a fee), for cards and filters. */
  fees: z.array(courseFact).max(10).optional(),
  /** `null` removes the image. */
  image: imageAsset.nullable().optional(),
  heroImage: imageAsset.nullable().optional(),
  description: z.string().trim().max(5000).optional(),
  duration: z.string().trim().max(300).optional(),
  highlights: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
  curriculum: z.array(curriculumModule).max(100).optional(),
  tabs: z.array(courseTab).max(20).optional(),
  /** Position in the Courses directory; null = not listed there. */
  directoryOrder: z.number().int().min(0).nullable().optional(),
  /** Position in the Home featured grid; null = not featured. */
  featuredOrder: z.number().int().min(0).nullable().optional(),
  /** The course's page on the old WordPress site (redirect mapping). */
  liveUrl: z.url().optional(),
  isPublished: z.boolean().optional(),
  seo: seoFields.partial().optional(),
});
export type CourseInput = z.infer<typeof courseFields>;

const listQuery = pagination(100, 200).extend({
  search: searchTerm,
  category: z.string().trim().max(120).optional(),
  /** Programme type slug, e.g. `postgraduate`. */
  programmeType: z.string().trim().toLowerCase().max(120).optional(),
});

export const courseSchemas = {
  publicList: {
    query: listQuery.extend({ featured: queryBool.optional(), directory: queryBool.optional() }),
  },
  publicBySlug: { params: slugParams },
  related: {
    params: slugParams,
    query: z.object({ limit: z.coerce.number().int().min(1).max(12).default(3) }),
  },
  adminList: {
    query: listQuery.extend({
      isPublished: queryBool.optional(),
      level: z.string().trim().max(120).optional(),
      /** Only courses in (true) / not in (false) the Home featured grid. */
      featured: queryBool.optional(),
      sort: z.enum(['order', 'title', '-title', 'updated', '-updated']).default('order'),
    }),
  },
  byId: { params: idParams },
  create: { body: courseFields.strict() },
  update: {
    params: idParams,
    body: courseFields
      .partial()
      .strict()
      .refine((v) => Object.keys(v).length > 0, 'Nothing to update'),
  },
};
