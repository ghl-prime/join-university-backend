import { describe, expect, it } from 'vitest';

import { createScheduler } from '../scheduler.js';
import { createHarness, fakeProvider, makeQuestions, testConfig } from './helpers/fakes.js';

const MONDAY_0630 = new Date('2026-01-19T06:30:00Z'); // Monday 06:00 GMT slot is due

const setup = async (enabled: boolean) => {
  const provider = fakeProvider('gemini');
  const config = testConfig({
    scheduleDefaults: { enabled, dayOfWeek: 1, hour: 6, timezone: 'Europe/London' },
  });
  const h = createHarness({ gemini: provider }, config);
  h.clock.now = MONDAY_0630;
  await makeQuestions(h.store, 2);
  const scheduler = createScheduler({
    store: h.store,
    runner: h.runner,
    effectiveSchedule: async () => ({
      ...config.scheduleDefaults,
      ...(await h.store.getSettings()).schedule,
    }),
    now: () => h.clock.now,
  });
  return { ...h, provider, scheduler };
};

/** Runs execute in the background; wait until the lock is released. */
const settle = async (h: Awaited<ReturnType<typeof setup>>) => {
  for (let i = 0; i < 100 && h.store.lock; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
};

describe('scheduler tick', () => {
  it('does nothing when the schedule is disabled', async () => {
    const h = await setup(false);
    await h.scheduler.tick();
    expect(h.store.data.runs).toHaveLength(0);
  });

  it('starts one scheduled run when the weekly slot is due and never repeats it', async () => {
    const h = await setup(true);
    await h.scheduler.tick();
    await settle(h);
    expect(h.store.data.runs).toHaveLength(1);
    expect(h.store.data.runs[0]).toMatchObject({ trigger: 'schedule', status: 'completed', startedBy: null });

    // Same slot, same or another instance: already claimed.
    await h.scheduler.tick();
    await settle(h);
    expect(h.store.data.runs).toHaveLength(1);
    expect(h.provider.calls).toBe(2);
  });

  it('does not start before the slot, nor long after it', async () => {
    const early = await setup(true);
    early.clock.now = new Date('2026-01-19T05:00:00Z');
    await early.scheduler.tick();
    expect(early.store.data.runs).toHaveLength(0);

    const late = await setup(true);
    late.clock.now = new Date('2026-01-19T20:00:00Z');
    await late.scheduler.tick();
    expect(late.store.data.runs).toHaveLength(0);
  });

  it('can be switched off via the stored schedule even if the env default is on', async () => {
    const h = await setup(true);
    await h.store.saveSchedule({ enabled: false });
    await h.scheduler.tick();
    expect(h.store.data.runs).toHaveLength(0);
  });

  it('marks stale runs interrupted on every tick, even with the schedule off', async () => {
    const h = await setup(false);
    const [q] = h.store.data.questions;
    if (!q) throw new Error('setup');
    const run = await h.store.createRun({
      trigger: 'manual',
      startedBy: null,
      providers: ['gemini'],
      skippedProviders: [],
      pending: [{ questionId: q.id, provider: 'gemini' }],
      lockExpiresAt: new Date(MONDAY_0630.getTime() - 1),
      now: new Date(MONDAY_0630.getTime() - 500_000),
    });
    await h.store.patchRun(run.id, { status: 'running' });
    await h.scheduler.tick();
    expect((await h.store.getRun(run.id))?.status).toBe('interrupted');
  });

  it('resumes a quota-paused run once its reset time has passed (schedule on)', async () => {
    const h = await setup(true);
    const [q] = h.store.data.questions;
    if (!q) throw new Error('setup');
    await h.store.claimScheduleSlot(new Date('2026-01-19T06:00:00Z')); // keep the weekly slot out of the way
    const run = await h.store.createRun({
      trigger: 'manual',
      startedBy: null,
      providers: ['gemini'],
      skippedProviders: [],
      pending: [{ questionId: q.id, provider: 'gemini' }],
      lockExpiresAt: new Date(MONDAY_0630.getTime() + 1_000),
      now: MONDAY_0630,
    });
    await h.store.patchRun(run.id, {
      status: 'paused',
      pauseReason: 'quota',
      resumeAfter: new Date(MONDAY_0630.getTime() - 60_000),
    });
    await h.scheduler.tick();
    await settle(h);
    expect((await h.store.getRun(run.id))?.status).toBe('completed');
  });
});
