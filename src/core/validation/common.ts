import { isValidObjectId } from 'mongoose';
import { z } from 'zod';

/** Reusable zod building blocks shared by module schemas and the seed validator. */

export const objectId = z.string().refine((value) => isValidObjectId(value), 'Invalid id');
export const idParams = z.object({ id: objectId });

export const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens');
export const slugParams = z.object({ slug });

/** A site path such as `/`, `/about-us` or `/course/ba-hons-fashion`. */
export const sitePath = z
  .string()
  .trim()
  .max(300)
  .transform((value) => {
    const withSlash = value.startsWith('/') ? value : `/${value}`;
    return withSlash.length > 1 ? withSlash.replace(/\/+$/, '') : withSlash;
  })
  .pipe(z.string().regex(/^\/[A-Za-z0-9\-._~/[\]]*$/, 'Must be a site path like /about-us'));

/** Image reference: a public path (`/images/...`, `/uploads/...`) or an absolute http(s) URL. */
export const imageSrc = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine(
    (value) => value.startsWith('/') || /^https?:\/\//i.test(value),
    'Must be a /path or an http(s) URL',
  );

export const imageAsset = z.object({
  src: imageSrc,
  alt: z.string().trim().max(300).default(''),
});
export type ImageAsset = z.infer<typeof imageAsset>;

/** Link target: site path, absolute URL, mailto:, tel: or #anchor. */
export const href = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine(
    (value) => /^(\/|#|https?:\/\/|mailto:|tel:)/i.test(value),
    'Must be a /path, URL, mailto:, tel: or #anchor',
  );

export const navItem = z.object({
  label: z.string().trim().min(1).max(120),
  href,
  external: z.boolean().optional(),
});

/** Per-document SEO overrides (blog posts, courses). Field names match the page-seo collection. */
export const seoFields = z.object({
  metaTitle: z.string().trim().max(200).optional(),
  metaDescription: z.string().trim().max(320).optional(),
  canonicalUrl: z.string().trim().max(500).optional(),
  ogImageUrl: imageSrc.optional(),
  robotsIndex: z.boolean().default(true),
});
export type SeoFields = z.infer<typeof seoFields>;

/** `?page=&limit=` with sane bounds. */
export const pagination = (defaultLimit = 20, maxLimit = 100) =>
  z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(maxLimit).default(defaultLimit),
  });

/** Query-string boolean (`true`/`false`/`1`/`0`). */
export const queryBool = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

export const searchTerm = z.string().trim().max(200).optional();

/** Arbitrary JSON object (page sections, extras). */
export const jsonObject = z.record(z.string(), z.unknown());
