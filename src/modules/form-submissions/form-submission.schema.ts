import { z } from 'zod';

import { honeypot, jsonField, optionalText } from '@/core/submissions.js';
import { idParams } from '@/core/validation/common.js';

const formKey = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, 'formKey looks like newsletter or medical-foundation-application')
  .max(80);

/**
 * Generic website forms (anything that is not the contact or career form: future application forms, brochure
 * requests, newsletter...). Same document shape as the source backend's form submissions: an ordered list of
 * { key, label, value, type } answers, plus per-form settings (webhook, notification email).
 *
 * Sent as JSON, or as multipart/form-data with an optional file in `attachment`; in multipart, `fields` is a
 * JSON-encoded string (or bracket notation `fields[0][key]=...`).
 */
export const formSubmissionSchemas = {
  /** Extra list/export filter: only the submissions of one form. */
  filterShape: { formKey: formKey.optional() },
  submit: {
    body: z.object({
      formKey,
      formName: z.string().trim().min(1).max(200),
      fields: jsonField(
        z
          .array(
            z.object({
              key: z.string().trim().min(1).max(80),
              label: z.string().trim().min(1).max(300),
              value: z.union([z.string().max(10_000), z.number(), z.boolean()]).transform(String),
              type: z.string().trim().max(30).optional(),
            }),
          )
          .min(1)
          .max(100),
      ),
      pageUrl: optionalText(500),
      /** Visitor-tracker browser id (llc_vid cookie); links the submission to its visit on the Visitors page. */
      vid: optionalText(64),
      ...honeypot,
    }),
  },
  byId: { params: idParams },
  settingByKey: { params: z.object({ formKey }) },
  updateSetting: {
    params: z.object({ formKey }),
    body: z
      .object({
        formName: z.string().trim().min(1).max(200),
        webhookUrl: z.union([z.url(), z.literal('')]),
        webhookEnabled: z.boolean(),
        notifyEmail: z.union([z.email(), z.literal('')]),
      })
      .partial()
      .strict(),
  },
};

export type FormSubmissionInput = z.infer<typeof formSubmissionSchemas.submit.body>;
export type FormSettingInput = z.infer<typeof formSubmissionSchemas.updateSetting.body>;
