import { randomUUID } from 'node:crypto';

import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';

import { env, isProduction } from '@/config/env.js';
import { logger } from '@/core/logger.js';
import { errorHandler, notFoundHandler } from '@/core/middleware/error-handler.js';
import { apiLimiter } from '@/core/middleware/rate-limit.js';
import { apiV1 } from '@/routes/v1.js';
import { uploadRoot } from '@/services/storage/storage.js';

const LOCALHOST = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/** Allow-list from CORS_ORIGINS; any localhost port is also allowed outside production. */
export const isAllowedOrigin = (origin: string): boolean => {
  const normalised = origin.replace(/\/+$/, '');
  return env.CORS_ORIGINS.includes(normalised) || (!isProduction && LOCALHOST.test(normalised));
};

export const createApp = (): Express => {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);
  app.set('query parser', 'extended');

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id = typeof incoming === 'string' && /^[\w-]{1,100}$/.test(incoming) ? incoming : randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url?.startsWith('/api/v1/health') ?? false },
      // Compact access logs: no headers (cookies/tokens) in the log stream.
      serializers: {
        req: (req: { id?: unknown; method?: string; url?: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url,
        }),
        res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      },
      customLogLevel: (_req, res, error) =>
        error || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
    }),
  );
  app.use(
    helmet({
      // The API serves JSON and uploaded images; images are embedded by the website on another origin.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(
    cors({
      origin: (origin, callback) => {
        // No Origin header: server-to-server (Next.js server components, curl) — not subject to CORS.
        callback(null, !origin || isAllowedOrigin(origin));
      },
      credentials: true,
      exposedHeaders: ['X-Request-Id', 'Content-Disposition'],
    }),
  );
  app.use(compression());
  app.use(cookieParser());
  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: true, limit: env.JSON_BODY_LIMIT }));

  app.use(
    '/uploads',
    express.static(uploadRoot, {
      maxAge: '30d',
      immutable: true,
      index: false,
      dotfiles: 'deny',
      fallthrough: false,
    }),
  );

  app.get('/', (_req, res) => {
    res.json({
      success: true,
      message: 'Join University API',
      data: { docs: '/api/v1/health' },
      meta: null,
    });
  });
  app.use('/api/v1', apiLimiter, apiV1);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};
