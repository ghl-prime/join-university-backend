import { Router } from 'express';

import { requireAuth } from '@/core/middleware/auth.js';
import { authLimiter } from '@/core/middleware/rate-limit.js';

import { authController } from './auth.controller.js';

/** /api/v1/auth */
export const authRoutes = Router()
  .post('/login', authLimiter, authController.login)
  .post('/refresh', authLimiter, authController.refresh)
  .post('/logout', authController.logout)
  .post('/forgot-password', authLimiter, authController.forgotPassword)
  .post('/reset-password/check', authLimiter, authController.checkResetToken)
  .post('/reset-password', authLimiter, authController.resetPassword)
  .get('/me', requireAuth, authController.me)
  .patch('/me', requireAuth, authController.updateMe)
  .patch('/me/password', requireAuth, authController.changePassword);
