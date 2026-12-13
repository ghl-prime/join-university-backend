import { UnexpectedResponseError } from '../parsing/errors.js';
import { safeMessage } from '../redact.js';
import type { FetchLike } from './types.js';

export type ProviderErrorKind =
  /** Credentials rejected: never retried. */
  | 'auth'
  /** 429 / provider quota: retried with backoff, then the provider is deferred for the run. */
  | 'rate_limited'
  /** Network error, timeout or 5xx: retried with backoff. */
  | 'transient'
  /** Other 4xx or an unreadable response: not retried; only this check fails. */
  | 'bad_request';

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status: number | undefined;
  readonly retryAfterMs: number | undefined;

  constructor(
    kind: ProviderErrorKind,
    message: string,
    options: { status?: number; retryAfterMs?: number } = {},
  ) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
  }

  get retryable(): boolean {
    return this.kind === 'transient' || this.kind === 'rate_limited';
  }
}

export interface RequestOptions {
  fetch: FetchLike;
  url: string;
  init?: RequestInit;
  signal: AbortSignal;
  label: string;
  /** Env variable holding the credential, for the "check X" hint. */
  credentialEnv: string;
  /** Overrides the default "credentials rejected" message for auth failures. */
  authText?: string;
  /** Secret values to scrub from any message. */
  secrets: readonly (string | undefined)[];
  /** Adapter hook to classify a non-2xx body (e.g. Gemini reports a bad key as HTTP 400). */
  classify?: (status: number, body: string) => ProviderErrorKind | null;
}

const parseRetryAfter = (value: string | null): number | undefined => {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.min(Math.max(0, seconds) * 1000, 120_000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.min(Math.max(0, date - Date.now()), 120_000);
};

export const authMessage = (label: string, credentialEnv: string): string =>
  `${label} credentials rejected - check ${credentialEnv}`;

/** fetch + JSON with AbortSignal, mapping every failure to a sanitised ProviderError. */
export const requestJson = async (options: RequestOptions): Promise<unknown> => {
  const { label, credentialEnv, secrets } = options;
  let response: Response;
  try {
    response = await options.fetch(options.url, { ...options.init, signal: options.signal });
  } catch (error) {
    if (options.signal.aborted) throw new ProviderError('transient', `${label} request timed out`);
    const detail = error instanceof Error ? safeMessage(error.message, secrets, 120) : 'network error';
    throw new ProviderError('transient', `${label} could not be reached (${detail})`);
  }

  let text = '';
  try {
    text = await response.text();
  } catch {
    if (options.signal.aborted) throw new ProviderError('transient', `${label} request timed out`);
    throw new ProviderError('transient', `${label} response could not be read`, { status: response.status });
  }

  if (!response.ok) {
    const status = response.status;
    const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'));
    const classified = options.classify?.(status, text) ?? null;
    if (classified === 'auth' || status === 401 || (status === 403 && classified === null)) {
      throw new ProviderError('auth', options.authText ?? authMessage(label, credentialEnv), { status });
    }
    if (classified === 'rate_limited' || status === 429) {
      throw new ProviderError('rate_limited', `${label} rate limit or quota reached`, {
        status,
        retryAfterMs,
      });
    }
    if (classified === 'transient' || status >= 500 || status === 408) {
      throw new ProviderError('transient', `${label} is temporarily unavailable (HTTP ${status})`, {
        status,
        retryAfterMs,
      });
    }
    throw new ProviderError('bad_request', `${label} rejected the request (HTTP ${status})`, { status });
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ProviderError('bad_request', `${label} returned a response that is not JSON`, {
      status: response.status,
    });
  }
};

/** Maps parser failures to ProviderError, leaving ProviderError untouched. */
export const toProviderError = (error: unknown, label: string): ProviderError => {
  if (error instanceof ProviderError) return error;
  if (error instanceof UnexpectedResponseError) return new ProviderError('bad_request', error.message);
  return new ProviderError('bad_request', `${label} check failed unexpectedly`);
};
