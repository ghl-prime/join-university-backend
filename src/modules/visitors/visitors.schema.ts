import { z } from 'zod';

const trackId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Invalid id');
export const TRACK_ID = /^[A-Za-z0-9_-]{8,64}$/;
const shortText = (max: number) => z.string().trim().max(max).optional().catch(undefined);

/** Beacon bodies are tiny; anything larger is dropped. */
export const TRACK_MAX_BYTES = 8192;

/** Public: VisitorTracker on the website. Unknown fields are ignored; bad optional fields are dropped. */
export const trackBody = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('view'),
    sid: trackId,
    vid: trackId,
    path: z.string().trim().min(1).max(500).regex(/^\//, 'Path must start with /'),
    title: shortText(200),
    referrer: shortText(1000),
    utm: z
      .object({
        source: shortText(200),
        medium: shortText(200),
        campaign: shortText(200),
        term: shortText(200),
        content: shortText(200),
      })
      .partial()
      .default({}),
    clickIds: z
      .object({
        gclid: z.boolean().optional(),
        msclkid: z.boolean().optional(),
        fbclid: z.boolean().optional(),
      })
      .default({}),
    screen: shortText(20),
    language: shortText(35),
    webdriver: z.boolean().optional(),
  }),
  z.object({ type: z.literal('interact'), sid: trackId }),
]);

/** Server-to-server: the website's proxy reporting a crawler request. */
export const crawlerHitBody = z.object({
  userAgent: z.string().trim().min(1).max(500),
  path: z.string().trim().min(1).max(500),
  ip: z.string().trim().max(64).default(''),
  country: z.string().trim().max(2).default(''),
});

const isoDate = z.iso.datetime({ offset: true });
const optionalFilter = z.string().trim().max(200).optional();

const tz = z
  .string()
  .max(64)
  .default('UTC')
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, 'Unknown time zone');

export const visitorQuery = z.object({
  from: isoDate,
  to: isoDate,
  /** IANA time zone used to group "per day" (the admin's browser time zone). */
  tz,
  country: optionalFilter,
  channel: optionalFilter,
  source: optionalFilter,
  campaign: optionalFilter,
  device: optionalFilter,
  landing: optionalFilter,
  search: z.string().trim().max(100).optional(),
  leadsOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  kind: z.enum(['all', 'people', 'bots', 'unsure']).default('all'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type VisitorQuery = z.infer<typeof visitorQuery>;

export const crawlerQuery = z.object({
  from: isoDate,
  to: isoDate,
  tz,
  category: z.enum(['AI', 'Search', 'SEO', 'Social', 'Other']).optional(),
  name: optionalFilter,
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type CrawlerQuery = z.infer<typeof crawlerQuery>;
