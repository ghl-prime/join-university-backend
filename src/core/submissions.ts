import type { Request } from 'express';
import { Schema } from 'mongoose';
import { z } from 'zod';

import { idParams, objectId, pagination, queryBool, searchTerm } from '@/core/validation/common.js';

/**
 * Building blocks shared by the three inbox collections (contacts, career enquiries, generic form submissions):
 * request metadata, the triage fields admins edit, list/export query schemas and the honeypot anti-spam field.
 */
export const SUBMISSION_STATUSES = ['new', 'in_progress', 'closed', 'spam'] as const;

export interface RequestMeta {
  pageUrl?: string;
  userAgent?: string;
  ip?: string;
}

export const requestMeta = (req: Request, pageUrl?: string): RequestMeta => ({
  pageUrl: pageUrl ?? req.get('referer') ?? '',
  userAgent: (req.get('user-agent') ?? '').slice(0, 500),
  ip: req.ip ?? '',
});

/** Mongoose fields every inbox document has. */
export const submissionTriageFields = {
  isRead: { type: Boolean, default: false, index: true },
  status: { type: String, enum: SUBMISSION_STATUSES, default: 'new', index: true },
  adminNotes: { type: String, default: '' },
  pageUrl: { type: String, default: '' },
  userAgent: { type: String, default: '' },
  ip: { type: String, default: '' },
  webhook: {
    type: new Schema(
      {
        status: { type: String, enum: ['sent', 'failed', 'skipped'], default: 'skipped' },
        url: String,
        statusCode: Number,
        error: String,
        sentAt: Date,
      },
      { _id: false },
    ),
  },
} as const;

/** Empty-string-tolerant optional text (HTML forms send ""). */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value ? value : undefined));

export const phoneNumber = z
  .string()
  .trim()
  .min(6, 'Please enter a valid phone number.')
  .max(30)
  .regex(/^[+()\d\s.-]+$/, 'Please enter a valid phone number.');

/**
 * multipart/form-data sends every text field as a string. `jsonField` accepts a JSON-encoded string where the schema
 * expects an array/object (e.g. `fields` on POST /forms); `checkboxTrue` accepts "true" / "on" / "1" for a required
 * checkbox. JSON bodies are unaffected.
 */
export const jsonField = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => {
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return value;
    }
  }, schema);

export const checkboxTrue = (message: string) =>
  z.preprocess(
    (value) =>
      typeof value === 'string' && ['true', 'on', '1', 'yes'].includes(value.trim().toLowerCase())
        ? true
        : value,
    z.literal(true, message),
  );

/** Hidden field real users leave empty; bots fill it. */
export const honeypot = { website: z.string().max(200).optional() };

export const inboxSchemas = {
  list: {
    query: pagination(25, 100).extend({
      unread: queryBool.optional(),
      status: z.enum(SUBMISSION_STATUSES).optional(),
      search: searchTerm,
    }),
  },
  export: {
    query: z.object({
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
      status: z.enum(SUBMISSION_STATUSES).optional(),
    }),
  },
  byId: { params: idParams },
  /** Bulk triage / delete from the dashboard list (at most 200 rows per request). */
  bulkUpdate: {
    body: z.object({
      ids: z.array(objectId).min(1).max(200),
      update: z
        .object({
          isRead: z.boolean(),
          status: z.enum(SUBMISSION_STATUSES),
        })
        .partial()
        .strict()
        .refine((v) => Object.keys(v).length > 0, 'Nothing to update'),
    }),
  },
  bulkDelete: { body: z.object({ ids: z.array(objectId).min(1).max(200) }) },
  update: {
    params: idParams,
    body: z
      .object({
        isRead: z.boolean(),
        status: z.enum(SUBMISSION_STATUSES),
        adminNotes: z.string().trim().max(5000),
      })
      .partial()
      .strict()
      .refine((v) => Object.keys(v).length > 0, 'Nothing to update'),
  },
};

export type InboxListQuery = z.infer<typeof inboxSchemas.list.query>;
export type InboxExportQuery = z.infer<typeof inboxSchemas.export.query>;
export type InboxUpdate = z.infer<typeof inboxSchemas.update.body>;

export const dateRange = (query: { from?: Date; to?: Date }) =>
  query.from || query.to
    ? { createdAt: { ...(query.from ? { $gte: query.from } : {}), ...(query.to ? { $lte: query.to } : {}) } }
    : {};
