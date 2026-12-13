import { createHash, timingSafeEqual } from 'node:crypto';

import type { Request, RequestHandler } from 'express';

import { env, isProduction } from '@/config/env.js';
import { AppError } from '@/core/http/app-error.js';
import { endpoint } from '@/core/http/endpoint.js';
import { sendCsv, toCsv } from '@/core/utils/csv.js';

import { COLLECT_MAX_BYTES, collectBody, crawlerBody, exportKind, rangeQuery } from './analytics.schema.js';
import { analyticsService } from './analytics.service.js';

const LOCALHOST = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const originAllowed = (origin: string | undefined): boolean => {
  if (!origin) return true;
  const normalised = origin.replace(/\/+$/, '');
  return env.CORS_ORIGINS.includes(normalised) || (!isProduction && LOCALHOST.test(normalised));
};

/** sendBeacon posts `text/plain`; fetch may post JSON. */
const parseBeacon = (body: unknown): unknown => {
  if (typeof body !== 'string') return body;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
};

const userAgentOf = (req: Request) => (req.get('user-agent') ?? '').slice(0, 1000);

/** POST /analytics/collect — always answers 204 unless the payload is malformed (400). */
export const collect: RequestHandler = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const length = Number(req.get('content-length') ?? 0);
  if (length > COLLECT_MAX_BYTES || !originAllowed(req.get('origin'))) {
    res.status(204).end();
    return;
  }
  const parsed = collectBody.safeParse(parseBeacon(req.body));
  if (!parsed.success) throw new AppError(400, 'Invalid analytics event', { code: 'VALIDATION_ERROR' });
  await analyticsService.collect({
    body: parsed.data,
    ip: req.ip ?? '',
    userAgent: userAgentOf(req),
    headers: req.headers,
  });
  res.status(204).end();
};

const sha = (value: string) => createHash('sha256').update(value).digest();
const secretMatches = (provided: string | undefined): boolean => {
  const expected = env.ANALYTICS_INGEST_SECRET;
  if (!expected || !provided) return false;
  return timingSafeEqual(sha(provided), sha(expected));
};

/** POST /analytics/crawler — server-to-server from the website proxy, authenticated by x-analytics-secret. */
export const crawler: RequestHandler = async (req, res) => {
  if (!env.ANALYTICS_INGEST_SECRET) throw new AppError(503, 'Crawler ingest is not configured');
  if (!secretMatches(req.get('x-analytics-secret'))) throw AppError.unauthorized('Invalid ingest secret');
  const parsed = crawlerBody.safeParse(parseBeacon(req.body));
  if (!parsed.success) throw new AppError(400, 'Invalid crawler hit', { code: 'VALIDATION_ERROR' });
  await analyticsService.recordCrawlerHit(parsed.data.userAgent, parsed.data.path);
  res.status(204).end();
};

const range = { query: rangeQuery };

export const analyticsAdminController = {
  report: endpoint(range, async ({ query }) => ({
    data: await analyticsService.report(query, query.limit, query.interval),
  })),
  overview: endpoint(range, async ({ query }) => ({ data: await analyticsService.overview(query) })),
  timeseries: endpoint(range, async ({ query }) => ({
    data: await analyticsService.timeseries(query, query.interval),
  })),
  pages: endpoint(range, async ({ query }) => ({ data: await analyticsService.topPages(query, query.limit) })),
  entryPages: endpoint(range, async ({ query }) => ({
    data: await analyticsService.entryPages(query, query.limit),
  })),
  referrers: endpoint(range, async ({ query }) => ({
    data: await analyticsService.referrers(query, query.limit),
  })),
  sources: endpoint(range, async ({ query }) => ({ data: await analyticsService.sources(query, query.limit) })),
  tech: endpoint(range, async ({ query }) => ({ data: await analyticsService.tech(query) })),
  countries: endpoint(range, async ({ query }) => ({
    data: await analyticsService.countries(query, query.limit),
  })),
  realtime: endpoint({}, async () => ({ data: await analyticsService.realtime() })),
  crawlers: endpoint(range, async ({ query }) => ({
    data: await analyticsService.crawlers(query, query.limit),
  })),
  exportCsv: endpoint(range, async ({ query, req, res }) => {
    const kind = exportKind.parse(req.query.kind);
    const stamp = `${query.from.toISOString().slice(0, 10)}_${new Date(query.to.getTime() - 1).toISOString().slice(0, 10)}`;
    let csv: string;
    if (kind === 'daily') {
      const { points } = await analyticsService.timeseries(query, 'day');
      csv = toCsv(points, [
        { header: 'Date', value: (r) => r.key },
        { header: 'Visitors', value: (r) => r.visitors },
        { header: 'Sessions', value: (r) => r.sessions },
        { header: 'Pageviews', value: (r) => r.pageviews },
      ]);
    } else if (kind === 'pages') {
      const rows = await analyticsService.topPages(query, 100);
      csv = toCsv(rows, [
        { header: 'Path', value: (r) => r.path },
        { header: 'Title', value: (r) => r.title },
        { header: 'Pageviews', value: (r) => r.pageviews },
        { header: 'Unique visitors', value: (r) => r.uniqueVisitors },
        { header: 'Unique pageviews', value: (r) => r.uniquePageviews },
        { header: 'Entries', value: (r) => r.entries },
        { header: 'Avg time (s)', value: (r) => (r.avgTimeMs === null ? '' : Math.round(r.avgTimeMs / 1000)) },
      ]);
    } else if (kind === 'sources') {
      const { sources } = await analyticsService.sources(query, 100);
      csv = toCsv(sources, [
        { header: 'Channel', value: (r) => r.channel },
        { header: 'Source', value: (r) => r.name },
        { header: 'Sessions', value: (r) => r.sessions },
        { header: 'Visitors', value: (r) => r.visitors },
      ]);
    } else {
      const { byBot } = await analyticsService.crawlers(query, 100);
      csv = toCsv(byBot, [
        { header: 'Bot', value: (r) => r.bot },
        { header: 'Category', value: (r) => r.category },
        { header: 'AI', value: (r) => (r.ai ? 'yes' : 'no') },
        { header: 'Hits', value: (r) => r.hits },
        { header: 'Last seen', value: (r) => r.lastSeen },
      ]);
    }
    sendCsv(res, `analytics-${kind}_${stamp}.csv`, csv);
    return undefined;
  }),
};
