import { z } from 'zod';

import { email, password, personName } from '@/modules/users/user.schema.js';

const resetToken = z
  .string()
  .trim()
  .regex(/^[a-f0-9]{64}$/i, 'This reset link is not valid. Request a new one.');

export const authSchemas = {
  login: { body: z.object({ email, password: z.string().min(1, 'Enter your password').max(128) }) },
  refresh: { body: z.object({ refreshToken: z.string().optional() }) },
  logout: { query: z.object({ all: z.enum(['true', 'false']).optional() }) },
  forgotPassword: { body: z.object({ email }) },
  checkResetToken: { body: z.object({ token: resetToken }) },
  resetPassword: { body: z.object({ token: resetToken, password }) },
  updateMe: { body: z.object({ name: personName }) },
  changePassword: {
    body: z.object({
      currentPassword: z.string().min(1, 'Enter your current password').max(128),
      newPassword: password,
    }),
  },
};
