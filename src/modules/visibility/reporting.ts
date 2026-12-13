import { PROVIDER_KIND, type ProviderId, type ProviderKind } from './visibility.constants.js';
import type { QuestionRecord, ResultRecord } from './visibility.types.js';

/**
 * Pure aggregation over stored results. Rules:
 *  - results with an error are never counted (callers pass successful results only);
 *  - averagePosition ignores nulls and is null ("n/a") when there are no positions; it is only ever computed per
 *    provider because a list rank, an organic rank and a Search Console average position are different things;
 *  - overall figures cover answer-type sources (AI answers + web search) and exclude Search Console / Bing
 *    impression data, which is first-party and not an "answer" that can mention the business.
 */

export interface ProviderSummary {
  provider: ProviderId;
  kind: ProviderKind;
  checks: number;
  mentions: number;
  /** mentions / checks, null when there were no checks. */
  mentionRate: number | null;
  averagePosition: number | null;
  /** Always a string: the number or "n/a". */
  averagePositionDisplay: string;
  positionSamples: number;
  /** brand mentions / (brand mentions + competitor appearances); null when neither exists. */
  shareOfVoice: number | null;
}

const round = (value: number, digits = 1): number => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

export const competitorKey = (c: { name: string; domain: string | null }): string =>
  (c.domain ?? c.name).trim().toLowerCase();

export const shareOfVoice = (results: readonly ResultRecord[]): number | null => {
  const brand = results.filter((r) => r.mentioned).length;
  const rivals = results.reduce((sum, r) => sum + new Set(r.competitors.map(competitorKey)).size, 0);
  return brand + rivals === 0 ? null : round(brand / (brand + rivals), 3);
};

export const summariseResults = (provider: ProviderId, results: readonly ResultRecord[]): ProviderSummary => {
  const checks = results.length;
  const mentions = results.filter((r) => r.mentioned).length;
  const positions = results.map((r) => r.position).filter((p): p is number => p !== null);
  const averagePosition =
    positions.length > 0 ? round(positions.reduce((a, b) => a + b, 0) / positions.length) : null;
  return {
    provider,
    kind: PROVIDER_KIND[provider],
    checks,
    mentions,
    mentionRate: checks > 0 ? round(mentions / checks, 3) : null,
    averagePosition,
    averagePositionDisplay: averagePosition === null ? 'n/a' : String(averagePosition),
    positionSamples: positions.length,
    shareOfVoice: PROVIDER_KIND[provider] === 'search_console' ? null : shareOfVoice(results),
  };
};

const groupBy = <T, K>(items: readonly T[], key: (item: T) => K): Map<K, T[]> => {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
};

export const summariseByProvider = (results: readonly ResultRecord[]): ProviderSummary[] =>
  [...groupBy(results, (r) => r.provider).entries()]
    .map(([provider, rows]) => summariseResults(provider, rows))
    .sort((a, b) => a.provider.localeCompare(b.provider));

export interface OverallSummary {
  checks: number;
  mentions: number;
  mentionRate: number | null;
  shareOfVoice: number | null;
}

/** Answer-type sources only (see the module comment). */
export const summariseOverall = (results: readonly ResultRecord[]): OverallSummary => {
  const answers = results.filter((r) => PROVIDER_KIND[r.provider] !== 'search_console');
  const mentions = answers.filter((r) => r.mentioned).length;
  return {
    checks: answers.length,
    mentions,
    mentionRate: answers.length > 0 ? round(mentions / answers.length, 3) : null,
    shareOfVoice: shareOfVoice(answers),
  };
};

/** Latest result per question + provider from an arbitrary list. */
export const latestPerQuestionProvider = (results: readonly ResultRecord[]): ResultRecord[] => {
  const latest = new Map<string, ResultRecord>();
  for (const r of results) {
    const key = `${r.questionId}:${r.provider}`;
    const current = latest.get(key);
    if (!current || r.checkedAt.getTime() > current.checkedAt.getTime()) latest.set(key, r);
  }
  return [...latest.values()];
};

export interface LatestRow {
  questionId: string;
  question: string;
  keyword: string;
  topic: string;
  isActive: boolean;
  providers: Partial<
    Record<
      ProviderId,
      {
        checkedAt: string;
        source: 'automatic' | 'manual';
        mentioned: boolean;
        position: number | null;
        citations: number;
        metrics: ResultRecord['metrics'];
      }
    >
  >;
}

export const buildLatestMatrix = (
  questions: readonly QuestionRecord[],
  latest: readonly ResultRecord[],
): LatestRow[] => {
  const byQuestion = groupBy(latest, (r) => r.questionId);
  return questions.map((q) => {
    const providers: LatestRow['providers'] = {};
    for (const r of byQuestion.get(q.id) ?? []) {
      const current = providers[r.provider];
      if (current && new Date(current.checkedAt).getTime() > r.checkedAt.getTime()) continue;
      providers[r.provider] = {
        checkedAt: r.checkedAt.toISOString(),
        source: r.source,
        mentioned: r.mentioned,
        position: r.position,
        citations: r.citations.length,
        metrics: r.metrics,
      };
    }
    return {
      questionId: q.id,
      question: q.question,
      keyword: q.keyword,
      topic: q.topic,
      isActive: q.isActive,
      providers,
    };
  });
};

/** Monday 00:00 UTC of the week containing `date`. */
export const weekStart = (date: Date): Date => {
  const day = (date.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - day));
};

export interface TrendPoint {
  weekStart: string;
  overall: OverallSummary;
  providers: ProviderSummary[];
}

/** Weekly buckets (ascending, gaps included as empty weeks). Inside a week only the latest check per question/provider counts. */
export const weeklyTrends = (results: readonly ResultRecord[], from: Date, to: Date): TrendPoint[] => {
  const buckets = groupBy(results, (r) => weekStart(r.checkedAt).getTime());
  const points: TrendPoint[] = [];
  for (let t = weekStart(from).getTime(); t <= to.getTime(); t += 7 * 86_400_000) {
    const rows = latestPerQuestionProvider(buckets.get(t) ?? []);
    points.push({
      weekStart: new Date(t).toISOString().slice(0, 10),
      overall: summariseOverall(rows),
      providers: summariseByProvider(rows),
    });
  }
  return points;
};

export interface CompetitorCount {
  name: string;
  domain: string | null;
  /** Number of checks (latest per question/provider) in which it was named. */
  count: number;
}

export const countCompetitors = (results: readonly ResultRecord[], limit = 20): CompetitorCount[] => {
  const counts = new Map<string, CompetitorCount>();
  for (const r of results) {
    const seen = new Set<string>();
    for (const c of r.competitors) {
      const key = competitorKey(c);
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = counts.get(key);
      if (entry) entry.count += 1;
      else counts.set(key, { name: c.name, domain: c.domain, count: 1 });
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit);
};
