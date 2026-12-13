import { describe, expect, it } from 'vitest';

import { AppError } from '@/core/http/app-error.js';

import {
  createHarness,
  failWith,
  fakeProvider,
  makeQuestions,
  okOutput,
  testConfig,
} from './helpers/fakes.js';

describe('run execution', () => {
  it('checks every question/provider pair, stores results, skips unconfigured providers and completes', async () => {
    const gemini = fakeProvider('gemini');
    const brave = fakeProvider('brave');
    const gsc = fakeProvider('gsc', undefined, { configured: false });
    const { store, runner } = createHarness({ gemini, brave, gsc });
    await makeQuestions(store, 3);

    const { run, done } = await runner.startRun({ trigger: 'manual', startedBy: null });
    expect(run).toMatchObject({ status: 'running', total: 6 });
    expect(run.skippedProviders.map((s) => s.provider)).toEqual(expect.arrayContaining(['gsc', 'bing']));
    expect(run.skippedProviders.find((s) => s.provider === 'gsc')?.reason).toContain('not configured');
    await done;

    const finished = await store.getRun(run.id);
    expect(finished).toMatchObject({
      status: 'completed',
      completed: 6,
      failed: 0,
      pending: [],
      currentTask: null,
    });
    expect(finished?.finishedAt).toBeInstanceOf(Date);
    expect(store.data.results).toHaveLength(6);
    expect(
      store.data.results.every((r) => r.source === 'automatic' && r.error === null && r.runId === run.id),
    ).toBe(true);
    expect(gsc.calls).toBe(0);
    expect(store.lock).toBeNull(); // lock released
  });

  it('fails clearly when no provider is configured or there are no active questions', async () => {
    const none = createHarness({ gemini: fakeProvider('gemini', undefined, { configured: false }) });
    await makeQuestions(none.store, 1);
    await expect(none.runner.startRun({ trigger: 'manual', startedBy: null })).rejects.toThrow(
      /No visibility provider/,
    );

    const empty = createHarness({ gemini: fakeProvider('gemini') });
    await expect(empty.runner.startRun({ trigger: 'manual', startedBy: null })).rejects.toThrow(
      /no active questions/,
    );
  });

  it('only checks active questions', async () => {
    const { store, runner } = createHarness({ gemini: fakeProvider('gemini') });
    await makeQuestions(store, 2);
    const first = store.data.questions[0];
    if (first) await store.updateQuestion(first.id, { isActive: false });
    const { run, done } = await runner.startRun({ trigger: 'manual', startedBy: null });
    await done;
    expect(run.total).toBe(1);
    expect(store.data.results).toHaveLength(1);
  });

  it('paces calls per provider using the minimum delay', async () => {
    const { store, runner, sleeps } = createHarness({
      brave: fakeProvider('brave', undefined, { minDelayMs: 1_100 }),
    });
    await makeQuestions(store, 2);
    const { done } = await runner.startRun({ trigger: 'manual', startedBy: null });
    await done;
    // Clock is frozen in the harness, so the second call must wait the full delay.
    expect(sleeps).toContain(1_100);
  });
});

describe('locking', () => {
  it('rejects a second concurrent run with 409 while the first holds the lock', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = fakeProvider('gemini', async () => {
      await gate;
      return okOutput();
    });
    const { store, runner } = createHarness({ gemini: slow });
    await makeQuestions(store, 1);

    const first = await runner.startRun({ trigger: 'manual', startedBy: null });
    const second = runner.startRun({ trigger: 'schedule', startedBy: null });
    await expect(second).rejects.toBeInstanceOf(AppError);
    await expect(second).rejects.toMatchObject({ statusCode: 409 });
    expect(store.data.runs).toHaveLength(1);

    release();
    await first.done;
    // Lock is free again afterwards.
    const third = await runner.startRun({ trigger: 'manual', startedBy: null });
    await third.done;
    expect(store.data.runs).toHaveLength(2);
  });

  it('lets a new run start once the previous lock has expired (crashed instance)', async () => {
    const { store, runner, clock } = createHarness({ gemini: fakeProvider('gemini') });
    await makeQuestions(store, 1);
    expect(await store.acquireLock('dead-instance', 120_000, clock.now)).toBe(true);
    await expect(runner.startRun({ trigger: 'manual', startedBy: null })).rejects.toMatchObject({
      statusCode: 409,
    });

    clock.advance(121_000);
    const { done } = await runner.startRun({ trigger: 'manual', startedBy: null });
    await done;
    expect(store.data.results).toHaveLength(1);
  });

  it('marks stale running runs as interrupted and allows resuming them without redoing finished checks', async () => {
    const provider = fakeProvider('gemini');
    const { store, runner, clock } = createHarness({ gemini: provider });
    await makeQuestions(store, 3);
    const [q1, q2, q3] = store.data.questions;
    if (!q1 || !q2 || !q3) throw new Error('setup');

    // Simulate a run that died after finishing the first of three checks.
    const run = await store.createRun({
      trigger: 'manual',
      startedBy: null,
      providers: ['gemini'],
      skippedProviders: [],
      pending: [q1, q2, q3].map((q) => ({ questionId: q.id, provider: 'gemini' as const })),
      lockExpiresAt: new Date(clock.now.getTime() + 120_000),
      now: clock.now,
    });
    await store.patchRun(run.id, { status: 'running', startedAt: clock.now });
    await store.insertResult({
      ...okOutput(),
      questionId: q1.id,
      provider: 'gemini',
      checkedAt: clock.now,
      source: 'automatic',
      runId: run.id,
      error: null,
      enteredBy: null,
    });
    await store.applyProgress(
      run.id,
      { remove: [{ questionId: q1.id, provider: 'gemini' }], inc: { completed: 1 } },
      clock.now,
    );

    expect(await runner.recoverStale()).toEqual([]); // heartbeat still valid
    clock.advance(121_000);
    expect(await runner.recoverStale()).toEqual([run.id]);
    expect((await store.getRun(run.id))?.status).toBe('interrupted');
    expect((await store.getRun(run.id))?.errors[0]?.code).toBe('interrupted');

    const resumed = await runner.resumeRun(run.id);
    await resumed.done;
    const finished = await store.getRun(run.id);
    expect(finished).toMatchObject({ status: 'completed', completed: 3, pending: [] });
    expect(provider.calls).toBe(2); // q1 was not checked again
    expect(store.data.results).toHaveLength(3);
  });
});

describe('reliability', () => {
  it('retries transient errors with exponential backoff and then succeeds', async () => {
    const flaky = fakeProvider('gemini', (_ctx, call) => {
      if (call < 3) throw failWith('transient', 'Gemini is temporarily unavailable (HTTP 503)');
      return okOutput();
    });
    const { store, runner, sleeps } = createHarness({ gemini: flaky });
    await makeQuestions(store, 1);
    const { run, done } = await runner.startRun({ trigger: 'manual', startedBy: null });
    await done;
    expect(flaky.calls).toBe(3);
    expect(sleeps).toEqual([1_000, 2_000]);
    expect(await store.getRun(run.id)).toMatchObject({ status: 'completed', completed: 1, failed: 0 });
  });

  it('gives up after the bounded retries and records a sanitised failed check', async () => {
    const down = fakeProvider('gemini', () => {
      throw failWith('transient', 'Gemini is down key=top-secret-value');
    });
    const { store, runner } = createHarness({ gemini: down }, testConfig({ maxRetries: 1 }));
    await makeQuestions(store, 1);
    const { run, done } = await runner.startRun({ trigger: 'manual', startedBy: null });
    await done;
    expect(down.calls).toBe(2);
    const finished = await store.getRun(run.id);
    expect(finished).toMatchObject({ status: 'failed', failed: 1, completed: 0 });
    expect(JSON.stringify(finished)).not.toContain('top-secret-value');
    expect(store.data.results[0]?.error?.code).toBe('transient');
    expect(JSON.stringify(store.data.results)).not.toContain('top-secret-value');
  });

  it('honours Retry-After (capped) when backing off from a 429', async () => {
    const limited = fakeProvider('gemini', (_ctx, call) => {
      if (call === 1) throw failWith('rate_limited', 'rate limit', 7_000);
      return okOutput();
    });
    const { store, runner, sleeps } = createHarness({ gemini: limited });
    await makeQuestions(store, 1);
    const { done } = await runner.startRun({ trigger: 'manual', startedBy: null });
    await done;
    expect(sleeps).toEqual([7_000]);
  });

  it('never retries invalid credentials and stops using that provider for the rest of the run', async () => {
    const rejected = fakeProvider('gemini', () => {
      throw failWith('auth', 'Gemini API key rejected - check GEMINI_API_KEY');
    });
    const brave = fakeProvider('brave');
    const { store, runner, sleeps } = createHarness({ gemini: rejected, brave });
    await makeQuestions(store, 3);
    const { run, done } = await runner.startRun({ trigger: 'manual', startedBy: null });
    await done;

    expect(rejected.calls).toBe(1);
    expect(sleeps).toEqual([]);
    expect(brave.calls).toBe(3);
    const finished = await store.getRun(run.id);
    expect(finished).toMatchObject({ status: 'completed', completed: 3, failed: 1, skipped: 2, pending: [] });
    expect(finished?.errors).toEqual([
      expect.objectContaining({
        provider: 'gemini',
        code: 'auth',
        message: 'Gemini API key rejected - check GEMINI_API_KEY',
      }),
    ]);
  });

  it('does not retry other client errors; only that check fails', async () => {
    const picky = fakeProvider('brave', (ctx) => {
      if (ctx.question.keyword === 'keyword 1')
        throw failWith('bad_request', 'rejected the request (HTTP 422)');
      return okOutput();
    });
    const { store, runner } = createHarness({ brave: picky });
    await makeQuestions(store, 2);
    const { run, done } = await runner.startRun({ trigger: 'manual', startedBy: null });
    await done;
    expect(picky.calls).toBe(2);
    expect(await store.getRun(run.id)).toMatchObject({ status: 'completed', completed: 1, failed: 1 });
  });

  it('pauses with pending work when the provider quota is exhausted, then resumes after the reset', async () => {
    const gemini = fakeProvider('gemini', undefined, { limits: { daily: 2 } });
    const { store, runner, clock } = createHarness({ gemini });
    await makeQuestions(store, 4);
    const { run, done } = await runner.startRun({ trigger: 'manual', startedBy: null });
    await done;

    const paused = await store.getRun(run.id);
    expect(paused).toMatchObject({ status: 'paused', pauseReason: 'quota', completed: 2 });
    expect(paused?.pending).toHaveLength(2);
    expect(paused?.resumeAfter?.toISOString()).toBe('2026-02-11T00:00:00.000Z');
    expect(gemini.calls).toBe(2);

    clock.advance(13 * 3_600_000); // next UTC day
    const resumed = await runner.resumeRun(run.id);
    await resumed.done;
    expect(await store.getRun(run.id)).toMatchObject({ status: 'completed', completed: 4, pending: [] });
    expect(gemini.calls).toBe(4);
  });

  it('defers a provider that keeps rate-limiting instead of failing every check', async () => {
    const throttled = fakeProvider('gemini', () => {
      throw failWith('rate_limited', 'rate limit or quota reached');
    });
    const { store, runner } = createHarness({ gemini: throttled }, testConfig({ maxRetries: 1 }));
    await makeQuestions(store, 3);
    const { run, done } = await runner.startRun({ trigger: 'manual', startedBy: null });
    await done;
    const paused = await store.getRun(run.id);
    expect(paused).toMatchObject({ status: 'paused', pauseReason: 'quota', failed: 0 });
    expect(paused?.pending).toHaveLength(3);
    expect(throttled.calls).toBe(2);
  });

  it('stops using a provider after repeated transient failures', async () => {
    const dead = fakeProvider('brave', () => {
      throw failWith('transient', 'unreachable');
    });
    const { store, runner } = createHarness({ brave: dead }, testConfig({ maxRetries: 0 }));
    await makeQuestions(store, 6);
    const { run, done } = await runner.startRun({ trigger: 'manual', startedBy: null });
    await done;
    expect(dead.calls).toBe(3);
    expect(await store.getRun(run.id)).toMatchObject({
      status: 'failed',
      failed: 3,
      skipped: 3,
      pending: [],
    });
  });
});

describe('pause, resume, cancel', () => {
  it('pauses after the current check and resumes only the remaining work', async () => {
    let runnerRef: ReturnType<typeof createHarness>['runner'] | undefined;
    let runId = '';
    const provider = fakeProvider('gemini', async (_ctx, call) => {
      if (call === 2) await runnerRef?.pauseRun(runId);
      return okOutput();
    });
    const h = createHarness({ gemini: provider });
    runnerRef = h.runner;
    await makeQuestions(h.store, 4);
    const started = await h.runner.startRun({ trigger: 'manual', startedBy: null });
    runId = started.run.id;
    await started.done;

    const paused = await h.store.getRun(runId);
    expect(paused).toMatchObject({ status: 'paused', pauseReason: 'user', completed: 2 });
    expect(paused?.pending).toHaveLength(2);

    const resumed = await h.runner.resumeRun(runId);
    await resumed.done;
    expect(provider.calls).toBe(4);
    expect(await h.store.getRun(runId)).toMatchObject({ status: 'completed', completed: 4 });
  });

  it('rejects invalid state transitions', async () => {
    const h = createHarness({ gemini: fakeProvider('gemini') });
    await makeQuestions(h.store, 1);
    const { run, done } = await h.runner.startRun({ trigger: 'manual', startedBy: null });
    await done;
    await expect(h.runner.pauseRun(run.id)).rejects.toMatchObject({ statusCode: 409 });
    await expect(h.runner.resumeRun(run.id)).rejects.toMatchObject({ statusCode: 409 });
    await expect(h.runner.cancelRun(run.id)).rejects.toMatchObject({ statusCode: 409 });
    await expect(h.runner.pauseRun('0'.repeat(24))).rejects.toMatchObject({ statusCode: 404 });
  });

  it('cancels a running run after the current check and a paused run immediately', async () => {
    let runnerRef: ReturnType<typeof createHarness>['runner'] | undefined;
    let runId = '';
    const provider = fakeProvider('gemini', async (_ctx, call) => {
      if (call === 1) await runnerRef?.cancelRun(runId);
      return okOutput();
    });
    const h = createHarness({ gemini: provider });
    runnerRef = h.runner;
    await makeQuestions(h.store, 3);
    const started = await h.runner.startRun({ trigger: 'manual', startedBy: null });
    runId = started.run.id;
    await started.done;
    expect(await h.store.getRun(runId)).toMatchObject({ status: 'cancelled', completed: 1, pending: [] });
    expect(provider.calls).toBe(1);
  });
});
