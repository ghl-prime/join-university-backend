import { z } from 'zod';

import { href, imageAsset } from '@/core/validation/common.js';

/**
 * Site-wide settings — the frontend's `siteConfig` (src/lib/site-config.ts) plus business hours and the default
 * Open Graph image. One document with key `site`. (The source backend's dashboard-managed SMTP settings were dropped:
 * mail is configured by environment variables only.)
 */
const phone = z.object({ display: z.string().trim().min(1).max(40), href });

export const siteSettingsFields = z.object({
  name: z.string().trim().min(1).max(120),
  shortName: z.string().trim().max(20).optional(),
  title: z.string().trim().max(200).optional(),
  description: z.string().trim().max(500).optional(),
  url: z.url().optional(),
  locale: z.string().trim().max(10).optional(),
  founded: z.number().int().min(1900).max(2100).optional(),
  phone: phone.optional(),
  phones: z.array(phone).max(10).optional(),
  email: z.email().optional(),
  address: z.string().trim().max(300).optional(),
  whatsapp: z
    .object({
      display: z.string().trim().max(40),
      number: z
        .string()
        .trim()
        .regex(/^\d{6,20}$/),
      href,
    })
    .optional(),
  /** Company and VAT registration line shown in the footer. */
  companyRegistration: z.string().trim().max(300).optional(),
  developer: z.string().trim().max(200).optional(),
  socials: z.record(z.string().regex(/^[a-z]+$/), z.url()).optional(),
  youtubeShorts: z.url().optional(),
  googleReviews: z
    .object({
      rating: z.string().trim().max(10),
      count: z.string().trim().max(60),
      url: z.url(),
      /** Business name and avatar shown in the Home reviews summary card. */
      name: z.string().trim().max(120).optional(),
      avatar: imageAsset.optional(),
      writeReviewLabel: z.string().trim().max(60).optional(),
    })
    .optional(),
  businessHours: z.array(z.string().trim().max(120)).max(10).optional(),
  defaultOgImage: imageAsset.optional(),
  themeColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
});
export type SiteSettingsInput = z.infer<typeof siteSettingsFields>;

/**
 * Custom code: snippets (Google Tag Manager, Search Console / Bing verification tags, chat widgets, pixels) the public
 * website places on every page. Stored on the `site` settings document, edited on its own screen and endpoint.
 */
export const CUSTOM_CODE_PLACEMENTS = ['head', 'body-start', 'body-end'] as const;
export const CUSTOM_CODE_MAX_SNIPPETS = 30;
export const CUSTOM_CODE_MAX_LENGTH = 20000;

export const customCodeSnippet = z.object({
  /** Kept across saves; the server assigns one to a new snippet. */
  id: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,64}$/, 'Invalid id')
    .optional(),
  name: z.string().trim().min(1, 'Give the snippet a name').max(120),
  placement: z.enum(CUSTOM_CODE_PLACEMENTS),
  code: z.string().trim().min(1, 'Paste the code').max(CUSTOM_CODE_MAX_LENGTH),
  enabled: z.boolean().default(true),
});
export type CustomCodeSnippetInput = z.infer<typeof customCodeSnippet>;

export const settingsSchemas = {
  replace: { body: siteSettingsFields.strict() },
  patch: {
    body: siteSettingsFields
      .partial()
      .strict()
      .refine((v) => Object.keys(v).length > 0, 'Nothing to update'),
  },
  customCode: {
    body: z
      .object({
        customCode: z
          .array(customCodeSnippet)
          .max(CUSTOM_CODE_MAX_SNIPPETS, `At most ${CUSTOM_CODE_MAX_SNIPPETS} snippets`),
      })
      .strict()
      .refine(
        (v) => {
          const ids = v.customCode.map((s) => s.id).filter(Boolean);
          return new Set(ids).size === ids.length;
        },
        { error: 'Two snippets have the same id', path: ['customCode'] },
      ),
  },
};
