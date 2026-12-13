import type { CookieOptions, Request, Response } from 'express';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { z } from 'zod';

import { env, isProduction } from '@/config/env.js';
import { AppError } from '@/core/http/app-error.js';
import { type Role, roleSchema } from '@/modules/users/user.schema.js';

/**
 * Access token (short-lived, sent as an httpOnly cookie AND returned in the login body so a dashboard on another
 * domain can use `Authorization: Bearer`) and refresh token (long-lived, httpOnly cookie scoped to /api/v1/auth).
 * Both carry the user's tokenVersion; bumping it revokes every token issued before.
 */
export const ACCESS_COOKIE = 'llc_access';
export const REFRESH_COOKIE = 'llc_refresh';
const REFRESH_COOKIE_PATH = '/api/v1/auth';
const ISSUER = 'ju-backend';

const accessClaims = z.object({
  sub: z.string(),
  email: z.string(),
  role: roleSchema,
  tv: z.number(),
  typ: z.literal('access'),
});
const refreshClaims = z.object({ sub: z.string(), tv: z.number(), typ: z.literal('refresh') });
export type AccessClaims = z.infer<typeof accessClaims>;
export type RefreshClaims = z.infer<typeof refreshClaims>;

interface TokenSubject {
  id: string;
  email: string;
  role: Role;
  tokenVersion: number;
}

const sign = (payload: object, secret: string, expiresIn: string) =>
  jwt.sign(payload, secret, {
    expiresIn: expiresIn as SignOptions['expiresIn'],
    issuer: ISSUER,
    algorithm: 'HS256',
  });

const verify = <T>(token: string, secret: string, schema: z.ZodType<T>): T => {
  try {
    return schema.parse(jwt.verify(token, secret, { issuer: ISSUER, algorithms: ['HS256'] }));
  } catch {
    throw AppError.unauthorized('Your session has expired. Please sign in again.');
  }
};

export const issueTokens = (user: TokenSubject) => ({
  accessToken: sign(
    { sub: user.id, email: user.email, role: user.role, tv: user.tokenVersion, typ: 'access' },
    env.JWT_ACCESS_SECRET,
    env.JWT_ACCESS_EXPIRES_IN,
  ),
  refreshToken: sign(
    { sub: user.id, tv: user.tokenVersion, typ: 'refresh' },
    env.JWT_REFRESH_SECRET,
    env.JWT_REFRESH_EXPIRES_IN,
  ),
});

export const verifyAccessToken = (token: string): AccessClaims =>
  verify(token, env.JWT_ACCESS_SECRET, accessClaims);
export const verifyRefreshToken = (token: string): RefreshClaims =>
  verify(token, env.JWT_REFRESH_SECRET, refreshClaims);

/** Milliseconds until a JWT's `exp`, used for the cookie lifetime. */
const msUntilExpiry = (token: string): number | undefined => {
  const decoded = jwt.decode(token);
  if (decoded && typeof decoded === 'object' && typeof decoded.exp === 'number') {
    return Math.max(0, decoded.exp * 1000 - Date.now());
  }
  return undefined;
};

const baseCookie = (): CookieOptions => ({
  httpOnly: true,
  secure: env.COOKIE_SECURE ?? (isProduction || env.COOKIE_SAMESITE === 'none'),
  sameSite: env.COOKIE_SAMESITE,
  ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
});

export const setAuthCookies = (
  res: Response,
  tokens: { accessToken: string; refreshToken: string },
): void => {
  res.cookie(ACCESS_COOKIE, tokens.accessToken, {
    ...baseCookie(),
    path: '/',
    maxAge: msUntilExpiry(tokens.accessToken),
  });
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...baseCookie(),
    path: REFRESH_COOKIE_PATH,
    maxAge: msUntilExpiry(tokens.refreshToken),
  });
};

export const clearAuthCookies = (res: Response): void => {
  res.clearCookie(ACCESS_COOKIE, { ...baseCookie(), path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...baseCookie(), path: REFRESH_COOKIE_PATH });
};

const cookie = (req: Request, name: string): string | undefined => {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[name];
  return typeof value === 'string' && value ? value : undefined;
};

/** Bearer header first (cross-domain dashboard), then the httpOnly cookie. */
export const readAccessToken = (req: Request): string | undefined => {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim() || undefined;
  return cookie(req, ACCESS_COOKIE);
};

export const readRefreshToken = (req: Request, bodyToken?: string): string | undefined =>
  cookie(req, REFRESH_COOKIE) ?? bodyToken;
