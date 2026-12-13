import type { PipelineStage } from 'mongoose';

/**
 * Page-wise unique visitor counting (cookieless).
 *
 * `visitorId` is sha256(daily salt + IP + UA), so it changes every UTC day. Per page:
 *  - pageviews       every pageview (reloads and revisits included)
 *  - uniqueVisitors  distinct visitorId that viewed the page. Within one day a person counts once per page; over a
 *                    multi-day range a returning person counts once per day (no cookie / stored id to link days).
 *  - uniquePageviews distinct (session, page) pairs, Matomo style (30-minute sessions)
 *  - entries         sessions that started on the page
 *  - avgTimeMs       mean visible time of engagement beacons
 * The site-wide visitor total (overview.current.visitors) is distinct across the whole site, NOT the sum of these.
 */

/** Lower-cases and drops trailing slashes so `/About-Us/` and `/about-us` merge. */
export const pagePathKey = (path: string): string => {
  const lower = path.toLowerCase();
  return lower.length > 1 ? lower.replace(/\/+$/, '') || '/' : lower;
};

/** Mongo expression for the normalised path (also merges rows stored before paths were lower-cased). */
const PATH_KEY = { $toLower: '$path' };

export interface PageStatRow {
  path: string;
  title: string | null;
  pageviews: number;
  /** Same value as `uniqueVisitors`, kept for backward compatibility. */
  visitors: number;
  uniqueVisitors: number;
  uniquePageviews: number;
  entries: number;
  avgTimeMs: number | null;
}

interface PagePipelineRow {
  _id: string;
  title: string | null;
  pageviews: number;
  uniqueVisitors: number;
  uniquePageviews: number;
  entries: number;
  engaged: number;
  engagements: number;
}

const isPageview = { $eq: ['$type', 'pageview'] };

/** Pipeline after the `$match`: group by {page, visitor}, then roll up to one row per page. */
export const pageStatsPipeline = (limit: number): PipelineStage[] => [
  {
    $group: {
      _id: { p: PATH_KEY, v: '$visitorId' },
      title: { $max: '$title' },
      views: { $sum: { $cond: [isPageview, 1, 0] } },
      sessions: { $addToSet: { $cond: [isPageview, '$sessionId', null] } },
      entries: { $sum: { $cond: [{ $and: [isPageview, '$isEntry'] }, 1, 0] } },
      engaged: { $sum: { $ifNull: ['$durationMs', 0] } },
      engagements: { $sum: { $cond: [{ $eq: ['$type', 'engagement'] }, 1, 0] } },
    },
  },
  {
    $group: {
      _id: '$_id.p',
      title: { $max: '$title' },
      pageviews: { $sum: '$views' },
      uniqueVisitors: { $sum: { $cond: [{ $gt: ['$views', 0] }, 1, 0] } },
      // a session belongs to one visitor, so distinct (session, page) pairs = sum of per-visitor distinct sessions
      uniquePageviews: { $sum: { $size: { $setDifference: ['$sessions', [null]] } } },
      entries: { $sum: '$entries' },
      engaged: { $sum: '$engaged' },
      engagements: { $sum: '$engagements' },
    },
  },
  { $match: { pageviews: { $gt: 0 } } },
  { $sort: { pageviews: -1, uniqueVisitors: -1, _id: 1 } },
  { $limit: limit },
];

export const shapePageRows = (rows: PagePipelineRow[]): PageStatRow[] =>
  rows.map((r) => ({
    path: r._id,
    title: r.title,
    pageviews: r.pageviews,
    visitors: r.uniqueVisitors,
    uniqueVisitors: r.uniqueVisitors,
    uniquePageviews: r.uniquePageviews,
    entries: r.entries,
    avgTimeMs: r.engagements ? Math.round(r.engaged / r.engagements) : null,
  }));

/** Entry pages: sessions starting on a page and the distinct visitors behind them (stages after the `$match` on entries). */
export const entryPagesPipeline = (limit: number): PipelineStage[] => [
  { $group: { _id: { p: PATH_KEY, v: '$visitorId' }, sessions: { $sum: 1 } } },
  { $group: { _id: '$_id.p', sessions: { $sum: '$sessions' }, uniqueVisitors: { $sum: 1 } } },
  { $sort: { sessions: -1, _id: 1 } },
  { $limit: limit },
];

// ---------------------------------------------------------------------------------------------------------------
// Reference implementation of the same rules over plain events. It documents the semantics and is what the unit
// tests exercise (the repo has no in-memory MongoDB); the pipelines above must stay equivalent to it.

export interface PageEvent {
  type: 'pageview' | 'engagement';
  path: string;
  visitorId: string;
  sessionId: string;
  isEntry?: boolean;
  title?: string | null;
  durationMs?: number | null;
}

export const rollupPageEvents = (events: PageEvent[]): PageStatRow[] => {
  const pages = new Map<
    string,
    {
      title: string | null;
      pageviews: number;
      visitors: Set<string>;
      pairs: Set<string>;
      entries: number;
      engaged: number;
      engagements: number;
    }
  >();
  for (const e of events) {
    const key = pagePathKey(e.path);
    let page = pages.get(key);
    if (!page) {
      page = { title: null, pageviews: 0, visitors: new Set(), pairs: new Set(), entries: 0, engaged: 0, engagements: 0 };
      pages.set(key, page);
    }
    if (e.type === 'pageview') {
      page.pageviews += 1;
      page.visitors.add(e.visitorId);
      page.pairs.add(e.sessionId);
      if (e.isEntry) page.entries += 1;
      if (e.title && (page.title === null || e.title > page.title)) page.title = e.title;
    } else {
      page.engaged += e.durationMs ?? 0;
      page.engagements += 1;
    }
  }
  return [...pages.entries()]
    .filter(([, p]) => p.pageviews > 0)
    .map(([path, p]) => ({
      path,
      title: p.title,
      pageviews: p.pageviews,
      visitors: p.visitors.size,
      uniqueVisitors: p.visitors.size,
      uniquePageviews: p.pairs.size,
      entries: p.entries,
      avgTimeMs: p.engagements ? Math.round(p.engaged / p.engagements) : null,
    }))
    .sort((a, b) => b.pageviews - a.pageviews || b.uniqueVisitors - a.uniqueVisitors || a.path.localeCompare(b.path));
};
