import { pino } from 'pino';

import { env, isProduction } from '@/config/env.js';

/**
 * Structured JSON logs in production; pretty, coloured lines in development when `pino-pretty` is installed.
 * Secrets that could appear in logged objects are redacted.
 */
export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'ju-backend' },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      '*.password',
      '*.newPassword',
      '*.currentPassword',
      '*.token',
      '*.refreshToken',
      '*.accessToken',
      // Visibility tracker provider credentials (also scrubbed from stored errors by modules/visibility/redact.ts)
      '*.apiKey',
      'apiKey',
      'privateKey',
      '*.*.apiKey',
      '*.*.privateKey',
      '*.ciphertext',
      '*.SETTINGS_ENCRYPTION_KEY',
      '*.GSC_CLIENT_EMAIL',
      '*.BING_WEBMASTER_SITE_URL',
      '*.privateKey',
      '*.clientEmail',
      '*.GEMINI_API_KEY',
      '*.SEARCH_API_KEY',
      '*.GSC_PRIVATE_KEY',
      '*.BING_WEBMASTER_API_KEY',
      '*.headers["x-goog-api-key"]',
      '*.headers["x-subscription-token"]',
    ],
    censor: '[redacted]',
  },
  ...(isProduction
    ? {}
    : { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } } }),
});

export type Logger = typeof logger;
