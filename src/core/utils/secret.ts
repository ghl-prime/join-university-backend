import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

import { env } from '@/config/env.js';

/**
 * Reversible encryption for credentials kept in the database (SMTP password, SendGrid key), so they are not stored
 * as plain text. AES-256-GCM; the key is derived from JWT_REFRESH_SECRET, so changing that secret means the saved
 * credentials must be entered again.
 */
const key = () => createHash('sha256').update(`delivery:${env.JWT_REFRESH_SECRET}`).digest();

export const encryptSecret = (plain: string): string => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
};

export const decryptSecret = (stored: string | undefined | null): string => {
  if (!stored) return '';
  try {
    const parts = stored.split('.').map((p) => Buffer.from(p, 'base64'));
    const [iv, tag, data] = parts as [Buffer, Buffer, Buffer];
    const decipher = createDecipheriv('aes-256-gcm', key(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
};
