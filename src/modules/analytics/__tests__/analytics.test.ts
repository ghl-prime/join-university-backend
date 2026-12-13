import { describe, expect, it } from 'vitest';

import {
  browserFamily,
  classifySource,
  cleanReferrer,
  deviceType,
  isBot,
  matchCrawler,
  normaliseUrl,
  osFamily,
} from '../analytics.classify.js';
import { type SaltStore, createSaltProvider, dayKey, hashVisitor } from '../analytics.salt.js';
import { entryPagesPipeline, pageStatsPipeline, pagePathKey, rollupPageEvents, type PageEvent } from '../analytics.pages.js';
import { collectBody, rangeQuery, resolveRange } from '../analytics.schema.js';
import { countryFromHeaders, optedOut } from '../analytics.service.js';

const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const site = ['londonlanguageclub.co.uk'];

describe('classifySource', () => {
  it.each([
    [{ referrer: undefined }, 'direct', null],
    [{ referrer: 'https://www.google.co.uk/' }, 'search', 'Google'],
    [{ referrer: 'https://www.bing.com/search?q=x' }, 'search', 'Bing'],
    [{ referrer: 'https://duckduckgo.com/' }, 'search', 'DuckDuckGo'],
    [{ referrer: 'https://www.ecosia.org/' }, 'search', 'Ecosia'],
    [{ referrer: 'https://gemini.google.com/' }, 'ai', 'Gemini'],
    [{ referrer: 'https://chatgpt.com/' }, 'ai', 'ChatGPT'],
    [{ referrer: 'https://chat.openai.com/' }, 'ai', 'ChatGPT'],
    [{ referrer: 'https://www.perplexity.ai/' }, 'ai', 'Perplexity'],
    [{ referrer: 'https://copilot.microsoft.com/' }, 'ai', 'Copilot'],
    [{ referrer: 'https://claude.ai/' }, 'ai', 'Claude'],
    [{ referrer: undefined, utmSource: 'chatgpt.com' }, 'ai', 'ChatGPT'],
    [{ referrer: 'https://l.facebook.com/' }, 'social', 'Facebook'],
    [{ referrer: 'https://www.linkedin.com/' }, 'social', 'LinkedIn'],
    [{ referrer: 'https://t.co/abc' }, 'social', 'X (Twitter)'],
    [{ referrer: 'https://m.youtube.com/' }, 'social', 'YouTube'],
    [{ referrer: 'android-app://com.google.android.gm/' }, 'email', 'Gmail'],
    [{ utmSource: 'newsletter', utmMedium: 'email' }, 'email', 'newsletter'],
    [{ utmSource: 'spring-fair', utmMedium: 'print' }, 'campaign', 'spring-fair'],
    [{ utmSource: 'google', utmMedium: 'cpc' }, 'campaign', 'google'],
    [{ referrer: 'https://example.org/links' }, 'referral', 'example.org'],
    [{ referrer: 'https://www.londonlanguageclub.co.uk/courses' }, 'internal', null],
  ])('%o -> %s', (input, channel, name) => {
    const result = classifySource({ ...input, siteHosts: site });
    expect(result.channel).toBe(channel);
    expect(result.name).toBe(name);
  });
});

describe('bots and crawlers', () => {
  it('recognises AI and search crawlers by name', () => {
    expect(matchCrawler('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)')?.name).toBe('GPTBot');
    expect(matchCrawler('Mozilla/5.0 (compatible; OAI-SearchBot/1.0)')?.category).toBe('ai_search');
    expect(matchCrawler('Mozilla/5.0 (compatible; ChatGPT-User/1.0)')?.name).toBe('ChatGPT-User');
    expect(matchCrawler('Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)')?.name).toBe('ClaudeBot');
    expect(matchCrawler('Claude-User/1.0')?.name).toBe('Claude-User');
    expect(matchCrawler('Mozilla/5.0 (compatible; PerplexityBot/1.0)')?.ai).toBe(true);
    expect(matchCrawler('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')?.ai).toBe(false);
    expect(matchCrawler('Mozilla/5.0 (compatible; bingbot/2.0)')?.name).toBe('Bingbot');
    expect(matchCrawler('Mozilla/5.0 (Applebot-Extended/0.1)')?.name).toBe('Applebot-Extended');
    expect(matchCrawler('meta-externalagent/1.1')?.name).toBe('Meta-ExternalAgent');
    expect(matchCrawler(CHROME)).toBeNull();
  });

  it('flags bots, scripts and empty user agents but not browsers', () => {
    expect(isBot(CHROME)).toBe(false);
    expect(isBot(IPHONE)).toBe(false);
    expect(isBot('')).toBe(true);
    expect(isBot('curl/8.4.0')).toBe(true);
    expect(isBot('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/120.0 Safari/537.36')).toBe(true);
    expect(isBot('Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 Chrome-Lighthouse')).toBe(true);
    expect(isBot('facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)')).toBe(true);
  });

  it('derives coarse browser, OS and device families', () => {
    expect(browserFamily(CHROME)).toBe('Chrome');
    expect(osFamily(CHROME)).toBe('Windows');
    expect(browserFamily(IPHONE)).toBe('Safari');
    expect(osFamily(IPHONE)).toBe('iOS');
    expect(deviceType(390, IPHONE)).toBe('mobile');
    expect(deviceType(820, CHROME)).toBe('tablet');
    expect(deviceType(1440, CHROME)).toBe('desktop');
    expect(deviceType(undefined, IPHONE)).toBe('mobile');
  });
});

describe('paths and referrers', () => {
  it('keeps only the path and utm parameters', () => {
    expect(normaliseUrl('/courses/?q=secret&utm_source=chatgpt.com&utm_medium=x#top')).toEqual({
      path: '/courses',
      utmSource: 'chatgpt.com',
      utmMedium: 'x',
      utmCampaign: null,
    });
    expect(normaliseUrl('https://evil.example/')).toBeNull();
    expect(normaliseUrl('//evil.example/')).toBeNull();
  });
  it('strips the referrer query', () => {
    expect(cleanReferrer('https://www.google.com/search?q=name')).toBe('https://www.google.com/search');
    expect(cleanReferrer('not a url')).toBeNull();
  });
});

describe('visitor hashing and salt rotation', () => {
  const memoryStore = (): SaltStore & { salts: Map<string, string> } => {
    const salts = new Map<string, string>();
    return {
      salts,
      get: (day) => Promise.resolve(salts.get(day) ?? null),
      create: (day, salt) => {
        if (!salts.has(day)) salts.set(day, salt);
        return Promise.resolve(salts.get(day) ?? salt);
      },
      pruneBefore: (day) => {
        for (const key of salts.keys()) if (key < day) salts.delete(key);
        return Promise.resolve();
      },
    };
  };

  it('is stable within a day and changes with the salt', () => {
    expect(hashVisitor('a', '1.2.3.4', CHROME)).toBe(hashVisitor('a', '1.2.3.4', CHROME));
    expect(hashVisitor('a', '1.2.3.4', CHROME)).not.toBe(hashVisitor('b', '1.2.3.4', CHROME));
    expect(hashVisitor('a', '1.2.3.4', CHROME)).not.toBe(hashVisitor('a', '1.2.3.5', CHROME));
    expect(hashVisitor('a', '1.2.3.4', CHROME)).toMatch(/^[0-9a-f]{32}$/);
  });

  it('rotates the salt daily and deletes old salts', async () => {
    const store = memoryStore();
    let now = new Date('2026-03-01T10:00:00Z');
    const salt = createSaltProvider(store, () => now);
    const day1 = await salt();
    expect(await salt()).toBe(day1);
    now = new Date('2026-03-02T00:00:01Z');
    const day2 = await salt();
    expect(day2).not.toBe(day1);
    now = new Date('2026-03-04T08:00:00Z');
    await salt();
    expect([...store.salts.keys()]).toEqual(['2026-03-04']);
    expect(dayKey(now)).toBe('2026-03-04');
  });
});

describe('validation and privacy headers', () => {
  it('accepts a beacon and rejects unknown fields or oversize values', () => {
    expect(collectBody.safeParse({ type: 'pageview', url: '/', screenWidth: 1280 }).success).toBe(true);
    expect(collectBody.safeParse({ type: 'pageview', url: '/', ip: '1.2.3.4' }).success).toBe(false);
    expect(collectBody.safeParse({ type: 'click', url: '/' }).success).toBe(false);
    expect(collectBody.safeParse({ type: 'pageview', url: 'x'.repeat(1001) }).success).toBe(false);
    expect(collectBody.safeParse({ type: 'engagement', url: '/', durationMs: -1 }).success).toBe(false);
  });

  it('validates date ranges (max 400 days)', () => {
    expect(rangeQuery.safeParse({ days: '30' }).success).toBe(true);
    expect(rangeQuery.safeParse({ days: '401' }).success).toBe(false);
    expect(rangeQuery.safeParse({ from: '2026-01-01' }).success).toBe(false);
    expect(rangeQuery.safeParse({ from: '2026-02-01', to: '2026-01-01' }).success).toBe(false);
    expect(rangeQuery.safeParse({ from: '2025-01-01', to: '2026-03-01' }).success).toBe(false);
    const range = resolveRange({ days: 7 }, new Date('2026-03-10T15:00:00Z'));
    expect(range.from.toISOString()).toBe('2026-03-04T00:00:00.000Z');
    expect(range.to.toISOString()).toBe('2026-03-11T00:00:00.000Z');
  });

  it('reads the country only from proxy headers and honours DNT / GPC', () => {
    expect(countryFromHeaders({ 'cf-ipcountry': 'gb' })).toBe('GB');
    expect(countryFromHeaders({ 'cf-ipcountry': 'XX' })).toBeNull();
    expect(countryFromHeaders({})).toBeNull();
    expect(optedOut({ dnt: '1' })).toBe(true);
    expect(optedOut({ 'sec-gpc': '1' })).toBe(true);
    expect(optedOut({})).toBe(false);
  });
});

describe('page-wise unique visitors', () => {
  const view = (visitorId: string, sessionId: string, path: string, isEntry = false): PageEvent => ({
    type: 'pageview',
    path,
    visitorId,
    sessionId,
    isEntry,
  });
  const byPath = (rows: ReturnType<typeof rollupPageEvents>) => Object.fromEntries(rows.map((r) => [r.path, r]));

  it('Home -> About -> Home counts Home views 2 but Home unique visitors 1', () => {
    const rows = byPath(
      rollupPageEvents([view('v1', 's1', '/', true), view('v1', 's1', '/about'), view('v1', 's1', '/')]),
    );
    expect(rows['/']).toMatchObject({ pageviews: 2, uniqueVisitors: 1, visitors: 1, uniquePageviews: 1, entries: 1 });
    expect(rows['/about']).toMatchObject({ pageviews: 1, uniqueVisitors: 1, uniquePageviews: 1, entries: 0 });
  });

  it('counts two different visitors separately and keeps the site-wide total distinct', () => {
    const events = [
      view('v1', 's1', '/', true),
      view('v1', 's1', '/about'),
      view('v1', 's1', '/'),
      view('v2', 's2', '/about', true),
      view('v2', 's2', '/'),
    ];
    const rows = byPath(rollupPageEvents(events));
    expect(rows['/']).toMatchObject({ pageviews: 3, uniqueVisitors: 2, uniquePageviews: 2 });
    expect(rows['/about']).toMatchObject({ pageviews: 2, uniqueVisitors: 2, entries: 1 });
    const perPageSum = Object.values(rows).reduce((sum, r) => sum + r.uniqueVisitors, 0);
    const siteVisitors = new Set(events.map((e) => e.visitorId)).size;
    expect(perPageSum).toBe(4);
    expect(siteVisitors).toBe(2);
  });

  it('a new session by the same visitor adds an unique view but not a unique visitor', () => {
    const rows = byPath(rollupPageEvents([view('v1', 's1', '/', true), view('v1', 's2', '/', true)]));
    expect(rows['/']).toMatchObject({ pageviews: 2, uniqueVisitors: 1, uniquePageviews: 2, entries: 2 });
  });

  it('a returning person counts once per day (the daily visitorId rotates)', () => {
    const day1 = hashVisitor('salt-day-1', '203.0.113.9', CHROME);
    const day2 = hashVisitor('salt-day-2', '203.0.113.9', CHROME);
    expect(day1).not.toBe(day2);
    const rows = byPath(
      rollupPageEvents([view(day1, 'a', '/', true), view(day1, 'a', '/'), view(day2, 'b', '/', true)]),
    );
    expect(rows['/']).toMatchObject({ pageviews: 3, uniqueVisitors: 2, uniquePageviews: 2 });
  });

  it('merges /about-us and /About-Us/ and averages engagement time only over engagement events', () => {
    expect(pagePathKey('/About-Us/')).toBe('/about-us');
    expect(pagePathKey('/')).toBe('/');
    expect(normaliseUrl('/About-Us/?utm_source=x')?.path).toBe('/about-us');
    const rows = rollupPageEvents([
      view('v1', 's1', '/about-us', true),
      view('v2', 's2', '/About-Us/'),
      { type: 'engagement', path: '/about-us', visitorId: 'v1', sessionId: 's1', durationMs: 4000 },
      { type: 'engagement', path: '/about-us/', visitorId: 'v2', sessionId: 's2', durationMs: 8000 },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ path: '/about-us', pageviews: 2, uniqueVisitors: 2, avgTimeMs: 6000 });
  });

  it('builds pipelines that group on {path, visitorId} before rolling up', () => {
    const key = { p: { $toLower: '$path' }, v: '$visitorId' };
    const [first, second, ...rest] = pageStatsPipeline(10);
    expect(first).toMatchObject({ $group: { _id: key } });
    expect(second).toMatchObject({ $group: { _id: '$_id.p' } });
    expect(rest.at(-1)).toEqual({ $limit: 10 });
    expect(entryPagesPipeline(5)[0]).toMatchObject({ $group: { _id: key } });
  });
});
