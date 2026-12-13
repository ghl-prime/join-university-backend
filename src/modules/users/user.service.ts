import { AppError } from '@/core/http/app-error.js';
import { hashPassword } from '@/core/utils/password.js';
import { containsRegex, exactRegex, pageMeta } from '@/core/utils/text.js';

import { User } from './user.model.js';
import { type CreateUserInput, ROLE_RANK, type Role, type UpdateUserInput } from './user.schema.js';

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

export const userService = { list, get, create, update, resetPassword, remove };
