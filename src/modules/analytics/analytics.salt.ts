import { createHash, randomBytes } from 'node:crypto';

/**
 * Daily rotating salt for the anonymous visitor id. `visitorId = sha256(salt + ip + user agent)`: the same browser
 * gets the same id within one UTC day (so unique visitors can be counted) and an unrelated id the next day. Salts
 * older than yesterday are deleted, so old ids can never be recomputed from an IP address.
 */
export const dayKey = (date: Date): string => date.toISOString().slice(0, 10);

export const hashVisitor = (salt: string, ip: string, userAgent: string): string =>
  createHash('sha256').update(`${salt}\u0000${ip}\u0000${userAgent}`).digest('hex').slice(0, 32);

export const newSalt = (): string => randomBytes(32).toString('hex');

export interface SaltStore {
  get(day: string): Promise<string | null>;
  /** Inserts the salt unless one exists for the day; returns the stored (winning) salt. */
  create(day: string, salt: string): Promise<string>;
  /** Deletes salts for days before `day`. */
  pruneBefore(day: string): Promise<void>;
}

export const createSaltProvider = (store: SaltStore, now: () => Date = () => new Date()) => {
  const cache = new Map<string, string>();
  return async (): Promise<string> => {
    const today = dayKey(now());
    const cached = cache.get(today);
    if (cached) return cached;
    const salt = (await store.get(today)) ?? (await store.create(today, newSalt()));
    cache.clear();
    cache.set(today, salt);
    const yesterday = dayKey(new Date(now().getTime() - 86_400_000));
    await store.pruneBefore(yesterday).catch(() => undefined);
    return salt;
  };
};
