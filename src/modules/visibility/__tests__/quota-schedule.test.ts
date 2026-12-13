import { describe, expect, it } from 'vitest';

import { parseQuotaOverrides, quotaStatus, quotaWindow } from '../quota.js';
import { redactSecrets, safeMessage } from '../redact.js';
import { dueSlot, nextRunAt, parseDayOfWeek, previousRunAt } from '../schedule.js';
import type { ScheduleSettings } from '../visibility.types.js';

describe('quota windows', () => {
  it('computes UTC daily and monthly windows and reset times', () => {
    const now = new Date('2026-03-31T22:30:00Z');
    expect(quotaWindow('daily', now)).toEqual({
      start: new Date('2026-03-31T00:00:00Z'),
      resetsAt: new Date('2026-04-01T00:00:00Z'),
    });
    expect(quotaWindow('monthly', now).resetsAt).toEqual(new Date('2026-04-01T00:00:00Z'));
    // December rolls into the next year.
    expect(quotaWindow('monthly', new Date('2026-12-15T00:00:00Z')).resetsAt).toEqual(
      new Date('2027-01-01T00:00:00Z'),
    );
  });

  it('reports remaining quota and when an exhausted provider is available again', () => {
    const now = new Date('2026-03-10T12:00:00Z');
    const open = quotaStatus({ daily: 10, monthly: 100 }, { daily: 4, monthly: 40 }, now);
    expect(open).toMatchObject({ exhausted: false, availableAt: null });
    expect(open.daily).toMatchObject({ limit: 10, used: 4, remaining: 6 });

    const dailyOut = quotaStatus({ daily: 10, monthly: 100 }, { daily: 10, monthly: 40 }, now);
    expect(dailyOut).toMatchObject({ exhausted: true, availableAt: '2026-03-11T00:00:00.000Z' });

    // Both exhausted: available only after the later (monthly) reset.
    const bothOut = quotaStatus({ daily: 10, monthly: 100 }, { daily: 10, monthly: 100 }, now);
    expect(bothOut.availableAt).toBe('2026-04-01T00:00:00.000Z');
  });

  it('treats a missing limit as unlimited', () => {
    const status = quotaStatus({}, { daily: 999, monthly: 9999 }, new Date());
    expect(status).toMatchObject({ exhausted: false });
    expect(status.daily.remaining).toBeNull();
  });

  it('parses limit overrides and ignores malformed pairs', () => {
    expect(
      parseQuotaOverrides('gemini.daily=200, brave.monthly=1000,bogus,gsc.hourly=5,bing.daily=x'),
    ).toEqual({
      gemini: { daily: 200 },
      brave: { monthly: 1000 },
    });
    expect(parseQuotaOverrides(undefined)).toEqual({});
  });
});

describe('weekly schedule', () => {
  const monday6London: ScheduleSettings = { enabled: true, dayOfWeek: 1, hour: 6, timezone: 'Europe/London' };

  it('parses day names and numbers, defaulting to Monday', () => {
    expect(parseDayOfWeek('Sunday')).toBe(0);
    expect(parseDayOfWeek('fri')).toBe(5);
    expect(parseDayOfWeek('3')).toBe(3);
    expect(parseDayOfWeek('nonsense')).toBe(1);
  });

  it('computes the next run in the schedule timezone (winter = UTC, summer = UTC+1)', () => {
    // Wed 2026-01-14 12:00 UTC -> Mon 2026-01-19 06:00 GMT
    expect(nextRunAt(new Date('2026-01-14T12:00:00Z'), monday6London)?.toISOString()).toBe(
      '2026-01-19T06:00:00.000Z',
    );
    // Wed 2026-07-15 -> Mon 2026-07-20 06:00 BST = 05:00 UTC
    expect(nextRunAt(new Date('2026-07-15T12:00:00Z'), monday6London)?.toISOString()).toBe(
      '2026-07-20T05:00:00.000Z',
    );
  });

  it('moves to the following week once the slot has passed and is strictly after now', () => {
    const slot = new Date('2026-01-19T06:00:00Z');
    expect(nextRunAt(slot, monday6London)?.toISOString()).toBe('2026-01-26T06:00:00.000Z');
    expect(nextRunAt(new Date(slot.getTime() - 1), monday6London)?.toISOString()).toBe(slot.toISOString());
  });

  it('handles the DST change week (clocks go forward 2026-03-29)', () => {
    const sunday3 = { ...monday6London, dayOfWeek: 0, hour: 3 };
    // 03:00 on 29 March 2026 exists as 03:00 BST = 02:00 UTC
    expect(nextRunAt(new Date('2026-03-28T12:00:00Z'), sunday3)?.toISOString()).toBe(
      '2026-03-29T02:00:00.000Z',
    );
    // Week after the change: Sunday 5 April 03:00 BST = 02:00 UTC
    expect(nextRunAt(new Date('2026-03-29T12:00:00Z'), sunday3)?.toISOString()).toBe(
      '2026-04-05T02:00:00.000Z',
    );
  });

  it('returns null when disabled', () => {
    const off = { ...monday6London, enabled: false };
    expect(nextRunAt(new Date(), off)).toBeNull();
    expect(previousRunAt(new Date(), off)).toBeNull();
    expect(dueSlot(new Date('2026-01-19T06:30:00Z'), off, null)).toBeNull();
  });

  it('finds the due slot once, within the catch-up window only', () => {
    const slot = new Date('2026-01-19T06:00:00Z');
    expect(dueSlot(new Date('2026-01-19T06:30:00Z'), monday6London, null)?.toISOString()).toBe(
      slot.toISOString(),
    );
    // Already claimed.
    expect(dueSlot(new Date('2026-01-19T06:30:00Z'), monday6London, slot)).toBeNull();
    // Before the slot of this week: the previous slot (a week ago) is too old to catch up.
    expect(dueSlot(new Date('2026-01-19T05:59:00Z'), monday6London, null)).toBeNull();
    // Long outage: no surprise run 10 hours late.
    expect(dueSlot(new Date('2026-01-19T16:00:00Z'), monday6London, null)).toBeNull();
  });
});

describe('secret redaction', () => {
  it('removes configured secrets and common key shapes from text', () => {
    const text =
      'GET https://x.test/api?apikey=SECRET123456&siteUrl=a failed; Bearer abcdefghijklmnop; key AIzaSyA1234567890abcdefghijk; x-goog-api-key: topsecretvalue';
    const out = redactSecrets(text, ['SECRET123456']);
    expect(out).not.toMatch(/SECRET123456|abcdefghijklmnop|AIzaSy|topsecretvalue/);
    expect(out).toContain('[redacted]');
  });

  it('removes PEM private keys and truncates safe messages', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkq\n-----END PRIVATE KEY-----';
    expect(redactSecrets(`bad key ${pem} here`)).toBe('bad key [redacted] here');
    expect(safeMessage('x'.repeat(1000), [], 50)).toHaveLength(50);
  });
});
