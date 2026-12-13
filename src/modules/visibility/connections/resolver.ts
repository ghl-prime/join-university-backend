import { CONNECTIONS, type ConnectionId, credentialKey } from './catalog.js';
import type { StoredCredential } from './store.js';

export type CredentialSource = 'database' | 'env' | 'none';

export interface ResolvedField {
  value: string | undefined;
  source: CredentialSource;
  hint: string;
  updatedAt: Date | null;
  updatedBy: string | null;
}

export interface CredentialResolverDeps {
  loadRows: () => Promise<StoredCredential[]>;
  /** Decrypts one row; may throw (that row is then skipped and the env value is used). */
  decrypt: (row: StoredCredential) => string;
  /** Reads one env variable by name. */
  readEnv: (name: string) => string | undefined;
  ttlMs?: number;
  now?: () => number;
  onError?: (message: string) => void;
}

export interface CredentialResolver {
  /** Synchronous read of the cached value: database first, then the env variable. */
  get(provider: ConnectionId, field: string): ResolvedField;
  value(provider: ConnectionId, field: string): string | undefined;
  /** Every secret value currently in use (for scrubbing logged / stored error text). */
  secretValues(): string[];
  refresh(): Promise<void>;
  /** Reloads only when the cache is older than the TTL. */
  ensureFresh(): Promise<void>;
}

const hintOf = (value: string): string => (value.length >= 12 ? value.slice(-4) : '');

/**
 * Resolves provider credentials: values saved in the database win over the env variables. The database is read at
 * most every `ttlMs` (default 30 s, in the background when a synchronous read finds the cache stale) and is reloaded
 * immediately on `refresh()` (called after a save or remove).
 */
export const createCredentialResolver = (deps: CredentialResolverDeps): CredentialResolver => {
  const ttlMs = deps.ttlMs ?? 30_000;
  const now = deps.now ?? Date.now;
  let rows = new Map<string, { value: string; row: StoredCredential }>();
  let loadedAt = 0;
  let inflight: Promise<void> | null = null;

  const refresh = (): Promise<void> => {
    inflight ??= (async () => {
      try {
        const next = new Map<string, { value: string; row: StoredCredential }>();
        for (const row of await deps.loadRows()) {
          try {
            next.set(credentialKey(row.provider, row.field), { value: deps.decrypt(row), row });
          } catch {
            deps.onError?.(`Could not decrypt saved credential ${row.provider}.${row.field}; using the env value`);
          }
        }
        rows = next;
        loadedAt = now();
      } catch {
        deps.onError?.('Could not load saved credentials; keeping the previous values');
        loadedAt = now() - ttlMs + 5_000; // retry soon, not on every read
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };

  const stale = () => now() - loadedAt >= ttlMs;

  const get = (provider: ConnectionId, field: string): ResolvedField => {
    if (stale() && !inflight) void refresh();
    const saved = rows.get(credentialKey(provider, field));
    if (saved && saved.value) {
      return {
        value: saved.value,
        source: 'database',
        hint: saved.row.hint,
        updatedAt: saved.row.updatedAt,
        updatedBy: saved.row.updatedBy,
      };
    }
    const def = CONNECTIONS.find((c) => c.id === provider)?.fields.find((f) => f.name === field);
    const fromEnv = def ? deps.readEnv(def.envVar)?.trim() : undefined;
    if (fromEnv) {
      return {
        value: fromEnv,
        source: 'env',
        hint: def?.secret ? hintOf(fromEnv) : '',
        updatedAt: null,
        updatedBy: null,
      };
    }
    return { value: undefined, source: 'none', hint: '', updatedAt: null, updatedBy: null };
  };

  return {
    get,
    value: (provider, field) => get(provider, field).value,
    secretValues: () => {
      const out: string[] = [];
      for (const connection of CONNECTIONS) {
        for (const field of connection.fields) {
          if (!field.secret && field.name !== 'clientEmail') continue;
          const value = get(connection.id, field.name).value;
          if (value) out.push(value);
        }
      }
      // GSC client email is not secret but is scrubbed from stored errors like before.
      const email = get('gsc', 'clientEmail').value;
      if (email && !out.includes(email)) out.push(email);
      return out;
    },
    refresh,
    ensureFresh: () => (stale() ? refresh() : (inflight ?? Promise.resolve())),
  };
};
