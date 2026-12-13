import express, { Router } from 'express';

import { analyticsLimiter } from '@/core/middleware/rate-limit.js';

import { crawlerHit, track, visitorsAdminController as c } from './visitors.controller.js';
import { TRACK_MAX_BYTES } from './visitors.schema.js';

const beaconText = express.text({ type: 'text/plain', limit: TRACK_MAX_BYTES });

/**
 * /api/v1/track: public ingestion. `POST /` takes website beacons (text/plain or JSON); `POST /crawler` is
 * server-to-server from the website proxy and needs the x-analytics-secret header.
 */
export const visitorsPublicRoutes = Router()
  .post('/', analyticsLimiter, beaconText, track)
  .post('/crawler', beaconText, crawlerHit);

/** /api/v1/admin/visitors: read-only reports (editor and above). */
export const visitorsAdminRoutes = Router()
  .get('/summary', c.summary)
  .get('/crawlers', c.crawlers)
  .get('/', c.list);
