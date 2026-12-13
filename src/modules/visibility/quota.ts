import type { ProviderId } from './visibility.constants.js';

/** Pure quota-window arithmetic. Windows are UTC calendar days / months; providers that reset elsewhere are approximated. */

export type QuotaPeriod = 'daily' | 'monthly';

export interface QuotaLimits {
  daily?: number;
  monthly?: number;
}

export interface QuotaCounts {
  daily: number;
  monthly: number;
}

export interface QuotaWindow {
  start: Date;
  resetsAt: Date;
}

export const quotaWindow = (period: QuotaPeriod, now: Date): QuotaWindow => {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  if (period === 'daily') {
    const d = now.getUTCDate();
    return { start: new Date(Date.UTC(y, m, d)), resetsAt: new Date(Date.UTC(y, m, d + 1)) };
  }
  return { start: new Date(Date.UTC(y, m, 1)), resetsAt: new Date(Date.UTC(y, m + 1, 1)) };
};

export interface QuotaStatusEntry {
  limit: number | null;
  used: number;
  remaining: number | null;
  resetsAt: string;
}

export interface QuotaStatus {
  daily: QuotaStatusEntry;
  monthly: QuotaStatusEntry;
  exhausted: boolean;
  /** When the provider can be called again if exhausted (the latest reset of the exhausted windows). */
  availableAt: string | null;
}

export const quotaStatus = (limits: QuotaLimits, counts: QuotaCounts, now: Date): QuotaStatus => {
  const entry = (period: QuotaPeriod): QuotaStatusEntry => {
    const limit = limits[period] ?? null;
    const used = counts[period];
    return {
      limit,
      used,
      remaining: limit === null ? null : Math.max(0, limit - used),
      resetsAt: quotaWindow(period, now).resetsAt.toISOString(),
    };
  };
  const daily = entry('daily');
  const monthly = entry('monthly');
  const exhaustedPeriods = [daily, monthly].filter((e) => e.remaining === 0);
  const availableAt = exhaustedPeriods.length
    ? exhaustedPeriods.map((e) => e.resetsAt).sort()[exhaustedPeriods.length - 1]!
    : null;
  return { daily, monthly, exhausted: exhaustedPeriods.length > 0, availableAt };
};

const PERIODS: QuotaPeriod[] = ['daily', 'monthly'];

/** Parses `gemini.daily=200,brave.monthly=1000` into per-provider overrides; malformed pairs are ignored. */
export const parseQuotaOverrides = (raw: string | undefined): Partial<Record<ProviderId, QuotaLimits>> => {
  const out: Partial<Record<ProviderId, QuotaLimits>> = {};
  for (const pair of (raw ?? '').split(',')) {
    const match = /^\s*([a-z_]+)\.(daily|monthly)\s*=\s*(\d+)\s*$/.exec(pair);
    if (!match) continue;
    const provider = match[1] as ProviderId;
    const period = match[2] as QuotaPeriod;
    if (!PERIODS.includes(period)) continue;
    out[provider] = { ...out[provider], [period]: Number(match[3]) };
  }
  return out;
};
