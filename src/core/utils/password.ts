import { randomBytes } from 'node:crypto';

import bcrypt from 'bcryptjs';

import { env } from '@/config/env.js';

export const hashPassword = (plain: string): Promise<string> => bcrypt.hash(plain, env.BCRYPT_SALT_ROUNDS);
export const verifyPassword = (plain: string, hash: string): Promise<boolean> => bcrypt.compare(plain, hash);

/**
 * A real hash of a random secret. Login compares against it when the email is unknown, so the response time does
 * not reveal which emails have accounts.
 */
export const DUMMY_HASH = bcrypt.hashSync(randomBytes(16).toString('hex'), env.BCRYPT_SALT_ROUNDS);
