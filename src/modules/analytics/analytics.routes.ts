import express, { Router } from 'express';

import { analyticsLimiter } from '@/core/middleware/rate-limit.js';

import { analyticsAdminController as c, collect, crawler } from './analytics.controller.js';
import { COLLECT_MAX_BYTES } from './analytics.schema.js';

const beaconText = express.text({ type: 'text/plain', limit: COLLECT_MAX_BYTES });

/**
 * /api/v1/analytics — public, cookieless ingestion. `collect` takes website beacons (text/plain or JSON);
 * `crawler` is server-to-server from the website proxy and needs the x-analytics-secret header.
 */
export const analyticsPublicRoutes = Router()
  .post('/collect', analyticsLimiter, beaconText, collect)
  .post('/crawler', beaconText, crawler);

/** /api/v1/admin/analytics — read-only reports (editor and above). */
export const analyticsAdminRoutes = Router()
  .get('/report', c.report)
  .get('/overview', c.overview)
  .get('/timeseries', c.timeseries)
  .get('/pages', c.pages)
  .get('/entry-pages', c.entryPages)
  .get('/referrers', c.referrers)
  .get('/sources', c.sources)
  .get('/tech', c.tech)
  .get('/countries', c.countries)
  .get('/realtime', c.realtime)
  .get('/crawlers', c.crawlers)
  .get('/export', c.exportCsv);
