import { z } from 'zod';

const optionalEmail = z.union([z.email(), z.literal('')]);
const optionalUrl = z.union([z.url(), z.literal('')]);

/** Secrets: omit to keep the saved value, "" to clear it, text to replace it. */
export const deliveryFields = z.object({
  mail: z
    .object({
      provider: z.enum(['', 'none', 'smtp', 'gmail', 'sendgrid']),
      host: z.string().trim().max(200),
      port: z.coerce.number().int().min(1).max(65535).nullable(),
      secure: z.boolean().nullable(),
      allowSelfSigned: z.boolean().nullable(),
      user: z.string().trim().max(254),
      pass: z.string().max(500),
      sendgridKey: z.string().max(500),
      fromEmail: optionalEmail,
      fromName: z.string().trim().max(120),
    })
    .partial(),
  notify: z.object({ formsEmail: optionalEmail, careersEmail: optionalEmail }).partial(),
  webhooks: z
    .object({
      contactUrl: optionalUrl,
      contactEnabled: z.boolean(),
      careerUrl: optionalUrl,
      careerEnabled: z.boolean(),
      formsDefaultUrl: optionalUrl,
    })
    .partial(),
  adminUrl: optionalUrl,
});

export const deliverySchemas = {
  update: { body: deliveryFields.partial().strict() },
  testEmail: { body: z.object({ to: z.email() }) },
  testWebhook: { body: z.object({ url: z.url() }) },
};
export type DeliveryUpdate = z.infer<typeof deliverySchemas.update.body>;
