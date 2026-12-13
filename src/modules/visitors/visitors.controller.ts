import { createHash, timingSafeEqual } from 'node:crypto';

import type { Request, RequestHandler } from 'express';

import { env, isProduction } from '@/config/env.js';
import { AppError } from '@/core/http/app-error.js';
import { endpoint } from '@/core/http/endpoint.js';
import { ACCESS_COOKIE } from '@/modules/auth/auth.tokens.js';

import { fixHeaderText, normalizeCountry } from './visitors.classify.js';
import { TRACK_MAX_BYTES, crawlerHitBody, crawlerQuery, trackBody, visitorQuery } from './visitors.schema.js';
import * as visitors from './visitors.service.js';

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

/**
 * Who sent the request. Behind Cloudflare the real visitor IP and location come from its headers (city and region need
 * Cloudflare's "Add visitor location headers" managed transform). Without Cloudflare (local development) the IP falls
 * back to Express's req.ip.
 */
export const requestInfo = (req: Request): visitors.RequestInfo => ({
  ip: (req.get('cf-connecting-ip') ?? req.ip ?? '').trim().slice(0, 64),
  country: normalizeCountry(req.get('cf-ipcountry')),
  region: fixHeaderText(req.get('cf-region')),
  city: fixHeaderText(req.get('cf-ipcity')),
  userAgent: req.get('user-agent') ?? '',
});

/** POST /track: page views and interactions from the website's VisitorTracker. Always answers 204. */
export const track: RequestHandler = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const length = Number(req.get('content-length') ?? 0);
  // Signed-in dashboard users (staff checking the website) are not counted.
  if (
    length > TRACK_MAX_BYTES ||
    !originAllowed(req.get('origin')) ||
    (req.cookies as Record<string, unknown> | undefined)?.[ACCESS_COOKIE]
  ) {
    res.status(204).end();
    return;
  }
  const parsed = trackBody.safeParse(parseBeacon(req.body));
  if (!parsed.success) {
    res.status(204).end();
    return;
  }
  const body = parsed.data;
  if (body.type === 'interact') await visitors.recordInteraction(body.sid);
  else await visitors.recordView(body, requestInfo(req));
  res.status(204).end();
};

const sha = (value: string) => createHash('sha256').update(value).digest();
const secretMatches = (provided: string | undefined): boolean => {
  const expected = env.ANALYTICS_INGEST_SECRET;
  if (!expected || !provided) return false;
  return timingSafeEqual(sha(provided), sha(expected));
};

/** POST /track/crawler: server-to-server from the website proxy, authenticated by x-analytics-secret. */
export const crawlerHit: RequestHandler = async (req, res) => {
  if (!env.ANALYTICS_INGEST_SECRET) throw new AppError(503, 'Crawler ingest is not configured');
  if (!secretMatches(req.get('x-analytics-secret'))) throw AppError.unauthorized('Invalid ingest secret');
  const parsed = crawlerHitBody.safeParse(parseBeacon(req.body));
  if (!parsed.success) {
    res.status(204).end();
    return;
  }
  await visitors.recordCrawlerHit(parsed.data);
  res.status(204).end();
};

export const visitorsAdminController = {
  summary: endpoint({ query: visitorQuery }, async ({ query }) => ({
    data: await visitors.visitorSummary(query),
  })),
  list: endpoint({ query: visitorQuery }, async ({ query }) => ({ data: await visitors.listVisits(query) })),
  crawlers: endpoint({ query: crawlerQuery }, async ({ query }) => ({
    data: await visitors.crawlerReport(query),
  })),
};
