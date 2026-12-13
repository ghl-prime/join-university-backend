import type { ScheduleSettings } from './visibility.types.js';

/** Pure weekly-schedule arithmetic (day + hour in an IANA timezone, DST aware). No timers here. */

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** `monday`, `mon`, `1`... -> 0-6 (0 = Sunday); falls back to Monday. */
export const parseDayOfWeek = (value: string | number | undefined): number => {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6) return value;
  const text = String(value ?? '')
    .trim()
    .toLowerCase();
  if (/^[0-6]$/.test(text)) return Number(text);
  const index = DAY_NAMES.findIndex((name) => name === text || name.slice(0, 3) === text);
  return index >= 0 ? index : 1;
};

export const isValidTimezone = (timezone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
};

/** Offset (ms) of `timezone` from UTC at the instant `at` (positive east of Greenwich). */
const zoneOffsetMs = (at: number, timezone: string): number => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(at / 1000) * 1000;
};

/** The UTC instant at which the wall clock in `timezone` reads y-m-d hour:00. */
const zonedTimeToUtc = (y: number, m: number, d: number, hour: number, timezone: string): number => {
  const guess = Date.UTC(y, m, d, hour);
  const first = guess - zoneOffsetMs(guess, timezone);
  return guess - zoneOffsetMs(first, timezone);
};

const localDate = (at: number, timezone: string): { y: number; m: number; d: number } => {
  const local = new Date(at + zoneOffsetMs(at, timezone));
  return { y: local.getUTCFullYear(), m: local.getUTCMonth(), d: local.getUTCDate() };
};

/** All scheduled instants within [now - 8 days, now + 8 days], ascending. */
const slotsAround = (now: Date, schedule: ScheduleSettings): number[] => {
  const base = localDate(now.getTime(), schedule.timezone);
  const slots: number[] = [];
  for (let offset = -8; offset <= 8; offset += 1) {
    const day = new Date(Date.UTC(base.y, base.m, base.d + offset));
    if (day.getUTCDay() !== schedule.dayOfWeek) continue;
    slots.push(
      zonedTimeToUtc(
        day.getUTCFullYear(),
        day.getUTCMonth(),
        day.getUTCDate(),
        schedule.hour,
        schedule.timezone,
      ),
    );
  }
  return slots.sort((a, b) => a - b);
};

/** First scheduled instant strictly after `now`; null when the schedule is disabled. */
export const nextRunAt = (now: Date, schedule: ScheduleSettings): Date | null => {
  if (!schedule.enabled) return null;
  const next = slotsAround(now, schedule).find((slot) => slot > now.getTime());
  return next === undefined ? null : new Date(next);
};

/** Most recent scheduled instant at or before `now`; null when disabled. */
export const previousRunAt = (now: Date, schedule: ScheduleSettings): Date | null => {
  if (!schedule.enabled) return null;
  const past = slotsAround(now, schedule).filter((slot) => slot <= now.getTime());
  const last = past[past.length - 1];
  return last === undefined ? null : new Date(last);
};

/**
 * The slot that is due to run: the latest slot <= now that is newer than `lastScheduledSlot` and no older than
 * `catchUpMs` (so a long outage does not trigger a surprise run days later). Null when nothing is due.
 */
export const dueSlot = (
  now: Date,
  schedule: ScheduleSettings,
  lastScheduledSlot: Date | null,
  catchUpMs = 6 * 3_600_000,
): Date | null => {
  const slot = previousRunAt(now, schedule);
  if (!slot) return null;
  if (now.getTime() - slot.getTime() > catchUpMs) return null;
  if (lastScheduledSlot && lastScheduledSlot.getTime() >= slot.getTime()) return null;
  return slot;
};
