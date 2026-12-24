import { z } from 'zod';

import { loadEnvFile } from './load-env-file.js';

loadEnvFile();

/**
 * Every environment variable the API reads, validated once at start-up. A missing or malformed value stops the
 * process with a readable list instead of failing later at request time. `.env` is loaded with Node's
 * built-in process.loadEnvFile() (see load-env-file.ts), so there is no dotenv dependency.
 */

const bool = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((value) => ['true', '1', 'yes'].includes(value));
const csv = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  );
const optionalString = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? value : undefined));
const optionalUrl = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? value.replace(/\/+$/, '') : undefined))
  .pipe(z.url().optional());

/**
 * File types a visitor may attach to a public form (`FORM_UPLOAD_ALLOWED_TYPES` picks from these by extension). Each
 * extension lists the MIME types browsers send for it; an upload must match both.
 */
export const FORM_ATTACHMENT_TYPES = {
  pdf: ['application/pdf'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  odt: ['application/vnd.oasis.opendocument.text'],
  rtf: ['application/rtf', 'text/rtf'],
  txt: ['text/plain'],
  jpg: ['image/jpeg', 'image/jpg', 'image/pjpeg'],
  jpeg: ['image/jpeg', 'image/jpg', 'image/pjpeg'],
  png: ['image/png'],
  webp: ['image/webp'],
  gif: ['image/gif'],
  heic: ['image/heic'],
  heif: ['image/heif'],
} as const satisfies Record<string, readonly string[]>;
export type FormAttachmentExtension = keyof typeof FORM_ATTACHMENT_TYPES;
const FORM_ATTACHMENT_EXTENSIONS = Object.keys(FORM_ATTACHMENT_TYPES) as [
  FormAttachmentExtension,
  ...FormAttachmentExtension[],
];

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Number of reverse proxies in front of the app (for req.ip / rate limiting). 0 = none. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),

  // --- Database
  DATABASE_URI: z
    .string()
    .min(1, 'DATABASE_URI is required (mongodb:// or mongodb+srv:// connection string)'),
  DB_NAME: optionalString,
  /** Public DNS servers used only when the system resolver cannot resolve the SRV record of a mongodb+srv:// URI. */
  DNS_FALLBACK_SERVERS: optionalString,

  // --- Auth
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),
  COOKIE_DOMAIN: optionalString,
  /** `none` is needed when the admin dashboard and the API live on different sites (requires HTTPS). */
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  COOKIE_SECURE: bool.optional(),

  // --- HTTP
  CORS_ORIGINS: csv,
  PUBLIC_API_URL: optionalUrl,
  /** Admin dashboard origin, used for password-reset links. */
  ADMIN_URL: optionalUrl,
  /** Public website origin. */
  FRONTEND_URL: optionalUrl,
  RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().positive().default(15),
  RATE_LIMIT_AUTH_MAX: z.coerce.number().int().positive().default(20),
  RATE_LIMIT_FORMS_MAX: z.coerce.number().int().positive().default(10),
  RATE_LIMIT_API_MAX: z.coerce.number().int().positive().default(600),
  JSON_BODY_LIMIT: z.string().default('2mb'),

  // --- Uploads / media
  STORAGE_DRIVER: z.enum(['local']).default('local'),
  UPLOAD_DIR: z.string().default('uploads'),
  /**
   * Local development against the live database only: `user@host` of the jailed SFTP account whose start directory is
   * the server's UPLOAD_DIR. When set, files are written to (and deleted from) the server instead of this machine, so
   * records created locally point at files that exist on the live site. Leave empty on the server itself.
   */
  UPLOAD_SFTP_TARGET: optionalString,
  /** Private key for UPLOAD_SFTP_TARGET (`~` is expanded). */
  UPLOAD_SFTP_KEY: optionalString,
  UPLOAD_MAX_FILE_SIZE_MB: z.coerce.number().positive().default(10),
  UPLOAD_MAX_BATCH: z.coerce.number().int().positive().default(10),
  IMAGE_MAX_DIMENSION: z.coerce.number().int().min(200).max(6000).default(1600),
  IMAGE_WEBP_QUALITY: z.coerce.number().int().min(1).max(100).default(82),
  /** Single optional file on public forms (POST /forms, /career-enquiries), stored under UPLOAD_DIR/forms. */
  FORM_UPLOAD_MAX_FILE_SIZE_MB: z.coerce.number().positive().max(50).default(4),
  /** Comma-separated extensions, each one of FORM_ATTACHMENT_TYPES. */
  FORM_UPLOAD_ALLOWED_TYPES: z
    .string()
    .default('pdf,doc,docx,jpg,jpeg,png,webp')
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim().toLowerCase().replace(/^\./, ''))
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(FORM_ATTACHMENT_EXTENSIONS)).min(1)),

  // --- Email (no-op when MAIL_PROVIDER=none or unconfigured)
  MAIL_PROVIDER: z.enum(['none', 'smtp', 'gmail', 'sendgrid']).default('none'),
  MAIL_FROM: optionalString,
  MAIL_FROM_NAME: z.string().default('Join University'),
  SMTP_HOST: optionalString,
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: bool.optional(),
  /** Accept a self-signed or private TLS certificate on the SMTP server. */
  SMTP_ALLOW_SELF_SIGNED: bool.optional(),
  SMTP_USER: optionalString,
  SMTP_PASS: optionalString,
  SENDGRID_API_KEY: optionalString,
  /** Who is notified of contact-form messages and other website forms. */
  NOTIFY_EMAIL: optionalString,
  CAREERS_NOTIFY_EMAIL: optionalString,

  // --- Outgoing webhooks (CRM), optional
  CONTACT_WEBHOOK_URL: optionalUrl,
  CAREER_WEBHOOK_URL: optionalUrl,
  FORMS_DEFAULT_WEBHOOK_URL: optionalUrl,

  // --- Frontend on-demand revalidation (Next.js), optional
  FRONTEND_REVALIDATE_URL: optionalUrl,
  FRONTEND_REVALIDATE_SECRET: optionalString,

  // --- AIBlogWrite import, optional (disabled unless AIBLOGWRITE_DOMAIN is set)
  AIBLOGWRITE_DOMAIN: optionalString,
  AIBLOGWRITE_SERVER: z.string().default('https://admin.aiblogwrite.com'),

  // --- Cookieless visitor analytics (src/modules/analytics)
  ANALYTICS_ENABLED: bool.default(true),
  /** Shared secret the website's proxy sends (x-analytics-secret) when it reports crawler hits. */
  ANALYTICS_INGEST_SECRET: optionalString,
  /** Raw events and crawler hits expire after this many days (TTL index). */
  ANALYTICS_RETENTION_DAYS: z.coerce.number().int().min(30).max(1000).default(400),
  /** Extra hosts of the website (comma-separated) treated as internal referrers; FRONTEND_URL is always included. */
  ANALYTICS_SITE_HOSTS: csv,
  /** Per-IP limit for POST /analytics/collect within RATE_LIMIT_WINDOW_MINUTES. */
  RATE_LIMIT_ANALYTICS_MAX: z.coerce.number().int().positive().default(300),

  // --- Visitors report (src/modules/visitors): visits and crawler hits expire after this many days (TTL index)
  VISITOR_RETENTION_DAYS: z.coerce.number().int().min(7).max(1000).default(180),

  // --- AI / search visibility tracker (src/modules/visibility); every provider is optional ("not configured" = skipped)
  BUSINESS_DOMAIN: z.string().trim().default('joinuniversity.org.uk'),
  /** Comma-separated names/aliases looked for in answers, e.g. "Join University,JU". */
  BUSINESS_NAMES: z.string().default('Join University,JU'),
  /** 32 random bytes, base64: encrypts the provider credentials saved from the dashboard (Settings > Connections). */
  SETTINGS_ENCRYPTION_KEY: optionalString,
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  /** Brave Search API subscription token. */
  SEARCH_API_KEY: optionalString,
  /** Search Console property, e.g. `sc-domain:joinuniversity.org.uk` or `https://joinuniversity.org.uk/`. */
  GSC_SITE_URL: optionalString,
  GSC_CLIENT_EMAIL: optionalString,
  /** Service-account private key (PEM). Literal `\n` sequences are accepted. */
  GSC_PRIVATE_KEY: optionalString,
  BING_WEBMASTER_API_KEY: optionalString,
  BING_WEBMASTER_SITE_URL: optionalString,
  VISIBILITY_SCHEDULE_ENABLED: bool.default(false),
  /** 0-6 (0 = Sunday) or a day name; default Monday. */
  VISIBILITY_SCHEDULE_DAY: z.string().default('monday'),
  VISIBILITY_SCHEDULE_HOUR: z.coerce.number().int().min(0).max(23).default(6),
  VISIBILITY_SCHEDULE_TIMEZONE: z.string().default('Europe/London'),
  VISIBILITY_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
  VISIBILITY_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  VISIBILITY_LOCK_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(120),
  /** Optional per-provider limit overrides, e.g. `gemini.daily=200,brave.monthly=1000`. */
  VISIBILITY_QUOTA_LIMITS: optionalString,
});

export type Env = z.infer<typeof envSchema>;

// Empty values (`KEY=` in .env) count as unset, so defaults and optionals apply.
const definedEnv = Object.fromEntries(
  Object.entries(process.env).filter(([, value]) => value !== undefined && value.trim() !== ''),
);
const parsed = envSchema.safeParse(definedEnv);
if (!parsed.success) {
  const lines = parsed.error.issues.map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`);
  console.error(`Invalid environment configuration:\n${lines.join('\n')}\nSee .env.example.`);
  process.exit(1);
}

export const env: Readonly<Env> = Object.freeze(parsed.data);
export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
