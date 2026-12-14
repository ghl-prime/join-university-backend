import { createHash, randomBytes } from 'node:crypto';

import { AppError } from '@/core/http/app-error.js';
import { hashPassword } from '@/core/utils/password.js';
import { containsRegex, exactRegex, pageMeta } from '@/core/utils/text.js';

import { getDelivery } from '@/modules/delivery/delivery.service.js';
import { sendMail } from '@/services/mail/mailer.js';
import { renderEmail } from '@/services/mail/templates.js';

import { User } from './user.model.js';
import { type CreateUserInput, type InviteUserInput, ROLE_RANK, type Role, type UpdateUserInput } from './user.schema.js';

/**
 * Account management rules:
 *  - an actor can only create/modify/delete accounts with a LOWER rank than their own (super_admin manages anyone);
 *  - nobody can demote, deactivate or delete themselves;
 *  - there is always at least one active super_admin.
 */
interface Actor {
  userId: string;
  role: Role;
}

const canManage = (actor: Actor, targetRole: Role) =>
  actor.role === 'super_admin' || ROLE_RANK[actor.role] > ROLE_RANK[targetRole];

const assertCanManage = (actor: Actor, targetRole: Role) => {
  if (!canManage(actor, targetRole)) throw AppError.forbidden(`You cannot manage ${targetRole} accounts`);
};

const activeSuperAdmins = () => User.countDocuments({ role: 'super_admin', isActive: true });

const list = async (query: { page: number; limit: number; search?: string; role?: Role }) => {
  const filter = {
    ...(query.role ? { role: query.role } : {}),
    ...(query.search
      ? { $or: [{ name: containsRegex(query.search) }, { email: containsRegex(query.search) }] }
      : {}),
  };
  const [rows, total] = await Promise.all([
    User.find(filter)
      .sort({ role: 1, createdAt: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    User.countDocuments(filter),
  ]);
  return { data: rows.map((row) => row.toJSON()), meta: pageMeta(query.page, query.limit, total) };
};

const get = async (id: string) => {
  const user = await User.findById(id);
  if (!user) throw AppError.notFound('User');
  return user.toJSON();
};

const create = async (actor: Actor, input: CreateUserInput) => {
  assertCanManage(actor, input.role);
  if (await User.exists({ email: exactRegex(input.email) })) {
    throw AppError.conflict('An account with this email already exists');
  }
  const user = await User.create({ ...input, password: await hashPassword(input.password) });
  return user.toJSON();
};

const INVITE_TTL_DAYS = 7;

/** Gives the user a fresh single-use link (the password-reset flow doubles as "accept invitation") and emails it. */
const sendInvite = async (user: InstanceType<typeof User>, inviter: string) => {
  const token = randomBytes(32).toString('hex');
  user.passwordResetTokenHash = createHash('sha256').update(token).digest('hex');
  user.passwordResetExpires = new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000);
  user.invitedAt = new Date();
  await user.save();
  const base = (await getDelivery()).adminUrl ?? 'http://localhost:3000';
  const inviteUrl = `${base}/reset-password?token=${token}&invite=1`;
  const { html, text } = renderEmail({
    heading: 'You have been invited to Join University',
    paragraphs: [
      `Hi ${user.name || 'there'},`,
      `${inviter} invited you to the Join University admin dashboard as ${user.role.replace('_', ' ')}.`,
    ],
    button: { label: 'Accept invitation and choose a password', url: inviteUrl },
    notes: [`This link works once and expires in ${INVITE_TTL_DAYS} days.`],
  });
  const emailSent = await sendMail({ to: user.email, subject: 'Your Join University dashboard invitation', text, html });
  return { user: user.toJSON(), inviteUrl, emailSent };
};

const invite = async (actor: Actor, input: InviteUserInput) => {
  assertCanManage(actor, input.role);
  if (await User.exists({ email: exactRegex(input.email) })) {
    throw AppError.conflict('An account with this email already exists');
  }
  // Unusable random password until the invitation is accepted.
  const user = await User.create({
    name: input.name,
    email: input.email,
    role: input.role,
    password: await hashPassword(randomBytes(24).toString('hex')),
  });
  const inviter = (await User.findById(actor.userId).select('name email').lean()) ?? undefined;
  return sendInvite(user, inviter?.name || inviter?.email || 'An administrator');
};

const resendInvite = async (actor: Actor, id: string) => {
  const user = await User.findById(id).select('+passwordResetTokenHash +passwordResetExpires');
  if (!user) throw AppError.notFound('User');
  assertCanManage(actor, user.role);
  if (!user.invitedAt) throw AppError.badRequest('This person has already accepted their invitation');
  const inviter = (await User.findById(actor.userId).select('name email').lean()) ?? undefined;
  return sendInvite(user, inviter?.name || inviter?.email || 'An administrator');
};

const update = async (actor: Actor, id: string, input: UpdateUserInput) => {
  const user = await User.findById(id);
  if (!user) throw AppError.notFound('User');
  const self = String(user._id) === actor.userId;

  if (!self) assertCanManage(actor, user.role);
  if (input.role && input.role !== user.role) {
    if (self) throw AppError.badRequest('You cannot change your own role');
    assertCanManage(actor, input.role);
  }
  if (input.isActive === false && self) throw AppError.badRequest('You cannot deactivate your own account');

  const losingSuperAdmin =
    user.role === 'super_admin' && ((input.role && input.role !== 'super_admin') || input.isActive === false);
  if (losingSuperAdmin && (await activeSuperAdmins()) <= 1) {
    throw AppError.badRequest('There must be at least one active super admin');
  }

  if (input.name !== undefined) user.name = input.name;
  if (input.role !== undefined) user.role = input.role;
  if (input.isActive !== undefined) user.isActive = input.isActive;
  await user.save();
  return user.toJSON();
};

/** Sets a new password and signs the user out everywhere. */
const resetPassword = async (actor: Actor, id: string, password: string) => {
  const user = await User.findById(id).select('+tokenVersion');
  if (!user) throw AppError.notFound('User');
  if (String(user._id) !== actor.userId) assertCanManage(actor, user.role);
  user.password = await hashPassword(password);
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();
  return user.toJSON();
};

const remove = async (actor: Actor, id: string) => {
  if (id === actor.userId) throw AppError.badRequest('You cannot delete your own account');
  const user = await User.findById(id);
  if (!user) throw AppError.notFound('User');
  assertCanManage(actor, user.role);
  if (user.role === 'super_admin' && (await activeSuperAdmins()) <= 1) {
    throw AppError.badRequest('There must be at least one active super admin');
  }
  await user.deleteOne();
};

export const userService = { list, get, create, invite, resendInvite, update, resetPassword, remove };
