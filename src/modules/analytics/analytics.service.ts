import { randomUUID } from 'node:crypto';

import type { PipelineStage } from 'mongoose';

import { env } from '@/config/env.js';
import { logger } from '@/core/logger.js';

import {
  EXCLUDED_PATH,
  browserFamily,
  classifySource,
  cleanReferrer,
  deviceType,
  hostOf,
  isBot,
  matchCrawler,
  normaliseUrl,
  osFamily,
} from './analytics.classify.js';
import { AnalyticsCrawlerHit, AnalyticsEvent, AnalyticsSalt } from './analytics.model.js';
import { entryPagesPipeline, pageStatsPipeline, shapePageRows } from './analytics.pages.js';
import { createSaltProvider, hashVisitor } from './analytics.salt.js';
import type { CollectBody, DateRange } from './analytics.schema.js';

const SESSION_GAP_MS = 30 * 60_000;
const REALTIME_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

/** Hosts of the website itself: self-referrals are internal navigation, not a traffic source. */
const siteHosts = [
  ...new Set(
    [env.FRONTEND_URL, ...env.CORS_ORIGINS, ...env.ANALYTICS_SITE_HOSTS.map((h) => (h.includes('://') ? h : `https://${h}`))]
      .map((url) => hostOf(url))
      .filter((host): host is string => Boolean(host)),
  ),
];

const currentSalt = createSaltProvider({
  get: async (day) => (await AnalyticsSalt.findOne({ day }).lean())?.salt ?? null,
  create: async (day, salt) => {
    const doc = await AnalyticsSalt.findOneAndUpdate(
      { day },
      { $setOnInsert: { day, salt } },
      { upsert: true, new: true, lean: true },
    );
    return doc?.salt ?? salt;
  },
  pruneBefore: async (day) => {
    await AnalyticsSalt.deleteMany({ day: { $lt: day } });
  },
});

/** Two-letter country from a CDN / proxy header (Cloudflare, Vercel, CloudFront); no GeoIP lookup. */
export const countryFromHeaders = (headers: Record<string, string | string[] | undefined>): string | null => {
  for (const name of ['cf-ipcountry', 'x-vercel-ip-country', 'cloudfront-viewer-country', 'x-country-code']) {
    const raw = headers[name];
    const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toUpperCase();
    if (value && /^[A-Z]{2}$/.test(value) && value !== 'XX' && value !== 'T1') return value;
  }
  return null;
};

/** Do Not Track / Global Privacy Control. */
export const optedOut = (headers: Record<string, string | string[] | undefined>): boolean =>
  headers.dnt === '1' || headers['sec-gpc'] === '1';

export interface CollectContext {
  body: CollectBody;
  ip: string;
  userAgent: string;
  headers: Record<string, string | string[] | undefined>;
  now?: Date;
}

/** Records one beacon. Returns false when it was ignored (bot, opt-out, excluded path, unknown session). */
const collect = async ({ body, ip, userAgent, headers, now = new Date() }: CollectContext): Promise<boolean> => {
  if (!env.ANALYTICS_ENABLED || optedOut(headers) || isBot(userAgent)) return false;
  const url = normaliseUrl(body.url);
  if (!url || EXCLUDED_PATH.test(url.path)) return false;

  const visitorId = hashVisitor(await currentSalt(), ip, userAgent);
  const last = await AnalyticsEvent.findOne({ visitorId, ts: { $gte: new Date(now.getTime() - SESSION_GAP_MS) } })
    .sort({ ts: -1 })
    .select('sessionId')
    .lean();

  if (body.type === 'engagement') {
    if (!last || !body.durationMs) return false;
  }
  const isEntry = body.type === 'pageview' && !last;
  const source = classifySource({
    referrer: isEntry ? body.referrer : null,
    utmSource: url.utmSource,
    utmMedium: url.utmMedium,
    siteHosts,
  });

  await AnalyticsEvent.create({
    type: body.type,
    ts: now,
    visitorId,
    sessionId: last?.sessionId ?? randomUUID(),
    isEntry,
    path: url.path,
    title: body.type === 'pageview' ? body.title?.slice(0, 300) || null : null,
    referrer: isEntry ? cleanReferrer(body.referrer) : null,
    referrerHost: isEntry ? source.referrerHost : null,
    channel: isEntry ? source.channel : 'internal',
    sourceName: isEntry ? source.name : null,
    utmSource: url.utmSource,
    utmMedium: url.utmMedium,
    utmCampaign: url.utmCampaign,
    device: deviceType(body.screenWidth, userAgent),
    browser: browserFamily(userAgent),
    os: osFamily(userAgent),
    country: countryFromHeaders(headers),
    durationMs: body.type === 'engagement' ? body.durationMs : null,
  });
  return true;
};

/** Records a crawler request reported by the website proxy. Unknown user agents are ignored. */
const recordCrawlerHit = async (userAgent: string, rawPath: string, now = new Date()): Promise<boolean> => {
  if (!env.ANALYTICS_ENABLED) return false;
  const crawler = matchCrawler(userAgent);
  const url = normaliseUrl(rawPath);
  if (!crawler || !url || EXCLUDED_PATH.test(url.path)) return false;
  await AnalyticsCrawlerHit.create({
    ts: now,
    bot: crawler.name,
    category: crawler.category,
    ai: crawler.ai,
    path: url.path,
  });
  return true;
};

// ------------------------------------------------------------------------------------------- Reports

const inRange = (range: Pick<DateRange, 'from' | 'to'>, extra: Record<string, unknown> = {}) => ({
  $match: { ts: { $gte: range.from, $lt: range.to }, ...extra },
});
const entries = (range: DateRange) => inRange(range, { type: 'pageview', isEntry: true });

interface Summary {
  visitors: number;
  sessions: number;
  pageviews: number;
  viewsPerSession: number;
  bounceRate: number;
  avgEngagementMs: number;
}

const summary = async (range: Pick<DateRange, 'from' | 'to'>): Promise<Summary> => {
  const [row] = await AnalyticsEvent.aggregate<{
    visitors: number;
    sessions: number;
    pageviews: number;
    bounces: number;
    engaged: number;
  }>([
    inRange(range),
    {
      $group: {
        _id: '$sessionId',
        visitor: { $first: '$visitorId' },
        views: { $sum: { $cond: [{ $eq: ['$type', 'pageview'] }, 1, 0] } },
        engaged: { $sum: { $ifNull: ['$durationMs', 0] } },
      },
    },
    { $match: { views: { $gt: 0 } } },
    {
      $group: {
        _id: '$visitor',
        sessions: { $sum: 1 },
        views: { $sum: '$views' },
        bounces: { $sum: { $cond: [{ $eq: ['$views', 1] }, 1, 0] } },
        engaged: { $sum: '$engaged' },
      },
    },
    {
      $group: {
        _id: null,
        visitors: { $sum: 1 },
        sessions: { $sum: '$sessions' },
        pageviews: { $sum: '$views' },
        bounces: { $sum: '$bounces' },
        engaged: { $sum: '$engaged' },
      },
    },
  ]);
  const sessions = row?.sessions ?? 0;
  return {
    visitors: row?.visitors ?? 0,
    sessions,
    pageviews: row?.pageviews ?? 0,
    viewsPerSession: sessions ? round((row?.pageviews ?? 0) / sessions, 2) : 0,
    bounceRate: sessions ? round((row?.bounces ?? 0) / sessions, 4) : 0,
    avgEngagementMs: sessions ? Math.round((row?.engaged ?? 0) / sessions) : 0,
  };
};

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
const change = (current: number, previous: number): number | null =>
  previous ? round((current - previous) / previous, 4) : null;

const overview = async (range: DateRange) => {
  const length = range.to.getTime() - range.from.getTime();
  const previousRange = { from: new Date(range.from.getTime() - length), to: range.from };
  const [current, previous] = await Promise.all([summary(range), summary(previousRange)]);
  const keys = Object.keys(current) as (keyof Summary)[];
  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString(), days: range.days },
    current,
    previous,
    change: Object.fromEntries(keys.map((k) => [k, change(current[k], previous[k])])) as Record<
      keyof Summary,
      number | null
    >,
  };
};

const bucketKey = (date: Date, interval: 'day' | 'hour') =>
  interval === 'day' ? date.toISOString().slice(0, 10) : `${date.toISOString().slice(0, 13)}:00`;

const timeseries = async (range: DateRange, requested?: 'day' | 'hour') => {
  const interval = requested === 'hour' && range.days <= 31 ? 'hour' : requested === 'hour' ? 'day' : (requested ?? (range.days <= 2 ? 'hour' : 'day'));
  const format = interval === 'day' ? '%Y-%m-%d' : '%Y-%m-%dT%H:00';
  const rows = await AnalyticsEvent.aggregate<{ _id: string; pageviews: number; visitors: string[]; sessions: string[] }>([
    inRange(range, { type: 'pageview' }),
    {
      $group: {
        _id: { $dateToString: { date: '$ts', format, timezone: 'UTC' } },
        pageviews: { $sum: 1 },
        visitors: { $addToSet: '$visitorId' },
        sessions: { $addToSet: '$sessionId' },
      },
    },
  ]);
  const byKey = new Map(rows.map((r) => [r._id, r]));
  const step = interval === 'day' ? DAY_MS : 3_600_000;
  const points = [];
  for (let t = range.from.getTime(); t < range.to.getTime(); t += step) {
    const key = bucketKey(new Date(t), interval);
    const row = byKey.get(key);
    points.push({
      key,
      pageviews: row?.pageviews ?? 0,
      visitors: row?.visitors.length ?? 0,
      sessions: row?.sessions.length ?? 0,
    });
  }
  return { interval, points };
};

/** Per-page report: views, unique visitors (per day), unique views, entries, avg time. See analytics.pages.ts. */
const topPages = async (range: DateRange, limit: number) =>
  shapePageRows(await AnalyticsEvent.aggregate([inRange(range), ...pageStatsPipeline(limit)]));

/** Sessions grouped by an entry-pageview field. */
const entryBreakdown = async (range: DateRange, field: string, limit: number, extra: Record<string, unknown> = {}) => {
  const rows = await AnalyticsEvent.aggregate<{
    _id: string | null;
    sessions: number;
    visitors: string[];
    channel: string;
    sourceName: string | null;
  }>([
    entries(range),
    ...(Object.keys(extra).length ? [{ $match: extra } as PipelineStage] : []),
    {
      $group: {
        _id: `$${field}`,
        sessions: { $sum: 1 },
        visitors: { $addToSet: '$visitorId' },
        channel: { $first: '$channel' },
        sourceName: { $first: '$sourceName' },
      },
    },
    { $sort: { sessions: -1, _id: 1 } },
    { $limit: limit },
  ]);
  return rows.map((r) => ({
    key: r._id,
    sessions: r.sessions,
    visitors: r.visitors.length,
    channel: r.channel,
    sourceName: r.sourceName,
  }));
};

const entryPages = async (range: DateRange, limit: number) =>
  (
    await AnalyticsEvent.aggregate<{ _id: string; sessions: number; uniqueVisitors: number }>([
      entries(range),
      ...entryPagesPipeline(limit),
    ])
  ).map((r) => ({
    path: r._id ?? '/',
    sessions: r.sessions,
    visitors: r.uniqueVisitors,
    uniqueVisitors: r.uniqueVisitors,
  }));

const referrers = async (range: DateRange, limit: number) =>
  (await entryBreakdown(range, 'referrerHost', limit, { referrerHost: { $ne: null } })).map((r) => ({
    host: r.key ?? '',
    channel: r.channel,
    name: r.sourceName,
    sessions: r.sessions,
    visitors: r.visitors,
  }));

const sources = async (range: DateRange, limit: number) => {
  const [channels, names] = await Promise.all([
    entryBreakdown(range, 'channel', 20),
    AnalyticsEvent.aggregate<{ _id: { channel: string; name: string | null }; sessions: number; visitors: string[] }>([
      entries(range),
      { $match: { channel: { $ne: 'direct' } } },
      {
        $group: {
          _id: { channel: '$channel', name: '$sourceName' },
          sessions: { $sum: 1 },
          visitors: { $addToSet: '$visitorId' },
        },
      },
      { $sort: { sessions: -1 } },
      { $limit: Math.max(limit, 50) },
    ]),
  ]);
  const detailed = names.map((r) => ({
    channel: r._id.channel,
    name: r._id.name ?? r._id.channel,
    sessions: r.sessions,
    visitors: r.visitors.length,
  }));
  return {
    channels: channels.map((c) => ({ channel: c.key ?? 'direct', sessions: c.sessions, visitors: c.visitors })),
    sources: detailed.slice(0, limit),
    aiAssistants: detailed.filter((s) => s.channel === 'ai'),
  };
};

const tech = async (range: DateRange) => {
  const [devices, browsers, os] = await Promise.all([
    entryBreakdown(range, 'device', 10),
    entryBreakdown(range, 'browser', 10),
    entryBreakdown(range, 'os', 10),
  ]);
  const shape = (rows: Awaited<ReturnType<typeof entryBreakdown>>) =>
    rows.map((r) => ({ name: r.key ?? 'Other', sessions: r.sessions, visitors: r.visitors }));
  return { devices: shape(devices), browsers: shape(browsers), os: shape(os) };
};

const countries = async (range: DateRange, limit: number) =>
  (await entryBreakdown(range, 'country', limit)).map((r) => ({
    country: r.key,
    sessions: r.sessions,
    visitors: r.visitors,
  }));

const realtime = async (now = new Date()) => {
  const since = new Date(now.getTime() - REALTIME_MS);
  const [pages, pageviews30m] = await Promise.all([
    AnalyticsEvent.aggregate<{ _id: string; visitors: number }>([
      { $match: { ts: { $gte: since } } },
      { $sort: { ts: -1 } },
      { $group: { _id: '$visitorId', path: { $first: '$path' } } },
      { $group: { _id: '$path', visitors: { $sum: 1 } } },
      { $sort: { visitors: -1, _id: 1 } },
      { $limit: 20 },
    ]),
    AnalyticsEvent.countDocuments({ type: 'pageview', ts: { $gte: new Date(now.getTime() - 30 * 60_000) } }),
  ]);
  return {
    activeVisitors: pages.reduce((sum, p) => sum + p.visitors, 0),
    pageviewsLast30Minutes: pageviews30m,
    pages: pages.map((p) => ({ path: p._id, visitors: p.visitors })),
    windowMinutes: REALTIME_MS / 60_000,
  };
};

const crawlers = async (range: DateRange, limit: number) => {
  const match = { $match: { ts: { $gte: range.from, $lt: range.to } } };
  const [byBot, byPath, byDay] = await Promise.all([
    AnalyticsCrawlerHit.aggregate<{ _id: string; hits: number; category: string; ai: boolean; lastSeen: Date }>([
      match,
      {
        $group: {
          _id: '$bot',
          hits: { $sum: 1 },
          category: { $first: '$category' },
          ai: { $first: '$ai' },
          lastSeen: { $max: '$ts' },
        },
      },
      { $sort: { hits: -1 } },
    ]),
    AnalyticsCrawlerHit.aggregate<{ _id: string; hits: number; aiHits: number; bots: string[] }>([
      match,
      {
        $group: {
          _id: '$path',
          hits: { $sum: 1 },
          aiHits: { $sum: { $cond: ['$ai', 1, 0] } },
          bots: { $addToSet: '$bot' },
        },
      },
      { $sort: { hits: -1, _id: 1 } },
      { $limit: limit },
    ]),
    AnalyticsCrawlerHit.aggregate<{ _id: string; hits: number; aiHits: number }>([
      match,
      {
        $group: {
          _id: { $dateToString: { date: '$ts', format: '%Y-%m-%d', timezone: 'UTC' } },
          hits: { $sum: 1 },
          aiHits: { $sum: { $cond: ['$ai', 1, 0] } },
        },
      },
    ]),
  ]);
  const days = new Map(byDay.map((d) => [d._id, d]));
  const series = [];
  for (let t = range.from.getTime(); t < range.to.getTime(); t += DAY_MS) {
    const key = bucketKey(new Date(t), 'day');
    series.push({ key, hits: days.get(key)?.hits ?? 0, aiHits: days.get(key)?.aiHits ?? 0 });
  }
  return {
    total: byBot.reduce((sum, b) => sum + b.hits, 0),
    aiTotal: byBot.filter((b) => b.ai).reduce((sum, b) => sum + b.hits, 0),
    byBot: byBot.map((b) => ({ bot: b._id, hits: b.hits, category: b.category, ai: b.ai, lastSeen: b.lastSeen })),
    byPath: byPath.map((p) => ({ path: p._id, hits: p.hits, aiHits: p.aiHits, bots: p.bots.sort() })),
    byDay: series,
    ingestConfigured: Boolean(env.ANALYTICS_INGEST_SECRET),
  };
};

/** Everything the dashboard screen needs for one range in a single round trip. */
const report = async (range: DateRange, limit: number, interval?: 'day' | 'hour') => {
  const [ov, series, pages, entry, refs, src, devices, geo] = await Promise.all([
    overview(range),
    timeseries(range, interval),
    topPages(range, limit),
    entryPages(range, limit),
    referrers(range, limit),
    sources(range, limit),
    tech(range),
    countries(range, limit),
  ]);
  return {
    overview: ov,
    timeseries: series,
    pages,
    entryPages: entry,
    referrers: refs,
    sources: src,
    tech: devices,
    countries: geo,
    enabled: env.ANALYTICS_ENABLED,
  };
};

/**
 * Website traffic from AI assistants for the AI visibility overview. Kept separate from answer mentions: these are
 * visits referred by AI assistants and requests made by AI crawlers.
 */
const aiTrafficSummary = async (days = 30, now = new Date()) => {
  try {
    const to = now;
    const from = new Date(now.getTime() - days * DAY_MS);
    const [referrals, bots] = await Promise.all([
      AnalyticsEvent.aggregate<{ _id: string | null; sessions: number }>([
        { $match: { ts: { $gte: from, $lt: to }, type: 'pageview', isEntry: true, channel: 'ai' } },
        { $group: { _id: '$sourceName', sessions: { $sum: 1 } } },
        { $sort: { sessions: -1 } },
      ]),
      AnalyticsCrawlerHit.aggregate<{ _id: string; hits: number }>([
        { $match: { ts: { $gte: from, $lt: to }, ai: true } },
        { $group: { _id: '$bot', hits: { $sum: 1 } } },
        { $sort: { hits: -1 } },
      ]),
    ]);
    return {
      available: true as const,
      periodDays: days,
      aiReferrals: {
        visits: referrals.reduce((sum, r) => sum + r.sessions, 0),
        byAssistant: referrals.map((r) => ({ name: r._id ?? 'Other', visits: r.sessions })),
      },
      aiCrawlers: {
        hits: bots.reduce((sum, b) => sum + b.hits, 0),
        byBot: bots.map((b) => ({ bot: b._id, hits: b.hits })),
        ingestConfigured: Boolean(env.ANALYTICS_INGEST_SECRET),
      },
      note: 'Website traffic (visits referred by AI assistants, requests by AI crawlers) from the cookieless analytics. It is separate from, and not mixed into, the answer-mention figures.',
    };
  } catch (error) {
    logger.warn({ err: error }, 'analytics: AI traffic summary failed');
    return { available: false as const, note: 'Website analytics could not be read.' };
  }
};

export const analyticsService = {
  collect,
  recordCrawlerHit,
  overview,
  timeseries,
  topPages,
  entryPages,
  referrers,
  sources,
  tech,
  countries,
  realtime,
  crawlers,
  report,
  aiTrafficSummary,
};
