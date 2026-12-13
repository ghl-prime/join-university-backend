import { createPrivateKey } from 'node:crypto';

import { z } from 'zod';

import { normaliseHost } from '../parsing/domain.js';

/** What can be configured from the dashboard, with the env variable each field falls back to. */
export const CONNECTION_IDS = ['gemini', 'brave', 'gsc', 'bing', 'business'] as const;
export type ConnectionId = (typeof CONNECTION_IDS)[number];

export interface FieldDef {
  name: string;
  label: string;
  envVar: string;
  /** Secret fields are never returned; only a masked hint. */
  secret: boolean;
  /** Needed for the connection to count as configured. */
  required: boolean;
  schema: z.ZodType<string>;
}

export interface ConnectionDef {
  id: ConnectionId;
  label: string;
  /** The business profile has no remote service to test. */
  testable: boolean;
  fields: readonly FieldDef[];
}

const token = (min: number) =>
  z
    .string()
    .trim()
    .min(min, 'Looks too short to be a valid key')
    .max(300, 'Too long')
    .regex(/^[\x21-\x7e]+$/, 'Must not contain spaces or special characters');

const httpUrl = z
  .string()
  .trim()
  .max(300)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' || url.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'Must be a full URL starting with https://');

/**
 * Accepts a PEM with real newlines, literal backslash-n (as in the service-account JSON) or flattened onto one line
 * (what a single-line input does to a pasted key); always returns the canonical multi-line form.
 */
export const normalisePem = (value: string): string => {
  const text = value.replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();
  const match = /^-----BEGIN ((?:RSA )?PRIVATE KEY)-----([\s\S]+?)-----END \1-----$/.exec(text);
  if (!match) return text;
  const lines = (match[2] ?? '').replace(/\s+/g, '').match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${match[1]}-----\n${lines.join('\n')}\n-----END ${match[1]}-----`;
};

const pem = z
  .string()
  .max(8000, 'Too long')
  .transform(normalisePem)
  .refine(
    (value) => /^-----BEGIN (RSA )?PRIVATE KEY-----\n[\s\S]+\n-----END (RSA )?PRIVATE KEY-----$/.test(value),
    'Paste the full private_key from the service-account JSON (-----BEGIN PRIVATE KEY----- ... -----END PRIVATE KEY-----)',
  )
  .refine((value) => {
    try {
      createPrivateKey(value);
      return true;
    } catch {
      return false;
    }
  }, 'This private key could not be parsed');

export const CONNECTIONS: readonly ConnectionDef[] = [
  {
    id: 'gemini',
    label: 'Gemini',
    testable: true,
    fields: [
      { name: 'apiKey', label: 'API key', envVar: 'GEMINI_API_KEY', secret: true, required: true, schema: token(20) },
      {
        name: 'model',
        label: 'Model',
        envVar: 'GEMINI_MODEL',
        secret: false,
        required: false,
        schema: z.string().trim().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/i, 'Use a model id such as gemini-2.5-flash'),
      },
    ],
  },
  {
    id: 'brave',
    label: 'Brave Search',
    testable: true,
    fields: [
      { name: 'apiKey', label: 'API key', envVar: 'SEARCH_API_KEY', secret: true, required: true, schema: token(10) },
    ],
  },
  {
    id: 'gsc',
    label: 'Google Search Console',
    testable: true,
    fields: [
      {
        name: 'siteUrl',
        label: 'Property',
        envVar: 'GSC_SITE_URL',
        secret: false,
        required: true,
        schema: z
          .string()
          .trim()
          .max(300)
          .refine(
            (v) => /^sc-domain:[a-z0-9.-]+\.[a-z]{2,}$/i.test(v) || httpUrl.safeParse(v).success,
            'Use sc-domain:example.com or the full property URL',
          ),
      },
      {
        name: 'clientEmail',
        label: 'Service account email',
        envVar: 'GSC_CLIENT_EMAIL',
        secret: false,
        required: true,
        schema: z.string().trim().max(254).pipe(z.email('Must be an email address')),
      },
      { name: 'privateKey', label: 'Private key', envVar: 'GSC_PRIVATE_KEY', secret: true, required: true, schema: pem },
    ],
  },
  {
    id: 'bing',
    label: 'Bing Webmaster Tools',
    testable: true,
    fields: [
      { name: 'apiKey', label: 'API key', envVar: 'BING_WEBMASTER_API_KEY', secret: true, required: true, schema: token(8) },
      { name: 'siteUrl', label: 'Site URL', envVar: 'BING_WEBMASTER_SITE_URL', secret: false, required: false, schema: httpUrl },
    ],
  },
  {
    id: 'business',
    label: 'Business profile',
    testable: false,
    fields: [
      {
        name: 'domain',
        label: 'Domain',
        envVar: 'BUSINESS_DOMAIN',
        secret: false,
        required: false,
        schema: z
          .string()
          .trim()
          .max(253)
          .refine((v) => normaliseHost(v) !== null, 'Must be a domain such as example.co.uk'),
      },
      {
        name: 'names',
        label: 'Names / aliases',
        envVar: 'BUSINESS_NAMES',
        secret: false,
        required: false,
        schema: z
          .string()
          .trim()
          .max(500)
          .refine((v) => {
            const names = v
              .split(',')
              .map((n) => n.trim())
              .filter(Boolean);
            return names.length >= 1 && names.length <= 20 && names.every((n) => n.length <= 80);
          }, 'Comma-separated, 1 to 20 names of up to 80 characters'),
      },
    ],
  },
];

export const getConnection = (id: ConnectionId): ConnectionDef => {
  const def = CONNECTIONS.find((c) => c.id === id);
  if (!def) throw new Error(`Unknown connection ${id}`);
  return def;
};

/** Authenticated data binding a ciphertext to its provider and field. */
export const credentialAad = (provider: ConnectionId, field: string): string =>
  `integration:${provider}:${field}`;

export const credentialKey = (provider: ConnectionId, field: string): string => `${provider}.${field}`;

/**
 * Body for PUT /:provider. Every field is optional: omitted or empty = unchanged (an empty non-secret field clears
 * its saved value). Unknown field names are rejected.
 */
export const connectionBodySchema = (provider: ConnectionId) => {
  const def = getConnection(provider);
  const shape: Record<string, z.ZodType> = {};
  for (const field of def.fields) {
    shape[field.name] = z.union([z.literal(''), field.schema]).optional();
  }
  return z.object({ values: z.object(shape).strict() }).strict();
};
