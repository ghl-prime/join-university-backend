import { logger } from '@/core/logger.js';

export interface WebhookDelivery {
  status: 'sent' | 'failed' | 'skipped';
  url?: string;
  statusCode?: number;
  error?: string;
  sentAt?: Date;
}

/** POSTs JSON to a CRM webhook (e.g. GoHighLevel). Never throws; the delivery result is stored on the record. */
export const postWebhook = async (url: string | undefined, body: unknown): Promise<WebhookDelivery> => {
  if (!url) return { status: 'skipped' };
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      const error = (await response.text().catch(() => '')).slice(0, 500);
      return { status: 'failed', url, statusCode: response.status, error, sentAt: new Date() };
    }
    return { status: 'sent', url, statusCode: response.status, sentAt: new Date() };
  } catch (error) {
    logger.warn({ err: error, url }, 'Webhook delivery failed');
    return {
      status: 'failed',
      url,
      error: error instanceof Error ? error.message : String(error),
      sentAt: new Date(),
    };
  }
};
