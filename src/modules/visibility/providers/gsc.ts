import { createSign } from 'node:crypto';

import { parseGscResponse } from '../parsing/gsc.js';
import { ProviderError, requestJson, toProviderError } from './http.js';
import type { CheckContext, ProviderDeps, VisibilityProvider } from './types.js';

export interface GscConfig {
  siteUrl: string | undefined;
  clientEmail: string | undefined;
  privateKey: string | undefined;
}

const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

const b64url = (value: string | Buffer): string => Buffer.from(value).toString('base64url');

/** Accepts a PEM with real newlines or with literal `\n` (how .env files usually hold it). */
export const normalisePrivateKey = (key: string): string => key.replace(/\\n/g, '\n').trim();

const isoDate = (date: Date): string => date.toISOString().slice(0, 10);

/** Last 28 complete days of final data: Search Console lags about two days. */
export const gscPeriod = (now: Date): { startDate: string; endDate: string } => {
  const end = new Date(now.getTime() - 3 * 86_400_000);
  const start = new Date(end.getTime() - 27 * 86_400_000);
  return { startDate: isoDate(start), endDate: isoDate(end) };
};

/**
 * Google Search Console searchAnalytics via a service account (add its email as a user on the property). Reports
 * impressions/clicks/position for queries containing the tracked keyword: it shows organic Google visibility of
 * the site, not whether any AI assistant mentioned the business. OAuth user credentials are not supported.
 */
export const createGscProvider = (config: GscConfig, deps: ProviderDeps): VisibilityProvider => {
  let token: { value: string; expiresAt: number; key: string } | null = null;

  const secrets = () => [config.privateKey, config.clientEmail];

  const getToken = async (signal: AbortSignal, now: Date): Promise<string> => {
    const tokenKey = `${config.clientEmail}|${config.privateKey}`;
    if (token && token.key === tokenKey && token.expiresAt - 60_000 > now.getTime()) return token.value;
    const iat = Math.floor(now.getTime() / 1000);
    const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(
      JSON.stringify({ iss: config.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 }),
    )}`;
    let assertion: string;
    try {
      const signature = createSign('RSA-SHA256')
        .update(unsigned)
        .sign(normalisePrivateKey(config.privateKey ?? ''));
      assertion = `${unsigned}.${b64url(signature)}`;
    } catch {
      throw new ProviderError('auth', 'Search Console private key is invalid - check GSC_PRIVATE_KEY');
    }
    const json = (await requestJson({
      fetch: deps.fetch,
      url: TOKEN_URL,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }).toString(),
      },
      signal,
      label: 'Search Console',
      credentialEnv: 'GSC_CLIENT_EMAIL / GSC_PRIVATE_KEY',
      authText: 'Search Console credentials rejected - check GSC_CLIENT_EMAIL and GSC_PRIVATE_KEY',
      secrets: secrets(),
      // Google answers bad service-account credentials with HTTP 400 invalid_grant / invalid_client.
      classify: (status, body) =>
        status === 400 && /invalid_grant|invalid_client|unauthorized_client/i.test(body) ? 'auth' : null,
    })) as { access_token?: unknown; expires_in?: unknown };
    if (typeof json.access_token !== 'string') {
      throw new ProviderError('bad_request', 'Search Console token response was not understood');
    }
    const ttl = typeof json.expires_in === 'number' ? json.expires_in : 3600;
    token = { value: json.access_token, expiresAt: now.getTime() + ttl * 1000, key: tokenKey };
    return json.access_token;
  };

  return {
    id: 'gsc',
    label: 'Google Search Console',
    kind: 'search_console',
    minDelayMs: 300,
    defaultLimits: { daily: 1_500 },
    requiredEnv: ['GSC_SITE_URL', 'GSC_CLIENT_EMAIL', 'GSC_PRIVATE_KEY'],
    isConfigured: () => Boolean(config.siteUrl && config.clientEmail && config.privateKey),
    async check({ question, signal, now }: CheckContext) {
      try {
        const accessToken = await getToken(signal, now);
        const period = gscPeriod(now);
        const json = await requestJson({
          fetch: deps.fetch,
          url: `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(config.siteUrl ?? '')}/searchAnalytics/query`,
          init: {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
            body: JSON.stringify({
              ...period,
              dimensions: ['query'],
              dimensionFilterGroups: [
                {
                  filters: [
                    { dimension: 'query', operator: 'contains', expression: question.keyword.toLowerCase() },
                  ],
                },
              ],
              rowLimit: 250,
              dataState: 'final',
            }),
          },
          signal,
          label: 'Search Console',
          credentialEnv: 'GSC_CLIENT_EMAIL',
          authText: 'Search Console access denied - add the service account as a user of GSC_SITE_URL',
          secrets: [...secrets(), accessToken],
        });
        return parseGscResponse(json, period);
      } catch (error) {
        const mapped = toProviderError(error, 'Search Console');
        if (mapped.kind === 'auth') token = null;
        throw mapped;
      }
    },
  };
};
