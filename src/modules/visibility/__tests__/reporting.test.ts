import { describe, expect, it } from 'vitest';

import {
  buildLatestMatrix,
  countCompetitors,
  latestPerQuestionProvider,
  summariseByProvider,
  summariseOverall,
  summariseResults,
  weekStart,
  weeklyTrends,
} from '../reporting.js';
import type { ProviderId } from '../visibility.constants.js';
import type { QuestionRecord, ResultRecord } from '../visibility.types.js';

let counter = 0;
const result = (overrides: Partial<ResultRecord> & { provider: ProviderId }): ResultRecord => {
  counter += 1;
  return {
    id: `r${counter}`,
    questionId: 'q1',
    checkedAt: new Date('2026-02-10T12:00:00Z'),
    source: 'automatic',
    runId: null,
    mentioned: false,
    position: null,
    matchedBy: [],
    citations: [],
    competitors: [],
    snippet: '',
    metrics: null,
    error: null,
    enteredBy: null,
    ...overrides,
  };
};

describe('summaries', () => {
  it('returns n/a / null for empty data instead of NaN or zero', () => {
    expect(summariseResults('gemini', [])).toMatchObject({
      checks: 0,
      mentionRate: null,
      averagePosition: null,
      averagePositionDisplay: 'n/a',
      shareOfVoice: null,
    });
    expect(summariseOverall([])).toEqual({ checks: 0, mentions: 0, mentionRate: null, shareOfVoice: null });
    expect(summariseByProvider([])).toEqual([]);
  });

  it('averages positions ignoring nulls and reports mention rate and share of voice', () => {
    const rows = [
      result({
        provider: 'gemini',
        questionId: 'a',
        mentioned: true,
        position: 2,
        competitors: [
          { name: 'X', domain: null },
          { name: 'Y', domain: null },
        ],
      }),
      result({ provider: 'gemini', questionId: 'b', mentioned: true, position: null }),
      result({
        provider: 'gemini',
        questionId: 'c',
        mentioned: false,
        competitors: [{ name: 'X', domain: null }],
      }),
      result({ provider: 'gemini', questionId: 'd', mentioned: true, position: 4 }),
    ];
    expect(summariseResults('gemini', rows)).toMatchObject({
      checks: 4,
      mentions: 3,
      mentionRate: 0.75,
      averagePosition: 3,
      averagePositionDisplay: '3',
      positionSamples: 2,
      shareOfVoice: 0.5, // 3 brand mentions / (3 + 3 competitor appearances)
    });
  });

  it('keeps Search Console / Bing impression data out of the overall answer figures', () => {
    const rows = [
      result({ provider: 'gemini', mentioned: true }),
      result({ provider: 'gsc', questionId: 'q2', mentioned: true, position: 5 }),
      result({ provider: 'bing', questionId: 'q3', mentioned: false }),
    ];
    expect(summariseOverall(rows)).toMatchObject({ checks: 1, mentions: 1, mentionRate: 1 });
    const gsc = summariseByProvider(rows).find((s) => s.provider === 'gsc');
    expect(gsc).toMatchObject({ kind: 'search_console', averagePosition: 5, shareOfVoice: null });
  });
});

describe('latest, trends and competitors', () => {
  it('keeps only the newest result per question and provider', () => {
    const old = result({ provider: 'gemini', checkedAt: new Date('2026-01-01T00:00:00Z'), mentioned: false });
    const recent = result({
      provider: 'gemini',
      checkedAt: new Date('2026-02-01T00:00:00Z'),
      mentioned: true,
    });
    expect(latestPerQuestionProvider([old, recent])).toEqual([recent]);
  });

  it('builds the question x provider matrix, leaving unchecked providers out', () => {
    const questions: QuestionRecord[] = [
      {
        id: 'q1',
        question: 'One?',
        keyword: 'one',
        topic: 't',
        isActive: true,
        order: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'q2',
        question: 'Two?',
        keyword: 'two',
        topic: 't',
        isActive: true,
        order: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];
    const rows = buildLatestMatrix(questions, [result({ provider: 'gemini', mentioned: true, position: 1 })]);
    expect(rows[0]?.providers.gemini).toMatchObject({ mentioned: true, position: 1, source: 'automatic' });
    expect(rows[1]?.providers).toEqual({});
  });

  it('buckets by ISO week (Monday start, UTC) and fills empty weeks', () => {
    expect(weekStart(new Date('2026-02-15T23:59:00Z')).toISOString()).toBe('2026-02-09T00:00:00.000Z'); // Sunday
    expect(weekStart(new Date('2026-02-16T00:00:00Z')).toISOString()).toBe('2026-02-16T00:00:00.000Z'); // Monday

    const rows = [
      result({ provider: 'gemini', checkedAt: new Date('2026-02-02T10:00:00Z'), mentioned: false }),
      result({ provider: 'gemini', checkedAt: new Date('2026-02-04T10:00:00Z'), mentioned: true }), // same week, newer wins
      result({
        provider: 'gemini',
        checkedAt: new Date('2026-02-17T10:00:00Z'),
        mentioned: true,
        position: 3,
      }),
    ];
    const points = weeklyTrends(rows, new Date('2026-02-02T00:00:00Z'), new Date('2026-02-20T00:00:00Z'));
    expect(points.map((p) => p.weekStart)).toEqual(['2026-02-02', '2026-02-09', '2026-02-16']);
    expect(points[0]?.overall).toMatchObject({ checks: 1, mentions: 1 });
    expect(points[1]?.overall).toMatchObject({ checks: 0, mentionRate: null });
    expect(points[2]?.providers[0]).toMatchObject({ averagePosition: 3 });
  });

  it('counts each competitor once per check, grouping by domain or name case-insensitively', () => {
    const rows = [
      result({
        provider: 'gemini',
        questionId: 'a',
        competitors: [
          { name: 'Study Group', domain: null },
          { name: 'study group', domain: null },
        ],
      }),
      result({
        provider: 'brave',
        questionId: 'a',
        competitors: [{ name: 'studygroup.com', domain: 'studygroup.com' }],
      }),
      result({
        provider: 'gemini',
        questionId: 'b',
        competitors: [
          { name: 'STUDY GROUP', domain: null },
          { name: 'IDP', domain: null },
        ],
      }),
    ];
    const counts = countCompetitors(rows);
    expect(counts[0]).toMatchObject({ name: 'Study Group', count: 2 });
    expect(counts.map((c) => c.name)).toEqual(['Study Group', 'IDP', 'studygroup.com']);
    expect(countCompetitors(rows, 1)).toHaveLength(1);
    expect(countCompetitors([])).toEqual([]);
  });
});
