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
    ],
    censor: '[redacted]',
  },
  ...(isProduction
    ? {}
    : { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } } }),
});

export type Logger = typeof logger;
