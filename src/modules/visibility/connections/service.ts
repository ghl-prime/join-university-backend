import { AppError } from '@/core/http/app-error.js';

import type { BusinessProfile } from '../parsing/domain.js';
import { ProviderError } from '../providers/http.js';
import type { VisibilityProvider } from '../providers/types.js';
import { safeMessage } from '../redact.js';
import type { AutoProviderId } from '../visibility.constants.js';
import {
  CONNECTIONS,
  type ConnectionDef,
  type ConnectionId,
  connectionBodySchema,
  credentialAad,
  getConnection,
} from './catalog.js';
import { lastFour, type SecretBox } from './crypto.js';
import type { CredentialResolver } from './resolver.js';
import type { ConnectionsStore } from './store.js';

export interface ConnectionsDeps {
  store: ConnectionsStore;
  /** Lazy so a missing encryption key only fails when saving, never on start-up or reads. */
  getBox: () => SecretBox;
  resolver: CredentialResolver;
  profile: () => BusinessProfile;
  providers: Partial<Record<AutoProviderId, VisibilityProvider>>;
  /** Counts one call against the provider's quota. */
  recordUsage?: (provider: AutoProviderId, at: Date) => Promise<void>;
  /** Display labels (email) for user ids, for "updated by". */
  userLabels?: (ids: string[]) => Promise<Map<string, string>>;
  /** Audit trail: field names and actor only, never values. */
  audit?: (event: { action: 'save' | 'clear'; provider: ConnectionId; fields: string[]; userId: string }) => void;
  now?: () => Date;
  testTimeoutMs?: number;
}

const TEST_QUESTION = {
  id: 'connection-test',
  question: 'What are the best language schools in London for adults?',
  keyword: 'language school london',
};

export const createConnectionsService = (deps: ConnectionsDeps) => {
  const { store, resolver } = deps;
  const now = deps.now ?? (() => new Date());

  const presentConnection = (def: ConnectionDef, labels: Map<string, string>) => {
    const fields = def.fields.map((field) => {
      const resolved = resolver.get(def.id, field.name);
      return {
        name: field.name,
        label: field.label,
        secret: field.secret,
        required: field.required,
        configured: resolved.source !== 'none',
        source: resolved.source,
        hint: field.secret ? resolved.hint : '',
        // Non-secret values (model, property, email, domain, names) are shown so they can be edited.
        value: field.secret ? null : (resolved.value ?? null),
        updatedAt: resolved.updatedAt ? resolved.updatedAt.toISOString() : null,
        updatedBy: resolved.updatedBy ? (labels.get(resolved.updatedBy) ?? resolved.updatedBy) : null,
      };
    });
    const required = fields.filter((f) => f.required);
    const complete = required.every((f) => f.configured);
    const anyDatabase = fields.some((f) => f.source === 'database');
    const source =
      def.id === 'business' || complete ? (anyDatabase ? 'database' : 'env') : ('none' as const);
    const latest = fields
      .filter((f) => f.source === 'database' && f.updatedAt)
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))[0];
    return {
      id: def.id,
      label: def.label,
      testable: def.testable,
      configured: complete,
      source,
      status: source === 'database' ? 'connected' : source === 'env' ? 'env' : 'not_configured',
      updatedAt: latest?.updatedAt ?? null,
      updatedBy: latest?.updatedBy ?? null,
      fields,
    };
  };

  const list = async () => {
    await resolver.ensureFresh();
    const rows = await store.list();
    const ids = [...new Set(rows.map((r) => r.updatedBy).filter((id): id is string => Boolean(id)))];
    const labels = deps.userLabels && ids.length ? await deps.userLabels(ids) : new Map<string, string>();
    return CONNECTIONS.map((def) => presentConnection(def, labels));
  };

  const present = async (id: ConnectionId) => {
    const all = await list();
    const found = all.find((c) => c.id === id);
    if (!found) throw AppError.notFound('Connection');
    return found;
  };

  const save = async (id: ConnectionId, body: unknown, userId: string) => {
    const def = getConnection(id);
    const { values } = connectionBodySchema(id).parse(body) as { values: Record<string, string | undefined> };
    const writes: [string, string][] = [];
    const removals: string[] = [];
    for (const field of def.fields) {
      const value = values[field.name];
      if (value === undefined) continue;
      if (value === '') {
        if (!field.secret) removals.push(field.name);
        continue;
      }
      writes.push([field.name, value]);
    }
    if (writes.length === 0 && removals.length === 0) throw AppError.badRequest('Nothing to update');

    let box: SecretBox;
    try {
      box = deps.getBox();
    } catch {
      throw AppError.badRequest(
        'Credential encryption is not configured on the server. Set SETTINGS_ENCRYPTION_KEY and restart the API.',
      );
    }
    const at = now();
    for (const [field, value] of writes) {
      const secret = def.fields.find((f) => f.name === field)?.secret ?? false;
      await store.upsert({
        provider: id,
        field,
        ciphertext: box.encrypt(value, credentialAad(id, field)),
        hint: secret ? lastFour(value) : '',
        updatedBy: userId,
        updatedAt: at,
      });
    }
    await store.removeFields(id, removals);
    await resolver.refresh();
    deps.audit?.({ action: 'save', provider: id, fields: [...writes.map(([f]) => f), ...removals], userId });
    return present(id);
  };

  /** Removes only the database values; an env fallback (if any) stays in effect. */
  const clear = async (id: ConnectionId, userId: string) => {
    getConnection(id);
    await store.removeProvider(id);
    await resolver.refresh();
    deps.audit?.({ action: 'clear', provider: id, fields: [], userId });
    return present(id);
  };

  const test = async (id: ConnectionId) => {
    const def = getConnection(id);
    if (!def.testable) throw AppError.badRequest('This section has nothing to test');
    await resolver.ensureFresh();
    const provider = deps.providers[id as AutoProviderId];
    const testedAt = now();
    if (!provider?.isConfigured()) {
      return { ok: false, code: 'not_configured', message: 'Not configured yet. Save the credentials first.', testedAt: testedAt.toISOString(), durationMs: 0 };
    }
    const started = Date.now();
    const secrets = resolver.secretValues();
    try {
      await deps.recordUsage?.(provider.id, testedAt);
      await provider.check({
        question: TEST_QUESTION,
        profile: deps.profile(),
        signal: AbortSignal.timeout(deps.testTimeoutMs ?? 10_000),
        now: testedAt,
      });
      return { ok: true, code: 'ok', message: 'Connection works.', testedAt: testedAt.toISOString(), durationMs: Date.now() - started };
    } catch (error) {
      const kind = error instanceof ProviderError ? error.kind : 'transient';
      const raw = error instanceof ProviderError ? error.message : 'The provider could not be reached or returned something unexpected';
      return {
        ok: false,
        code: kind,
        message: safeMessage(raw, secrets, 240),
        testedAt: testedAt.toISOString(),
        durationMs: Date.now() - started,
      };
    }
  };

  return { list, save, clear, test };
};

export type ConnectionsService = ReturnType<typeof createConnectionsService>;
