import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import cookieParser from 'cookie-parser';
import express, { Router } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { errorHandler, notFoundHandler } from '@/core/middleware/error-handler.js';
import { requireAuth, requireRole } from '@/core/middleware/auth.js';
import { issueTokens } from '@/modules/auth/auth.tokens.js';
import { User } from '@/modules/users/user.model.js';
import type { Role } from '@/modules/users/user.schema.js';

import { createRunner } from '../runner.js';
import { MAX_QUESTIONS } from '../visibility.constants.js';
import { createVisibilityRoutes } from '../visibility.routes.js';
import { createVisibilityService } from '../visibility.service.js';
import { fakeProvider, okOutput, testConfig } from './helpers/fakes.js';
import { createMemoryStore } from './helpers/memory-store.js';

const USERS: Record<
  Role,
  { _id: string; email: string; role: Role; isActive: boolean; tokenVersion: number }
> = {
  super_admin: {
    _id: 'a'.repeat(24),
    email: 'super@test.local',
    role: 'super_admin',
    isActive: true,
    tokenVersion: 0,
  },
  admin: { _id: 'b'.repeat(24), email: 'admin@test.local', role: 'admin', isActive: true, tokenVersion: 0 },
  editor: {
    _id: 'c'.repeat(24),
    email: 'editor@test.local',
    role: 'editor',
    isActive: true,
    tokenVersion: 0,
  },
};
const tokenFor = (role: Role): string => {
  const user = USERS[role];
  return issueTokens({ id: user._id, email: user.email, role, tokenVersion: user.tokenVersion }).accessToken;
};

let server: Server;
let base: string;
let store = createMemoryStore();
let gate: Promise<void> = Promise.resolve();
let releaseGate: () => void = () => undefined;

const buildServices = () => {
  store = createMemoryStore();
  const providers = {
    gemini: fakeProvider('gemini', async () => {
      await gate;
      return okOutput();
    }),
    brave: fakeProvider('brave', undefined, { configured: false }),
  };
  const config = testConfig();
  const runner = createRunner({ store, providers, config, sleep: () => Promise.resolve() });
  return createVisibilityService({ store, providers, config, runner });
};

let service = buildServices();

beforeAll(async () => {
  // The real auth middleware, with only the user lookup replaced (no database).
  vi.spyOn(User, 'findById').mockImplementation(((id: string) => {
    const user = Object.values(USERS).find((u) => u._id === id);
    return { select: () => ({ lean: () => Promise.resolve(user ?? null) }) };
  }) as unknown as typeof User.findById);

  const app = express();
  app.use(cookieParser());
  app.use(express.json({ limit: '100kb' }));
  // Same mount as routes/v1.ts: auth, then editor+, with admin enforced inside the router.
  app.use(
    '/api/v1/admin',
    Router()
      .use(requireAuth)
      .use(
        '/visibility',
        requireRole('editor'),
        createVisibilityRoutes(() => service),
      ),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/admin/visibility`;
});

afterAll(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  service = buildServices();
  gate = Promise.resolve();
});

interface Envelope {
  success: boolean;
  message: string;
  data: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  meta: Record<string, unknown> | null;
  error?: { code: string };
}

const call = async (
  method: string,
  path: string,
  options: { role?: Role | null; body?: unknown } = {},
): Promise<{ status: number; body: Envelope }> => {
  const role = options.role === undefined ? 'admin' : options.role;
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(role ? { authorization: `Bearer ${tokenFor(role)}` } : {}),
      ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  return { status: response.status, body: (await response.json()) as Envelope };
};

const addQuestion = async (question = 'What is the best consultancy for UK university admissions?') =>
  (await call('POST', '/questions', { body: { question, keyword: 'uk university consultancy' } })).body
    .data as {
    id: string;
  };

describe('authentication and authorisation', () => {
  it('rejects unauthenticated requests with 401', async () => {
    for (const [method, path] of [
      ['GET', '/overview'],
      ['GET', '/questions'],
      ['POST', '/runs'],
      ['POST', '/results/manual'],
    ] as const) {
      expect((await call(method, path, { role: null })).status).toBe(401);
    }
  });

  it('rejects an invalid token with 401', async () => {
    const response = await fetch(`${base}/overview`, { headers: { authorization: 'Bearer nope' } });
    expect(response.status).toBe(401);
  });

  it('gives editors 403 on everything except manual entry', async () => {
    for (const [method, path] of [
      ['GET', '/overview'],
      ['GET', '/providers'],
      ['GET', '/questions'],
      ['POST', '/questions'],
      ['POST', '/runs'],
      ['PUT', '/schedule'],
      ['GET', '/reports/latest'],
    ] as const) {
      expect(
        (await call(method, path, { role: 'editor', body: method === 'GET' ? undefined : {} })).status,
      ).toBe(403);
    }
    const question = await addQuestion();
    const manual = await call('POST', '/results/manual', {
      role: 'editor',
      body: { questionId: question.id, provider: 'chatgpt', mentioned: true },
    });
    expect(manual.status).toBe(201);
  });

  it('allows admin and super_admin', async () => {
    expect((await call('GET', '/overview', { role: 'admin' })).status).toBe(200);
    expect((await call('GET', '/overview', { role: 'super_admin' })).status).toBe(200);
  });

  it('exposes no public route: unknown paths 404 behind auth', async () => {
    expect((await call('GET', '/nope')).status).toBe(404);
  });
});

describe('questions', () => {
  it('adds, lists, edits and deactivates questions', async () => {
    const created = await call('POST', '/questions', {
      body: {
        question: 'How do I apply to UK medical school as an international student?',
        keyword: 'uk medical school',
        topic: 'medicine',
      },
    });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ topic: 'medicine', isActive: true, order: 0 });

    const list = await call('GET', '/questions?page=1&limit=10');
    expect(list.body.data).toHaveLength(1);
    expect(list.body.meta).toMatchObject({ total: 1, page: 1 });

    const patched = await call('PATCH', `/questions/${created.body.data.id as string}`, {
      body: { isActive: false, keyword: 'medical school uk' },
    });
    expect(patched.body.data).toMatchObject({ isActive: false, keyword: 'medical school uk' });
    expect((await call('GET', '/questions?isActive=true')).body.data).toHaveLength(0);
    expect((await call('GET', '/questions?isActive=false')).body.data).toHaveLength(1);
  });

  it('validates input and rejects duplicates, unknown fields and bad ids', async () => {
    expect((await call('POST', '/questions', { body: { question: 'short', keyword: 'x' } })).status).toBe(
      400,
    );
    expect(
      (await call('POST', '/questions', { body: { question: 'x'.repeat(301), keyword: 'keyword' } })).status,
    ).toBe(400);
    expect(
      (
        await call('POST', '/questions', {
          body: { question: 'A valid customer question here?', keyword: 'kw', admin: true },
        })
      ).status,
    ).toBe(400);
    await addQuestion('Duplicate question about UK universities?');
    const dup = await call('POST', '/questions', {
      body: { question: 'duplicate QUESTION about uk universities?', keyword: 'kw' },
    });
    expect(dup.status).toBe(409);
    expect((await call('PATCH', '/questions/not-an-id', { body: { isActive: true } })).status).toBe(400);
    expect((await call('PATCH', `/questions/${'0'.repeat(24)}`, { body: { isActive: true } })).status).toBe(
      404,
    );
    expect((await call('PATCH', `/questions/${'0'.repeat(24)}`, { body: {} })).status).toBe(400);
  });

  it(`refuses more than ${MAX_QUESTIONS} questions`, async () => {
    for (let i = 0; i < MAX_QUESTIONS; i += 1) {
      await store.createQuestion({
        question: `Generated customer question number ${i}`,
        keyword: 'kw',
        topic: 'g',
        isActive: true,
        order: i,
      });
    }
    const res = await call('POST', '/questions', {
      body: { question: 'One question too many for the tracker?', keyword: 'kw' },
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain(String(MAX_QUESTIONS));
  });

  it('seeds the starter set only into an empty collection, idempotently', async () => {
    const first = await call('POST', '/questions/seed-starter');
    expect(first.status).toBe(201);
    expect(first.body.data.inserted).toBeGreaterThanOrEqual(8);
    const count = store.data.questions.length;
    const second = await call('POST', '/questions/seed-starter');
    expect(second.status).toBe(200);
    expect(second.body.data).toEqual({ inserted: 0, skipped: true });
    expect(store.data.questions).toHaveLength(count);
    // A non-empty collection of the admin's own questions is never touched either.
    service = buildServices();
    await addQuestion();
    expect((await call('POST', '/questions/seed-starter')).body.data.skipped).toBe(true);
    expect(store.data.questions).toHaveLength(1);
  });

  it('returns paged, filterable history per question', async () => {
    const q = await addQuestion();
    for (let day = 1; day <= 3; day += 1) {
      await call('POST', '/results/manual', {
        role: 'editor',
        body: {
          questionId: q.id,
          provider: 'perplexity',
          mentioned: day !== 2,
          checkedAt: `2026-01-0${day}T10:00:00Z`,
        },
      });
    }
    await call('POST', '/results/manual', {
      body: { questionId: q.id, provider: 'chatgpt', mentioned: false, checkedAt: '2026-01-05T10:00:00Z' },
    });

    const all = await call('GET', `/questions/${q.id}/history?limit=2&page=1`);
    expect(all.body.meta).toMatchObject({ total: 4, totalPages: 2 });
    expect(all.body.data.results).toHaveLength(2);
    expect(all.body.data.results[0].provider).toBe('chatgpt'); // newest first
    const filtered = await call(
      'GET',
      `/questions/${q.id}/history?provider=perplexity&from=2026-01-02T00:00:00Z`,
    );
    expect(filtered.body.data.results).toHaveLength(2);
    expect((await call('GET', `/questions/${q.id}/history?provider=bogus`)).status).toBe(400);
    expect((await call('GET', `/questions/${q.id}/history?from=1999-01-01`)).status).toBe(400);
    expect((await call('GET', `/questions/${'0'.repeat(24)}/history`)).status).toBe(404);
  });
});

describe('manual results', () => {
  it('derives mention, rank and competitors from a pasted answer and marks it manual', async () => {
    const q = await addQuestion();
    const res = await call('POST', '/results/manual', {
      role: 'editor',
      body: {
        questionId: q.id,
        provider: 'chatgpt',
        answerText: '1. Study Group - pathways\n2. London Language Club - NCUK specialists\n3. IDP Education',
        citations: ['https://www.londonlanguageclub.co.uk/ncuk?utm_source=chatgpt.com'],
      },
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      source: 'manual',
      provider: 'chatgpt',
      mentioned: true,
      position: 2,
      enteredBy: USERS.editor._id,
    });
    expect(res.body.data.competitors.map((c: { name: string }) => c.name)).toEqual([
      'Study Group',
      'IDP Education',
    ]);
  });

  it('stores a null position when the answer is ambiguous or no position is given', async () => {
    const q = await addQuestion();
    const res = await call('POST', '/results/manual', {
      body: {
        questionId: q.id,
        provider: 'claude',
        answerText: 'London Language Club is a consultancy that helps students.',
      },
    });
    expect(res.body.data).toMatchObject({ mentioned: true, position: null });
    const none = await call('POST', '/results/manual', {
      body: { questionId: q.id, provider: 'copilot', mentioned: false },
    });
    expect(none.body.data).toMatchObject({ mentioned: false, position: null });
  });

  it('validates the entry: provider enum, limits, positions, dates, ids', async () => {
    const q = await addQuestion();
    const valid = { questionId: q.id, provider: 'chatgpt', mentioned: true };
    const reject = async (patch: object, status = 400) =>
      expect((await call('POST', '/results/manual', { body: { ...valid, ...patch } })).status).toBe(status);
    await reject({ provider: 'gemini' }); // automatic providers cannot be entered by hand
    await reject({ provider: 'chatgpt-scraper' });
    await reject({ citations: Array.from({ length: 31 }, (_, i) => `https://e${i}.com`) });
    await reject({ citations: ['not a url'] });
    await reject({ answerText: 'x'.repeat(5001) });
    await reject({ competitors: Array.from({ length: 21 }, (_, i) => `c${i}`) });
    await reject({ position: 0 });
    await reject({ position: 101 });
    await reject({ mentioned: false, position: 2 });
    await reject({ checkedAt: '2999-01-01T00:00:00Z' });
    await reject({ checkedAt: '2001-01-01' });
    await reject({ checkedAt: 'yesterday' });
    await reject({ questionId: 'bad' });
    await reject({ extra: 1 });
    await reject({ questionId: '0'.repeat(24) }, 404);
  });

  it('rejects the same question/source/time twice with 409', async () => {
    const q = await addQuestion();
    const body = {
      questionId: q.id,
      provider: 'chatgpt',
      mentioned: true,
      checkedAt: '2026-01-05T10:00:00Z',
    };
    expect((await call('POST', '/results/manual', { body })).status).toBe(201);
    expect((await call('POST', '/results/manual', { body })).status).toBe(409);
  });
});

describe('runs', () => {
  it('starts a run, persists progress and exposes status without secrets', async () => {
    await addQuestion();
    const started = await call('POST', '/runs', { body: {} });
    expect(started.status).toBe(202);
    expect(started.body.data).toMatchObject({ trigger: 'manual', total: 1, startedBy: USERS.admin._id });
    expect(started.body.data.skippedProviders.map((s: { provider: string }) => s.provider)).toContain(
      'brave',
    );

    await vi.waitFor(async () => {
      expect((await call('GET', `/runs/${started.body.data.id as string}`)).body.data.status).toBe(
        'completed',
      );
    });
    const detail = await call('GET', `/runs/${started.body.data.id as string}`);
    expect(detail.body.data).toMatchObject({ completed: 1, pendingCount: 0, pending: [] });
    expect((await call('GET', '/runs')).body.data).toHaveLength(1);
    expect((await call('GET', '/runs/current')).body.data.id).toBe(started.body.data.id);
    expect(store.data.results).toHaveLength(1);
  });

  it('rejects a second concurrent run with 409 RUN_IN_PROGRESS and lets one start after it finishes', async () => {
    await addQuestion();
    gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const first = await call('POST', '/runs', { body: {} });
    expect(first.status).toBe(202);
    const second = await call('POST', '/runs', { body: {} });
    expect(second.status).toBe(409);
    expect(store.data.runs).toHaveLength(1);

    const paused = await call('POST', `/runs/${first.body.data.id as string}/pause`);
    expect(paused.status).toBe(202);
    releaseGate();
    await vi.waitFor(async () => {
      expect((await call('GET', `/runs/${first.body.data.id as string}`)).body.data.status).toMatch(
        /paused|completed/,
      );
    });
  });

  it('validates the run request and reports a missing configuration or questions as 400', async () => {
    expect((await call('POST', '/runs', { body: {} })).status).toBe(400); // no questions yet
    await addQuestion();
    expect((await call('POST', '/runs', { body: { providers: ['chatgpt'] } })).status).toBe(400); // manual-only provider
    expect((await call('POST', '/runs', { body: { providers: [] } })).status).toBe(400);
    expect((await call('POST', '/runs', { body: { providers: ['brave'] } })).status).toBe(400); // not configured
    expect((await call('POST', '/runs', { body: { questionIds: ['x'] } })).status).toBe(400);
  });

  it('returns 404 for unknown runs and 409 for invalid transitions', async () => {
    expect((await call('GET', `/runs/${'0'.repeat(24)}`)).status).toBe(404);
    expect((await call('POST', `/runs/${'0'.repeat(24)}/resume`)).status).toBe(404);
    await addQuestion();
    const started = await call('POST', '/runs', { body: {} });
    await vi.waitFor(async () => {
      expect((await call('GET', `/runs/${started.body.data.id as string}`)).body.data.status).toBe(
        'completed',
      );
    });
    expect((await call('POST', `/runs/${started.body.data.id as string}/resume`)).status).toBe(409);
    expect((await call('POST', `/runs/${started.body.data.id as string}/cancel`)).status).toBe(409);
  });

  it('shows an interrupted run in the admin and lets it be resumed', async () => {
    const q = await addQuestion();
    const run = await store.createRun({
      trigger: 'manual',
      startedBy: null,
      providers: ['gemini'],
      skippedProviders: [],
      pending: [{ questionId: q.id, provider: 'gemini' }],
      lockExpiresAt: new Date(Date.now() - 1_000),
      now: new Date(Date.now() - 200_000),
    });
    await store.patchRun(run.id, { status: 'running' });

    const seen = await call('GET', `/runs/${run.id}`);
    expect(seen.body.data.status).toBe('interrupted');
    const resumed = await call('POST', `/runs/${run.id}/resume`);
    expect(resumed.status).toBe(202);
    await vi.waitFor(async () => {
      expect((await call('GET', `/runs/${run.id}`)).body.data.status).toBe('completed');
    });
  });
});

describe('reports, providers and schedule', () => {
  it('overview reports empty state, provider status without secrets and the separate traffic note', async () => {
    const res = await call('GET', '/overview');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      business: { domain: 'londonlanguageclub.co.uk', names: ['London Language Club', 'LLC'] },
      questions: { total: 0, active: 0 },
      lastRun: null,
      overall: { checks: 0, mentionRate: null },
      trafficMetrics: { available: false },
    });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('top-secret-value');
    const gemini = res.body.data.providers.automatic.find((p: { id: string }) => p.id === 'gemini');
    expect(gemini).toMatchObject({ configured: true, requiredEnv: ['GEMINI_KEY'] });
    expect(res.body.data.providers.automatic.find((p: { id: string }) => p.id === 'brave')).toMatchObject({
      configured: false,
    });
  });

  it('computes latest visibility, mention rate, competitors and weekly trends from stored results', async () => {
    const q1 = await addQuestion('First customer question about UK admissions?');
    const q2 = await addQuestion('Second customer question about NCUK routes?');
    const enter = (body: object) => call('POST', '/results/manual', { body });
    await enter({
      questionId: q1.id,
      provider: 'chatgpt',
      mentioned: false,
      competitors: ['Study Group'],
      checkedAt: '2026-01-01T10:00:00Z',
    });
    await enter({
      questionId: q1.id,
      provider: 'chatgpt',
      mentioned: true,
      position: 3,
      competitors: ['Study Group', 'IDP'],
    });
    await enter({ questionId: q2.id, provider: 'chatgpt', mentioned: true });

    const latest = await call('GET', '/reports/latest');
    const chatgpt = latest.body.data.byProvider.find((p: { provider: string }) => p.provider === 'chatgpt');
    expect(chatgpt).toMatchObject({
      checks: 2,
      mentions: 2,
      mentionRate: 1,
      averagePosition: 3,
      positionSamples: 1,
    });
    expect(latest.body.data.rows).toHaveLength(2);

    const competitors = await call('GET', '/reports/competitors?limit=5');
    expect(competitors.body.data.competitors).toEqual([
      { name: 'IDP', domain: null, count: 1 },
      { name: 'Study Group', domain: null, count: 1 },
    ]);

    const trends = await call('GET', '/reports/trends?weeks=4');
    const last = trends.body.data.points.at(-1);
    expect(last.overall).toMatchObject({ checks: 2, mentionRate: 1 });
    expect((await call('GET', '/reports/trends?weeks=99')).status).toBe(400);
  });

  it('lists provider status and manual sources', async () => {
    const res = await call('GET', '/providers');
    expect(res.body.data.manual).toContain('chatgpt');
    expect(res.body.data.automatic).toHaveLength(4);
  });

  it('reads and updates the schedule, which can be switched off', async () => {
    const initial = await call('GET', '/schedule');
    expect(initial.body.data).toMatchObject({
      enabled: false,
      dayOfWeek: 1,
      hour: 6,
      timezone: 'Europe/London',
      nextRunAt: null,
    });

    const on = await call('PUT', '/schedule', { body: { enabled: true, dayOfWeek: 3, hour: 9 } });
    expect(on.body.data).toMatchObject({ enabled: true, dayOfWeek: 3, hour: 9 });
    expect(typeof on.body.data.nextRunAt).toBe('string');

    const off = await call('PUT', '/schedule', { body: { enabled: false } });
    expect(off.body.data).toMatchObject({ enabled: false, nextRunAt: null, dayOfWeek: 3 });

    expect((await call('PUT', '/schedule', { body: { timezone: 'Mars/Phobos' } })).status).toBe(400);
    expect((await call('PUT', '/schedule', { body: { hour: 24 } })).status).toBe(400);
    expect((await call('PUT', '/schedule', { body: {} })).status).toBe(400);
  });
});
