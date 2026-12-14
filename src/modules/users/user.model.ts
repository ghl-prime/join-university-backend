import { type HydratedDocument, type InferSchemaType, Schema, model } from 'mongoose';

import { ROLES } from './user.schema.js';

/**
 * Admin-dashboard accounts. Compatible with the source `users` collection (name, email, role, password,
 * passwordResetTokenHash, passwordResetExpires); adds isActive, lastLoginAt and tokenVersion (bumped to revoke every
 * refresh token of a user, e.g. on password change or "log out everywhere").
 */
const userSchema = new Schema(
  {
    name: { type: String, trim: true, default: '' },
    email: { type: String, required: true, unique: true, trim: true, lowercase: true },
    role: { type: String, enum: ROLES, required: true, default: 'editor' },
    password: { type: String, required: true, select: false },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date },
    tokenVersion: { type: Number, default: 0, select: false },
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },
    /** Set while an invitation is waiting to be accepted (the invited person has not chosen a password yet). */
    invitedAt: { type: Date },
  },
  {
    timestamps: true,
    versionKey: false,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        ret.invitePending = Boolean(ret.invitedAt);
        delete ret.invitedAt;
        delete ret.password;
        delete ret.tokenVersion;
        delete ret.passwordResetTokenHash;
        delete ret.passwordResetExpires;
        return ret;
      },
    },
  },
);

export type UserRecord = InferSchemaType<typeof userSchema>;
export type UserDocument = HydratedDocument<UserRecord>;
export const User = model('User', userSchema);
