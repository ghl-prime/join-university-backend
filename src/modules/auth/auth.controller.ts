import { endpoint } from '@/core/http/endpoint.js';
import { AppError } from '@/core/http/app-error.js';
import { currentUserId } from '@/core/middleware/auth.js';

import { authSchemas } from './auth.schema.js';
import { authService } from './auth.service.js';
import { clearAuthCookies, readRefreshToken, setAuthCookies, verifyRefreshToken } from './auth.tokens.js';

export const authController = {
  login: endpoint(authSchemas.login, async ({ body, res }) => {
    const { user, tokens } = await authService.login(body.email, body.password);
    setAuthCookies(res, tokens);
    return {
      message: 'Signed in',
      data: { user, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken },
    };
  }),

  refresh: endpoint(authSchemas.refresh, async ({ body, req, res }) => {
    const token = readRefreshToken(req, body.refreshToken);
    if (!token) throw AppError.unauthorized('No refresh token');
    const { tokens } = await authService.refresh(token);
    setAuthCookies(res, tokens);
    return {
      message: 'Session refreshed',
      data: { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken },
    };
  }),

  /** Clears the cookies; `?all=true` also revokes every other session of the user. */
  logout: endpoint(authSchemas.logout, async ({ query, req, res }) => {
    if (query.all === 'true') {
      const token = readRefreshToken(req);
      if (token) {
        const claims = verifyRefreshToken(token);
        await authService.revokeSessions(claims.sub);
      }
    }
    clearAuthCookies(res);
    return { message: 'Signed out', data: null };
  }),

  forgotPassword: endpoint(authSchemas.forgotPassword, async ({ body }) => {
    await authService.forgotPassword(body.email);
    return { message: 'If an account uses this email, a reset link is on its way.', data: null };
  }),

  checkResetToken: endpoint(authSchemas.checkResetToken, async ({ body }) => ({
    message: 'The link is valid',
    data: await authService.checkResetToken(body.token),
  })),

  resetPassword: endpoint(authSchemas.resetPassword, async ({ body }) => ({
    message: 'Your password has been changed. You can now sign in.',
    data: await authService.resetPassword(body.token, body.password),
  })),

  me: endpoint({}, async ({ req }) => ({ data: await authService.getMe(currentUserId(req)) })),

  updateMe: endpoint(authSchemas.updateMe, async ({ body, req }) => ({
    message: 'Profile saved',
    data: await authService.updateMe(currentUserId(req), body.name),
  })),

  changePassword: endpoint(authSchemas.changePassword, async ({ body, req, res }) => {
    const { tokens } = await authService.changePassword(
      currentUserId(req),
      body.currentPassword,
      body.newPassword,
    );
    setAuthCookies(res, tokens);
    return { message: 'Password changed', data: { accessToken: tokens.accessToken } };
  }),
};
