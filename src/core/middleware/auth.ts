import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { AppError } from '@/core/http/app-error.js';
import { readAccessToken, verifyAccessToken } from '@/modules/auth/auth.tokens.js';
import { User } from '@/modules/users/user.model.js';
import { ROLE_RANK, type Role } from '@/modules/users/user.schema.js';

/**
 * Verifies the access token, then re-reads the user so a deactivated account, a role change or a revoked session
 * (tokenVersion bump) takes effect immediately rather than when the token expires.
 */
export const requireAuth: RequestHandler = async (req: Request, _res: Response, next: NextFunction) => {
  const token = readAccessToken(req);
  if (!token) throw AppError.unauthorized();
  const claims = verifyAccessToken(token);
  const user = await User.findById(claims.sub).select('+tokenVersion').lean();
  if (!user || !user.isActive || user.tokenVersion !== claims.tv) {
    throw AppError.unauthorized('Your session is no longer valid. Please sign in again.');
  }
  req.auth = { userId: String(user._id), email: user.email, role: user.role };
  next();
};

/** Allows the given role or anything more privileged (`requireRole('admin')` lets super_admin through). */
export const requireRole =
  (minimum: Role): RequestHandler =>
  (req: Request, _res: Response, next: NextFunction) => {
    const role = req.auth?.role;
    if (!role) throw AppError.unauthorized();
    if (ROLE_RANK[role] < ROLE_RANK[minimum]) throw AppError.forbidden();
    next();
  };

/** The signed-in user's id; only call behind `requireAuth`. */
export const currentUserId = (req: Request): string => {
  if (!req.auth) throw AppError.unauthorized();
  return req.auth.userId;
};
