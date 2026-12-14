import { createHash, randomBytes } from 'node:crypto';

import { AppError } from '@/core/http/app-error.js';
import { logger } from '@/core/logger.js';
import { DUMMY_HASH, hashPassword, verifyPassword } from '@/core/utils/password.js';
import { exactRegex } from '@/core/utils/text.js';
import { getDelivery } from '@/modules/delivery/delivery.service.js';
import { isMailConfigured, sendMail } from '@/services/mail/mailer.js';
import { renderEmail } from '@/services/mail/templates.js';
import { User } from '@/modules/users/user.model.js';

import { issueTokens, verifyRefreshToken } from './auth.tokens.js';

const RESET_TTL_MINUTES = 30;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const toSession = (user: {
  _id: unknown;
  email: string;
  role: 'super_admin' | 'admin' | 'editor';
  tokenVersion?: number | null;
}) =>
  issueTokens({
    id: String(user._id),
    email: user.email,
    role: user.role,
    tokenVersion: user.tokenVersion ?? 0,
  });

const login = async (emailAddress: string, password: string) => {
  const user = await User.findOne({ email: exactRegex(emailAddress) }).select('+password +tokenVersion');
  const valid = await verifyPassword(password, user?.password ?? DUMMY_HASH);
  if (!user || !valid) throw AppError.unauthorized('Email or password is incorrect');
  if (!user.isActive) throw AppError.forbidden('This account has been deactivated');

  user.lastLoginAt = new Date();
  await user.save();
  return { user: user.toJSON(), tokens: toSession(user) };
};

/** Rotates both tokens. A refresh token issued before a tokenVersion bump is rejected. */
const refresh = async (refreshToken: string) => {
  const claims = verifyRefreshToken(refreshToken);
  const user = await User.findById(claims.sub).select('+tokenVersion').lean();
  if (!user || !user.isActive || (user.tokenVersion ?? 0) !== claims.tv) {
    throw AppError.unauthorized('Your session is no longer valid. Please sign in again.');
  }
  return { tokens: toSession(user) };
};

/** Revokes every session of the user (all devices). */
const revokeSessions = async (userId: string) => {
  await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
};

const resetLinkBase = async () => (await getDelivery()).adminUrl ?? 'http://localhost:3000';

/** Same reply whether or not the account exists. */
const forgotPassword = async (emailAddress: string) => {
  if (!(await isMailConfigured())) {
    throw new AppError(
      503,
      'Password reset emails are not set up. Ask an administrator to reset your password.',
    );
  }
  const user = await User.findOne({ email: exactRegex(emailAddress), isActive: true });
  if (!user) return;

  const token = randomBytes(32).toString('hex');
  user.passwordResetTokenHash = hashToken(token);
  user.passwordResetExpires = new Date(Date.now() + RESET_TTL_MINUTES * 60_000);
  await user.save();

  const url = `${await resetLinkBase()}/reset-password?token=${token}`;
  const { html, text } = renderEmail({
    heading: 'Reset your password',
    paragraphs: [
      `Hi ${user.name || 'there'},`,
      'We received a request to reset the password for your Join University admin account.',
    ],
    button: { label: 'Choose a new password', url },
    notes: [
      `This link works once and expires in ${RESET_TTL_MINUTES} minutes.`,
      'If you did not ask for this, ignore this email; your password stays the same.',
    ],
  });
  const sent = await sendMail({
    to: user.email,
    subject: 'Reset your Join University password',
    text,
    html,
  });
  if (!sent)
    throw new AppError(502, 'We could not send the email right now. Please try again in a few minutes.');
};

const findByResetToken = (token: string) =>
  User.findOne({
    passwordResetTokenHash: hashToken(token),
    passwordResetExpires: { $gt: new Date() },
  }).select('+passwordResetTokenHash +passwordResetExpires +tokenVersion');

const INVALID_LINK = 'This reset link has expired or has already been used. Request a new one.';

const checkResetToken = async (token: string) => {
  const user = await findByResetToken(token);
  if (!user) throw AppError.badRequest(INVALID_LINK);
  return { email: user.email };
};

const resetPassword = async (token: string, password: string) => {
  const user = await findByResetToken(token);
  if (!user) throw AppError.badRequest(INVALID_LINK);
  user.password = await hashPassword(password);
  user.passwordResetTokenHash = undefined;
  user.passwordResetExpires = undefined;
  user.invitedAt = undefined;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();
  logger.info({ userId: String(user._id) }, 'Password reset via email link');
  return { email: user.email };
};

const getMe = async (userId: string) => {
  const user = await User.findById(userId);
  if (!user) throw AppError.notFound('User');
  return user.toJSON();
};

const updateMe = async (userId: string, name: string) => {
  const user = await User.findByIdAndUpdate(userId, { name }, { new: true });
  if (!user) throw AppError.notFound('User');
  return user.toJSON();
};

/** Changing the password revokes other sessions and returns fresh tokens for this one. */
const changePassword = async (userId: string, currentPassword: string, newPassword: string) => {
  const user = await User.findById(userId).select('+password +tokenVersion');
  if (!user) throw AppError.notFound('User');
  if (!(await verifyPassword(currentPassword, user.password))) {
    throw AppError.badRequest('Your current password is not correct');
  }
  if (await verifyPassword(newPassword, user.password)) {
    throw AppError.badRequest('Choose a password different from your current one');
  }
  user.password = await hashPassword(newPassword);
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();
  return { tokens: toSession(user) };
};

export const authService = {
  login,
  refresh,
  revokeSessions,
  forgotPassword,
  checkResetToken,
  resetPassword,
  getMe,
  updateMe,
  changePassword,
};
