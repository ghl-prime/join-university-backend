import type { Types } from 'mongoose';

import { env } from '@/config/env.js';

import {
  type ClickIds,
  type UtmTags,
  classifySource,
  identifyCrawler,
  isBotUserAgent,
  normalizeCountry,
  parseUserAgent,
} from './visitors.classify.js';
import { CrawlerHit, Visit } from './visitors.model.js';
import { type CrawlerQuery, TRACK_ID, type VisitorQuery } from './visitors.schema.js';

/**
 * A visit without any interaction is 'not sure yet' for this long, then counted as a bot:
 * real people scroll, tap or move the mouse within seconds; most scripted visits never do.
 */
export const UNSURE_MINUTES = 30;
const MAX_PAGES_PER_VISIT = 100;

/** Hosts of this website, so internal referrers are not counted as "Referral". */
const hostOf = (value: string): string => {
  try {
    return new URL(value.includes('://') ? value : `https://${value}`).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};
export const siteHosts = [
  ...new Set(
    [env.FRONTEND_URL ?? '', ...env.CORS_ORIGINS, ...env.ANALYTICS_SITE_HOSTS].map(hostOf).filter(Boolean),
  ),
];

export type RequestInfo = { ip: string; country: string; region: string; city: string; userAgent: string };

export type ViewInput = {
  sid: string;
  vid: string;
  path: string;
  title?: string;
  referrer?: string;
  utm: UtmTags;
  clickIds: ClickIds;
  screen?: string;
  language?: string;
  webdriver?: boolean;
};

const clean = <T extends Record<string, unknown>>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as Partial<T>;

/** A page view: starts the visit on its first page, then appends each page opened in the same session. */
export async function recordView(input: ViewInput, req: RequestInfo) {
  const now = new Date();
  const page = clean({ path: input.path, title: input.title, at: now });

  // Already started: add the page (unless it is a reload of the same page) and refresh lastSeenAt.
  const existing = await Visit.findOne({ sid: input.sid }).select('vid pages').slice('pages', -1).lean();
  if (existing) {
    if (existing.vid !== input.vid) return; // A sid can only ever belong to the browser that created it.
    const last = existing.pages[existing.pages.length - 1];
    const repeat = last?.path === input.path && now.getTime() - new Date(last.at).getTime() < 10_000;
    await Visit.updateOne(
      { sid: input.sid },
      repeat
        ? { $set: { lastSeenAt: now } }
        : {
            $set: { lastSeenAt: now },
            $inc: { pageViews: 1 },
            $push: { pages: { $each: [page], $slice: -MAX_PAGES_PER_VISIT } },
          },
    );
    return;
  }

  const utm = clean(input.utm) as UtmTags;
  const { channel, source } = classifySource({
    referrer: input.referrer,
    siteHosts,
    utm,
    clickIds: input.clickIds,
  });
  const ua = parseUserAgent(req.userAgent);
  try {
    await Visit.create({
      sid: input.sid,
      vid: input.vid,
      startedAt: now,
      lastSeenAt: now,
      ip: req.ip,
      country: req.country,
      region: req.region,
      city: req.city,
      channel,
      source: source.slice(0, 120),
      referrer: input.referrer ?? '',
      utm,
      landingPage: input.path,
      pages: [page],
      pageViews: 1,
      userAgent: req.userAgent.slice(0, 500),
      ...ua,
      screen: input.screen ?? '',
      language: input.language ?? '',
      bot: Boolean(input.webdriver) || isBotUserAgent(req.userAgent),
    });
  } catch (err) {
    // Two first views raced (e.g. a double navigation); the other one created the visit.
    if ((err as { code?: number }).code !== 11000) throw err;
  }
}

/** First real interaction (scroll, pointer, key, touch) during the visit. */
export async function recordInteraction(sid: string) {
  await Visit.updateOne({ sid, interactedAt: { $exists: false } }, { $set: { interactedAt: new Date() } });
}

/** A form was sent: mark the browser's latest visit as the one that became a lead. */
export async function markLead(vid: unknown, leadId: Types.ObjectId, leadKind: string) {
  if (typeof vid !== 'string' || !TRACK_ID.test(vid)) return;
  await Visit.findOneAndUpdate(
    { vid },
    { $set: { lead: true, leadId, leadKind } },
    { sort: { startedAt: -1 } },
  );
}

/** A crawler request reported by the website's proxy. Unknown, non-bot user agents are ignored. */
export async function recordCrawlerHit(input: {
  userAgent: string;
  path: string;
  ip: string;
  country: string;
}) {
  const crawler = identifyCrawler(input.userAgent);
  if (!crawler) return false;
  await CrawlerHit.create({
    at: new Date(),
    ...crawler,
    path: input.path.slice(0, 500),
    ip: input.ip,
    country: normalizeCountry(input.country),
    userAgent: input.userAgent.slice(0, 500),
  });
  return true;
}

// ── Reports ─────────────────────────────────────────────────────────────────

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 'person' | 'bot' | 'unsure' for each visit, decided at read time. */
function kindExpr(unsureSince: Date) {
  return {
    $switch: {
      branches: [
        { case: '$bot', then: 'bot' },
        { case: { $ne: [{ $ifNull: ['$interactedAt', null] }, null] }, then: 'person' },
        { case: { $lt: ['$lastSeenAt', unsureSince] }, then: 'bot' },
      ],
      default: 'unsure',
    },
  };
}

function kindFilter(kind: VisitorQuery['kind'], unsureSince: Date): Record<string, unknown> {
  switch (kind) {
    case 'people':
      return { bot: false, interactedAt: { $exists: true } };
    case 'bots':
      return { $or: [{ bot: true }, { interactedAt: { $exists: false }, lastSeenAt: { $lt: unsureSince } }] };
    case 'unsure':
      return { bot: false, interactedAt: { $exists: false }, lastSeenAt: { $gte: unsureSince } };
    default:
      return {};
  }
}

function visitMatch(q: VisitorQuery, unsureSince: Date) {
  const and: Record<string, unknown>[] = [{ startedAt: { $gte: new Date(q.from), $lt: new Date(q.to) } }];
  if (q.country !== undefined) and.push({ country: q.country === 'unknown' ? '' : q.country });
  if (q.channel) and.push({ channel: q.channel });
  if (q.source) and.push({ source: q.source });
  if (q.campaign) and.push({ 'utm.campaign': q.campaign });
  if (q.device) and.push({ device: q.device });
  if (q.landing) and.push({ landingPage: q.landing });
  if (q.leadsOnly) and.push({ lead: true });
  const kind = kindFilter(q.kind, unsureSince);
  if (Object.keys(kind).length) and.push(kind);
  if (q.search) {
    const rx = { $regex: escapeRegex(q.search), $options: 'i' };
    and.push({
      $or: [
        { ip: rx },
        { city: rx },
        { region: rx },
        { landingPage: rx },
        { 'pages.path': rx },
        { 'utm.campaign': rx },
        { source: rx },
        { referrer: rx },
      ],
    });
  }
  return { $and: and };
}

const breakdown = (field: string, limit: number) => [
  { $group: { _id: field, count: { $sum: 1 }, leads: { $sum: { $cond: ['$lead', 1, 0] } } } },
  { $sort: { count: -1 as const, _id: 1 as const } },
  { $limit: limit },
  { $project: { _id: 0, key: { $ifNull: ['$_id', ''] }, count: 1, leads: 1 } },
];

type Row = { key: string; count: number; leads: number };

/** Stat cards, the per-day chart and every breakdown table, all for the same filters. */
export async function visitorSummary(q: VisitorQuery) {
  const unsureSince = new Date(Date.now() - UNSURE_MINUTES * 60_000);
  const [result] = await Visit.aggregate<{
    totals: {
      visits: number;
      pageViews: number;
      leads: number;
      people: number;
      bots: number;
      unsure: number;
    }[];
    uniqueIps: { n: number }[];
    daily: { day: string; visits: number; leads: number }[];
    channels: Row[];
    sources: Row[];
    countries: Row[];
    campaigns: Row[];
    landingPages: Row[];
    devices: Row[];
  }>([
    { $match: visitMatch(q, unsureSince) },
    { $addFields: { kind: kindExpr(unsureSince) } },
    {
      $facet: {
        totals: [
          {
            $group: {
              _id: null,
              visits: { $sum: 1 },
              pageViews: { $sum: '$pageViews' },
              leads: { $sum: { $cond: ['$lead', 1, 0] } },
              people: { $sum: { $cond: [{ $eq: ['$kind', 'person'] }, 1, 0] } },
              bots: { $sum: { $cond: [{ $eq: ['$kind', 'bot'] }, 1, 0] } },
              unsure: { $sum: { $cond: [{ $eq: ['$kind', 'unsure'] }, 1, 0] } },
            },
          },
        ],
        uniqueIps: [{ $match: { ip: { $ne: '' } } }, { $group: { _id: '$ip' } }, { $count: 'n' }],
        daily: [
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$startedAt', timezone: q.tz } },
              visits: { $sum: 1 },
              leads: { $sum: { $cond: ['$lead', 1, 0] } },
            },
          },
          { $sort: { _id: 1 } },
          { $project: { _id: 0, day: '$_id', visits: 1, leads: 1 } },
        ],
        channels: breakdown('$channel', 20),
        sources: breakdown('$source', 30),
        countries: breakdown('$country', 40),
        campaigns: [{ $match: { 'utm.campaign': { $nin: [null, ''] } } }, ...breakdown('$utm.campaign', 30)],
        landingPages: breakdown('$landingPage', 30),
        devices: breakdown('$device', 10),
      },
    },
  ]);

  const t = result?.totals[0];
  return {
    totals: {
      visits: t?.visits ?? 0,
      pageViews: t?.pageViews ?? 0,
      leads: t?.leads ?? 0,
      uniqueIps: result?.uniqueIps[0]?.n ?? 0,
      people: t?.people ?? 0,
      bots: t?.bots ?? 0,
      unsure: t?.unsure ?? 0,
    },
    daily: result?.daily ?? [],
    channels: result?.channels ?? [],
    sources: result?.sources ?? [],
    countries: result?.countries ?? [],
    campaigns: result?.campaigns ?? [],
    landingPages: result?.landingPages ?? [],
    devices: result?.devices ?? [],
    unsureMinutes: UNSURE_MINUTES,
    retentionDays: env.VISITOR_RETENTION_DAYS,
  };
}

/** The visits table, newest first. */
export async function listVisits(q: VisitorQuery) {
  const unsureSince = new Date(Date.now() - UNSURE_MINUTES * 60_000);
  const match = visitMatch(q, unsureSince);
  const [items, total] = await Promise.all([
    Visit.aggregate([
      { $match: match },
      { $sort: { startedAt: -1 } },
      { $skip: (q.page - 1) * q.limit },
      { $limit: q.limit },
      { $addFields: { kind: kindExpr(unsureSince) } },
      { $project: { sid: 0 } },
    ]),
    Visit.countDocuments(match),
  ]);
  return { items, total, page: q.page, limit: q.limit, pages: Math.max(1, Math.ceil(total / q.limit)) };
}

/** AI & search crawlers tab. */
export async function crawlerReport(q: CrawlerQuery) {
  const and: Record<string, unknown>[] = [{ at: { $gte: new Date(q.from), $lt: new Date(q.to) } }];
  if (q.category) and.push({ category: q.category });
  if (q.name) and.push({ name: q.name });
  if (q.search) {
    const rx = { $regex: escapeRegex(q.search), $options: 'i' };
    and.push({ $or: [{ path: rx }, { name: rx }, { ip: rx }, { userAgent: rx }] });
  }
  const match = { $and: and };

  const [[facets], items, total] = await Promise.all([
    CrawlerHit.aggregate<{
      totals: { hits: number; ai: number; search: number; pages: string[] }[];
      crawlers: { name: string; category: string; hits: number; lastAt: string }[];
      categories: { key: string; count: number }[];
      pages: { key: string; count: number }[];
      daily: { day: string; ai: number; search: number; other: number }[];
    }>([
      { $match: match },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                hits: { $sum: 1 },
                ai: { $sum: { $cond: [{ $eq: ['$category', 'AI'] }, 1, 0] } },
                search: { $sum: { $cond: [{ $eq: ['$category', 'Search'] }, 1, 0] } },
                pages: { $addToSet: '$path' },
              },
            },
          ],
          crawlers: [
            {
              $group: {
                _id: { name: '$name', category: '$category' },
                hits: { $sum: 1 },
                lastAt: { $max: '$at' },
              },
            },
            { $sort: { hits: -1 } },
            { $limit: 50 },
            { $project: { _id: 0, name: '$_id.name', category: '$_id.category', hits: 1, lastAt: 1 } },
          ],
          categories: [
            { $group: { _id: '$category', count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $project: { _id: 0, key: '$_id', count: 1 } },
          ],
          pages: [
            { $group: { _id: '$path', count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 30 },
            { $project: { _id: 0, key: '$_id', count: 1 } },
          ],
          daily: [
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m-%d', date: '$at', timezone: q.tz } },
                ai: { $sum: { $cond: [{ $eq: ['$category', 'AI'] }, 1, 0] } },
                search: { $sum: { $cond: [{ $eq: ['$category', 'Search'] }, 1, 0] } },
                other: { $sum: { $cond: [{ $in: ['$category', ['AI', 'Search']] }, 0, 1] } },
              },
            },
            { $sort: { _id: 1 } },
            { $project: { _id: 0, day: '$_id', ai: 1, search: 1, other: 1 } },
          ],
        },
      },
    ]),
    CrawlerHit.find(match)
      .sort({ at: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    CrawlerHit.countDocuments(match),
  ]);

  const t = facets?.totals[0];
  return {
    totals: {
      hits: t?.hits ?? 0,
      ai: t?.ai ?? 0,
      search: t?.search ?? 0,
      pages: t?.pages.length ?? 0,
      crawlers: facets?.crawlers.length ?? 0,
    },
    crawlers: facets?.crawlers ?? [],
    categories: facets?.categories ?? [],
    pages: facets?.pages ?? [],
    daily: facets?.daily ?? [],
    hits: { items, total, page: q.page, limit: q.limit, pages: Math.max(1, Math.ceil(total / q.limit)) },
  };
}
