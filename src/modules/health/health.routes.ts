import { Router } from 'express';

import { isDatabaseReady } from '@/config/db.js';
import { endpoint } from '@/core/http/endpoint.js';
import { AppError } from '@/core/http/app-error.js';

const startedAt = new Date();

/** /api/v1/health — liveness (process up) and readiness (database connected). */
export const healthRoutes = Router()
  .get(
    '/',
    endpoint({}, () => ({
      data: {
        status: 'ok',
        uptimeSeconds: Math.round(process.uptime()),
        startedAt,
        version: process.env.npm_package_version,
      },
    })),
  )
  .get(
    '/ready',
    endpoint({}, () => {
      if (!isDatabaseReady()) throw new AppError(503, 'Database not connected');
      return { data: { status: 'ready', database: 'connected' } };
    }),
  );
