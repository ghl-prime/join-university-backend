import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { createBingProvider } from '../providers/bing.js';
import { createBraveProvider } from '../providers/brave.js';
import { createGeminiProvider } from '../providers/gemini.js';
import { createGscProvider } from '../providers/gsc.js';
import { ProviderError } from '../providers/http.js';
import type { CheckContext, FetchLike } from '../providers/types.js';
import { fixtureJson, profile } from './helpers/fixtures.js';

const json = (body: unknown, init: ResponseInit = {}): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  });

const context = (keyword = 'ncuk international foundation year'): CheckContext => ({
  question: { id: 'q1', question: 'What is the NCUK International Foundation Year?', keyword },
  profile,
  signal: new AbortController().signal,
  now: new Date('2026-02-10T12:00:00Z'),
});

const failure = async (promise: Promise<unknown>): Promise<ProviderError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProviderError) return error;
    throw error;
  }
  throw new Error('expected a ProviderError');
};

describe('provider configuration', () => {
  it('reports providers without credentials as not configured', () => {
    const deps = { fetch: vi.fn<FetchLike>() };
    expect(createGeminiProvider({ apiKey: undefined, model: 'm' }, deps).isConfigured()).toBe(false);
    expect(createBraveProvider({ apiKey: undefined }, deps).isConfigured()).toBe(false);
    expect(createBingProvider({ apiKey: undefined, siteUrl: 'https://x/' }, deps).isConfigured()).toBe(false);
    expect(
      createGscProvider(
        { siteUrl: 'sc-domain:x', clientEmail: undefined, privateKey: undefined },
        deps,
      ).isConfigured(),
    ).toBe(false);
    expect(createGeminiProvider({ apiKey: 'k', model: 'm' }, deps).isConfigured()).toBe(true);
    expect(deps.fetch).not.toHaveBeenCalled();
  });
});

describe('Gemini adapter', () => {
  it('sends the key as a header (never in the URL) and parses the grounded answer', async () => {
    const fetchMock = vi.fn<FetchLike>().mockResolvedValue(json(fixtureJson('gemini-grounded.json')));
    const provider = createGeminiProvider(
      { apiKey: 'gem-secret-key-123', model: 'gemini-2.5-flash' },
      { fetch: fetchMock },
    );
    const out = await provider.check(context());
    expect(out).toMatchObject({ mentioned: true, position: 3 });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).not.toContain('gem-secret-key-123');
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('gem-secret-key-123');
    expect(JSON.parse(init?.body as string)).toMatchObject({ tools: [{ google_search: {} }] });
  });

  it('maps a rejected key (HTTP 400 API_KEY_INVALID) to a non-retryable, secret-free auth error', async () => {
    const body = {
      error: {
        status: 'INVALID_ARGUMENT',
        message: 'API key not valid gem-secret-key-123',
        details: [{ reason: 'API_KEY_INVALID' }],
      },
    };
    const provider = createGeminiProvider(
      { apiKey: 'gem-secret-key-123', model: 'm' },
      { fetch: () => Promise.resolve(json(body, { status: 400 })) },
    );
    const error = await failure(provider.check(context()));
    expect(error).toMatchObject({
      kind: 'auth',
      retryable: false,
      message: 'Gemini API key rejected - check GEMINI_API_KEY',
    });
    expect(error.message).not.toContain('gem-secret-key-123');
  });

  it('maps 429 to a retryable rate-limit error with Retry-After', async () => {
    const provider = createGeminiProvider(
      { apiKey: 'k12345678', model: 'm' },
      { fetch: () => Promise.resolve(new Response('{}', { status: 429, headers: { 'retry-after': '2' } })) },
    );
    const error = await failure(provider.check(context()));
    expect(error).toMatchObject({ kind: 'rate_limited', retryable: true, retryAfterMs: 2000 });
  });

  it('maps 5xx and network failures to retryable transient errors and scrubs the key from messages', async () => {
    const down = createGeminiProvider(
      { apiKey: 'k12345678', model: 'm' },
      { fetch: () => Promise.resolve(new Response('', { status: 503 })) },
    );
    expect(await failure(down.check(context()))).toMatchObject({ kind: 'transient', retryable: true });

    const broken = createGeminiProvider(
      { apiKey: 'sup3rsecretkey', model: 'm' },
      { fetch: () => Promise.reject(new TypeError('fetch failed for https://x.test/?key=sup3rsecretkey')) },
    );
    const error = await failure(broken.check(context()));
    expect(error.kind).toBe('transient');
    expect(error.message).not.toContain('sup3rsecretkey');
  });

  it('maps an aborted request to a timeout error and other 4xx to non-retryable bad_request', async () => {
    const controller = new AbortController();
    const slow = createGeminiProvider(
      { apiKey: 'k12345678', model: 'm' },
      {
        fetch: (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('aborted', 'AbortError'));
            });
          }),
      },
    );
    const pending = failure(slow.check({ ...context(), signal: controller.signal }));
    controller.abort();
    expect(await pending).toMatchObject({ kind: 'transient', message: 'Gemini request timed out' });

    const bad = createGeminiProvider(
      { apiKey: 'k12345678', model: 'm' },
      { fetch: () => Promise.resolve(new Response('{}', { status: 404 })) },
    );
    expect(await failure(bad.check(context()))).toMatchObject({ kind: 'bad_request', retryable: false });
  });
});

describe('Brave adapter', () => {
  it('queries with the keyword, sends the token as a header and finds the rank', async () => {
    const fetchMock = vi.fn<FetchLike>().mockResolvedValue(json(fixtureJson('brave-results.json')));
    const provider = createBraveProvider({ apiKey: 'brave-token-abc' }, { fetch: fetchMock });
    const out = await provider.check(context('ncuk ify'));
    expect(out).toMatchObject({ mentioned: true, position: 4 });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toContain('q=ncuk+ify');
    expect(String(url)).not.toContain('brave-token-abc');
    expect((init?.headers as Record<string, string>)['x-subscription-token']).toBe('brave-token-abc');
  });

  it('maps 401/403 to an auth error naming the env variable', async () => {
    const provider = createBraveProvider(
      { apiKey: 'brave-token-abc' },
      { fetch: () => Promise.resolve(new Response('', { status: 401 })) },
    );
    expect(await failure(provider.check(context()))).toMatchObject({
      kind: 'auth',
      message: 'Search API key rejected - check SEARCH_API_KEY',
    });
  });
});

describe('Search Console adapter', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const config = {
    siteUrl: 'sc-domain:londonlanguageclub.co.uk',
    clientEmail: 'tracker@project.iam.gserviceaccount.com',
    privateKey: pem.replace(/\n/g, '\\n'), // as stored in a .env file
  };

  it('exchanges a signed service-account JWT once, then queries with a keyword filter', async () => {
    const fetchMock = vi.fn<FetchLike>((url) =>
      Promise.resolve(
        url.includes('oauth2.googleapis.com')
          ? json({ access_token: 'ya29.token', expires_in: 3600 })
          : json(fixtureJson('gsc-rows.json')),
      ),
    );
    const provider = createGscProvider(config, { fetch: fetchMock });
    const first = await provider.check(context());
    const second = await provider.check(context('another keyword'));
    expect(first).toMatchObject({ mentioned: true, position: 5 });
    expect(second.mentioned).toBe(true);

    const urls = fetchMock.mock.calls.map(([url]) => url);
    expect(urls.filter((u) => u.includes('oauth2.googleapis.com'))).toHaveLength(1);
    const queryCall = fetchMock.mock.calls.find(([url]) => url.includes('searchAnalytics'));
    expect(queryCall?.[0]).toContain(encodeURIComponent('sc-domain:londonlanguageclub.co.uk'));
    const body = JSON.parse(queryCall?.[1]?.body as string) as {
      dimensionFilterGroups: { filters: { expression: string }[] }[];
    };
    expect(body.dimensionFilterGroups[0]?.filters[0]?.expression).toBe('ncuk international foundation year');
  });

  it('maps invalid_grant to an auth error without leaking credentials', async () => {
    const provider = createGscProvider(config, {
      fetch: () =>
        Promise.resolve(
          json({ error: 'invalid_grant', error_description: config.clientEmail }, { status: 400 }),
        ),
    });
    const error = await failure(provider.check(context()));
    expect(error.kind).toBe('auth');
    expect(error.message).not.toContain('BEGIN');
  });

  it('reports an unusable private key as an auth error before any request', async () => {
    const fetchMock = vi.fn<FetchLike>();
    const provider = createGscProvider({ ...config, privateKey: 'not a key' }, { fetch: fetchMock });
    expect(await failure(provider.check(context()))).toMatchObject({ kind: 'auth' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Bing Webmaster adapter', () => {
  it('fetches the query stats once and answers several keywords from the cache', async () => {
    const fetchMock = vi.fn<FetchLike>().mockResolvedValue(json(fixtureJson('bing-stats.json')));
    const provider = createBingProvider(
      { apiKey: 'bing-key-1234', siteUrl: 'https://www.londonlanguageclub.co.uk/' },
      { fetch: fetchMock },
    );
    const ctx = { ...context(), now: new Date('2026-02-10T12:00:00Z') };
    const a = await provider.check(ctx);
    const b = await provider.check({ ...ctx, question: { ...ctx.question, keyword: 'ielts requirements' } });
    expect(a).toMatchObject({ mentioned: true, position: 9 });
    expect(b.metrics).toMatchObject({ impressions: 999 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps ErrorCode 14 (invalid API key) to a non-retryable auth error', async () => {
    const provider = createBingProvider(
      { apiKey: 'bing-key-1234', siteUrl: 'https://x/' },
      { fetch: () => Promise.resolve(json({ ErrorCode: 14, Message: 'InvalidApiKey' })) },
    );
    expect(await failure(provider.check(context()))).toMatchObject({
      kind: 'auth',
      retryable: false,
      message: 'Bing Webmaster API key rejected - check BING_WEBMASTER_API_KEY',
    });
  });
});
