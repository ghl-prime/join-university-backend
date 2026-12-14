import { endpoint } from '@/core/http/endpoint.js';
import { currentUserId } from '@/core/middleware/auth.js';
import { sendMailOrThrow } from '@/services/mail/mailer.js';
import { renderEmail } from '@/services/mail/templates.js';
import { postWebhook } from '@/services/webhook.js';

import { deliverySchemas } from './delivery.schema.js';
import { deliveryService } from './delivery.service.js';

export const deliveryController = {
  get: endpoint({}, async () => ({ data: await deliveryService.view() })),
  update: endpoint(deliverySchemas.update, async ({ body, req }) => ({
    message: 'Delivery settings saved',
    data: await deliveryService.update(body, currentUserId(req)),
  })),
  testEmail: endpoint(deliverySchemas.testEmail, async ({ body }) => {
    const { html, text } = renderEmail({
      heading: 'Test email',
      paragraphs: ['This is a test message from the Join University dashboard.', 'If you can read it, your email settings work.'],
    });
    try {
      await sendMailOrThrow({ to: body.to, subject: 'Join University: test email', text, html });
    } catch (error) {
      return { status: 502, message: `Could not send: ${error instanceof Error ? error.message : 'unknown error'}`, data: { ok: false } };
    }
    return { message: `Test email sent to ${body.to}`, data: { ok: true } };
  }),
  testWebhook: endpoint(deliverySchemas.testWebhook, async ({ body }) => {
    const result = await postWebhook(body.url, { test: true, source: 'Join University dashboard', sentAt: new Date().toISOString() });
    return {
      message: result.status === 'sent' ? `Webhook answered ${result.statusCode}` : `Webhook failed: ${result.error ?? result.statusCode}`,
      data: { ok: result.status === 'sent', statusCode: result.statusCode ?? null },
    };
  }),
};
