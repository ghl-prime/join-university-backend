import { describe, expect, it } from 'vitest';

import { competitorsFromLists, competitorsFromUrls } from '../parsing/competitors.js';
import {
  buildBusinessProfile,
  isNeutralHost,
  isSameSite,
  normaliseHost,
  normaliseUrl,
  registrableDomain,
} from '../parsing/domain.js';
import { parseBingRows, summariseBingRows } from '../parsing/bing.js';
import { parseBraveResponse } from '../parsing/brave.js';
import { UnexpectedResponseError } from '../parsing/errors.js';
import { parseGeminiResponse } from '../parsing/gemini.js';
import { parseGscResponse } from '../parsing/gsc.js';
import { detectMention } from '../parsing/mentions.js';
import { extractRank, extractRankDetail } from '../parsing/rank.js';
import { truncate } from '../parsing/text.js';
import { fixtureJson, fixtureText, profile } from './helpers/fixtures.js';

describe('domain normalisation', () => {
  it('normalises hosts: protocol, www, port, credentials, case, trailing dot', () => {
    expect(normaliseHost('HTTPS://User:pw@WWW.LondonLanguageClub.co.uk:8443/path?x=1')).toBe(
      'londonlanguageclub.co.uk',
    );
    expect(normaliseHost('www.example.com.')).toBe('example.com');
    expect(normaliseHost('not a host')).toBeNull();
    expect(normaliseHost('localhost')).toBeNull();
    expect(normaliseHost('')).toBeNull();
  });

  it('converts unicode hosts to punycode so they compare equal', () => {
    expect(normaliseHost('bücher.example')).toBe('xn--bcher-kva.example');
    expect(normaliseHost('https://xn--bcher-kva.example/')).toBe('xn--bcher-kva.example');
  });

  it('strips tracking params, fragment and trailing slash but keeps meaningful params', () => {
    expect(
      normaliseUrl('https://www.Example.com/Courses/?utm_source=a&utm_medium=b&gclid=1&page=2#top'),
    ).toEqual({
      url: 'example.com/courses?page=2',
      host: 'example.com',
      path: '/courses',
    });
    expect(normaliseUrl('example.com/')?.url).toBe('example.com');
    expect(normaliseUrl('ftp://example.com')).toBeNull();
    expect(normaliseUrl('   ')).toBeNull();
  });

  it('treats subdomains as the same site but not look-alike domains', () => {
    const domain = 'londonlanguageclub.co.uk';
    expect(isSameSite('blog.londonlanguageclub.co.uk', domain)).toBe(true);
    expect(isSameSite('www.londonlanguageclub.co.uk', domain)).toBe(true);
    expect(isSameSite('notlondonlanguageclub.co.uk', domain)).toBe(false);
    expect(isSameSite('londonlanguageclub.co.uk.evil.com', domain)).toBe(false);
  });

  it('computes registrable domains with common second-level suffixes', () => {
    expect(registrableDomain('www.shop.example.co.uk')).toBe('example.co.uk');
    expect(registrableDomain('a.b.example.com')).toBe('example.com');
    expect(registrableDomain('example.com')).toBe('example.com');
    expect(isNeutralHost('en.wikipedia.org')).toBe(true);
    expect(isNeutralHost('studygroup.com')).toBe(false);
  });

  it('builds a profile from env-style input', () => {
    expect(buildBusinessProfile('https://WWW.Example.com/', 'A, B ,, A')).toEqual({
      domain: 'example.com',
      names: ['A', 'B'],
    });
  });
});

describe('mention detection', () => {
  it('detects the full name case-insensitively, with hyphen/space variants and accents folded', () => {
    expect(detectMention('We like london language club.', [], profile).matchedBy).toEqual(['name']);
    expect(detectMention('London-Language-Club helps students', [], profile).mentioned).toBe(true);
    expect(detectMention('Study with a different club', [], profile).mentioned).toBe(false);
  });

  it('detects the domain in text, including subdomains and trailing punctuation', () => {
    expect(detectMention('see www.londonlanguageclub.co.uk.', [], profile).matchedBy).toContain('domain');
    expect(detectMention('visit blog.londonlanguageclub.co.uk/ncuk', [], profile).mentioned).toBe(true);
    expect(detectMention('visit notlondonlanguageclub.co.uk', [], profile).mentioned).toBe(false);
  });

  it('counts a citation to the business domain as visibility, and can be told not to', () => {
    const citations = ['https://www.londonlanguageclub.co.uk/courses?utm_source=x'];
    expect(detectMention('NCUK is offered widely.', citations, profile)).toEqual({
      mentioned: true,
      matchedBy: ['citation'],
    });
    expect(
      detectMention('NCUK is offered widely.', citations, profile, { citationCounts: false }).mentioned,
    ).toBe(false);
    expect(detectMention('x', ['https://other.com/londonlanguageclub.co.uk'], profile).mentioned).toBe(false);
  });

  it('matches the short alias LLC only as a standalone, case-sensitive word and not as a company suffix', () => {
    expect(detectMention(fixtureText('answer-llc-suffix.md'), [], profile).mentioned).toBe(false);
    expect(detectMention('Many students choose LLC for NCUK.', [], profile).mentioned).toBe(true);
    expect(detectMention('also, LLC is mentioned', [], profile).mentioned).toBe(true);
    expect(detectMention('llc is not us', [], profile).mentioned).toBe(false);
    expect(detectMention('SKILLCRAFT teaches', [], profile).mentioned).toBe(false);
  });
});

describe('rank extraction', () => {
  it('reads the printed number of a numbered list', () => {
    const text = fixtureText('answer-numbered.md');
    expect(extractRank(text, profile)).toBe(3);
    expect(extractRankDetail(text, profile)).toMatchObject({
      listType: 'numbered',
      listSize: 4,
      reason: 'ok',
    });
  });

  it('uses the order of a bulleted list', () => {
    const detail = extractRankDetail(fixtureText('answer-bulleted.md'), profile);
    expect(detail).toMatchObject({ position: 2, listType: 'bulleted', listSize: 3 });
  });

  it('returns null when the position is ambiguous or missing', () => {
    expect(extractRank(fixtureText('answer-ambiguous.md'), profile)).toBeNull();
    expect(extractRankDetail(fixtureText('answer-ambiguous.md'), profile).reason).toBe('ambiguous');
    // Named only in another item's description: never guessed.
    expect(extractRank(fixtureText('answer-description-only.md'), profile)).toBeNull();
    expect(extractRankDetail(fixtureText('answer-description-only.md'), profile).reason).toBe('not-in-list');
    expect(extractRankDetail('London Language Club is great.', profile).reason).toBe('no-lists');
    expect(extractRank('1. London Language Club only', profile)).toBeNull(); // one-item "list"
    expect(extractRank('', profile)).toBeNull();
  });

  it('returns null for numbered lists that do not start at 1 or have gaps', () => {
    expect(extractRank('3. Study Group\n4. London Language Club\n5. IDP', profile)).toBeNull();
    expect(extractRank('1. Study Group\n3. London Language Club\n4. IDP', profile)).toBeNull();
  });

  it('returns null when the business is in several items of the same list', () => {
    expect(
      extractRank('1. London Language Club\n2. Study Group\n3. London Language Club', profile),
    ).toBeNull();
  });

  it('only counts top-level items, folding nested bullets into the parent', () => {
    const text = '1. Study Group\n   - London Language Club partners\n2. IDP\n3. Hotcourses';
    expect(extractRank(text, profile)).toBeNull();
  });
});

describe('competitors', () => {
  it('collects entity names from list headers, excluding the business and long sentences', () => {
    const names = competitorsFromLists(fixtureText('answer-numbered.md'), profile).map((c) => c.name);
    expect(names).toEqual(['Study Group', 'IDP Education', 'Hotcourses Abroad']);
  });

  it('groups competitor URLs by registrable domain and drops the business and neutral hosts', () => {
    const rivals = competitorsFromUrls(
      [
        'https://www.studygroup.com/uk',
        'https://studygroup.com/other',
        'https://blog.londonlanguageclub.co.uk/x',
        'https://en.wikipedia.org/wiki/X',
        'https://www.kaplan.co.uk/a',
      ],
      profile,
    );
    expect(rivals.map((c) => c.domain)).toEqual(['studygroup.com', 'kaplan.co.uk']);
  });
});

describe('provider response parsing', () => {
  it('parses a grounded Gemini answer: mention, rank, citations (redirect titles resolved), competitors', () => {
    const out = parseGeminiResponse(fixtureJson('gemini-grounded.json'), profile);
    expect(out.mentioned).toBe(true);
    expect(out.position).toBe(3);
    expect(out.matchedBy).toEqual(['name', 'citation']);
    expect(out.citations).toEqual([
      'https://londonlanguageclub.co.uk',
      'https://studygroup.com',
      'https://www.idp.com/uk/?utm_source=x',
    ]);
    expect(out.competitors.map((c) => c.name)).toEqual(
      expect.arrayContaining(['Study Group', 'IDP Education', 'studygroup.com', 'idp.com']),
    );
    expect(out.snippet.length).toBeLessThanOrEqual(500);
    expect(out.metrics).toMatchObject({ groundedSources: 3, searchQueries: 1 });
  });

  it('treats a citation-only Gemini result as mentioned with a null position', () => {
    const out = parseGeminiResponse(fixtureJson('gemini-citation-only.json'), profile);
    expect(out).toMatchObject({ mentioned: true, position: null, matchedBy: ['citation'] });
  });

  it('handles empty / blocked Gemini responses as no data, and rejects unexpected shapes', () => {
    const empty = parseGeminiResponse(fixtureJson('gemini-empty.json'), profile);
    expect(empty).toMatchObject({ mentioned: false, position: null, citations: [], snippet: '' });
    expect(empty.metrics).toMatchObject({ blockReason: 'SAFETY' });
    expect(() => parseGeminiResponse('nope', profile)).toThrow(UnexpectedResponseError);
  });

  it('finds the business rank in organic results, normalising URLs and subdomains', () => {
    const out = parseBraveResponse(fixtureJson('brave-results.json'), profile);
    expect(out).toMatchObject({ mentioned: true, position: 4, matchedBy: ['citation'] });
    expect(out.competitors.map((c) => c.domain)).toEqual(['ncuk.ac.uk', 'studygroup.com']);
    expect(out.snippet).toContain('London Language Club');
  });

  it('reports absent / look-alike domains and empty results as not mentioned with null position', () => {
    expect(parseBraveResponse(fixtureJson('brave-absent.json'), profile)).toMatchObject({
      mentioned: false,
      position: null,
    });
    expect(parseBraveResponse({}, profile)).toMatchObject({
      mentioned: false,
      position: null,
      citations: [],
    });
    expect(() => parseBraveResponse({ web: { results: 'x' } }, profile)).toThrow(UnexpectedResponseError);
  });

  it('aggregates Search Console rows with impression-weighted position and metrics', () => {
    const out = parseGscResponse(fixtureJson('gsc-rows.json'), {
      startDate: '2026-01-01',
      endDate: '2026-01-28',
    });
    expect(out.mentioned).toBe(true);
    expect(out.position).toBe(5); // (8*100 + 4*300) / 400
    expect(out.metrics).toMatchObject({ clicks: 10, impressions: 400, ctr: 0.025, avgPosition: 5 });
  });

  it('reports no Search Console data as not mentioned, position null', () => {
    const out = parseGscResponse({}, { startDate: 'a', endDate: 'b' });
    expect(out).toMatchObject({ mentioned: false, position: null });
    expect(out.metrics).toMatchObject({ impressions: 0, clicks: 0 });
  });

  it('filters Bing query stats by keyword and age, weighting position by impressions', () => {
    const rows = parseBingRows(fixtureJson('bing-stats.json'));
    const since = 1_700_000_000_000; // excludes the 2017 row
    const out = summariseBingRows(rows, 'NCUK international foundation year', since);
    expect(out.mentioned).toBe(true);
    expect(out.position).toBe(9); // (6*50 + 10*150) / 200 = 9
    expect(out.metrics).toMatchObject({ impressions: 200, clicks: 3, matchingQueries: 2 });
    expect(summariseBingRows(rows, 'visa', since)).toMatchObject({ mentioned: false, position: null });
    expect(() => parseBingRows({ d: 'x' })).toThrow(UnexpectedResponseError);
  });

  it('truncates snippets on one line with an ellipsis', () => {
    expect(truncate('a  b\n c', 10)).toBe('a b c');
    expect(truncate('x'.repeat(50), 10)).toHaveLength(10);
    expect(truncate('x'.repeat(50), 10).endsWith('…')).toBe(true);
  });
});
