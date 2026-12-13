import { generateKeyPairSync, randomBytes } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { connectionBodySchema, credentialAad } from '../connections/catalog.js';
import { createSecretBox, lastFour, resolveEncryptionKey, SecretDecryptError } from '../connections/crypto.js';
import { createCredentialResolver } from '../connections/resolver.js';
import { createConnectionsService } from '../connections/service.js';
import type { ConnectionsStore, StoredCredential } from '../connections/store.js';
import { buildBusinessProfile } from '../parsing/domain.js';
import { ProviderError } from '../providers/http.js';
import { fakeProvider } from './helpers/fakes.js';

const GEMINI_KEY = 'AIzaSyFAKEFAKEFAKEFAKEFAKE1234abcd';

const memoryStore = (): ConnectionsStore & { rows: StoredCredential[] } => {
  const rows: StoredCredential[] = [];
  return {
    rows,
    list: () => Promise.resolve(rows.map((r) => ({ ...r }))),
    upsert: (row) => {
      const i = rows.findIndex((r) => r.provider === row.provider && r.field === row.field);
      if (i >= 0) rows[i] = { ...row };
      else rows.push({ ...row });
      return Promise.resolve();
    },
    removeFields: (provider, fields) => {
      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i];
        if (r && r.provider === provider && fields.includes(r.field)) rows.splice(i, 1);
      }
      return Promise.resolve();
    },
    removeProvider: (provider) => {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i]?.provider === provider) rows.splice(i, 1);
      return Promise.resolve(before - rows.length);
    },
  };
};

const setup = (envValues: Record<string, string> = {}, now = () => Date.now()) => {
  const store = memoryStore();
  const box = createSecretBox(randomBytes(32));
  const resolver = createCredentialResolver({
    loadRows: () => store.list(),
    decrypt: (row) => box.decrypt(row.ciphertext, credentialAad(row.provider, row.field)),
    readEnv: (name) => envValues[name],
    now,
  });
  const gemini = fakeProvider('gemini');
  const service = createConnectionsService({
    store,
    getBox: () => box,
    resolver,
    providers: { gemini },
    profile: () => buildBusinessProfile('example.com', ['Example']),
  });
  return { store, box, resolver, service, gemini };
};

describe('secret box', () => {
  const box = createSecretBox(randomBytes(32));

  it('round-trips and never stores plaintext', () => {
    const payload = box.encrypt(GEMINI_KEY, 'a');
    expect(payload).not.toContain(GEMINI_KEY);
    expect(box.decrypt(payload, 'a')).toBe(GEMINI_KEY);
    expect(box.encrypt(GEMINI_KEY, 'a')).not.toBe(payload); // fresh IV each time
  });

  it('detects tampering, a wrong key and a swapped field', () => {
    const payload = box.encrypt(GEMINI_KEY, 'gemini.apiKey');
    const parts = payload.split('.');
    parts[3] = (parts[3] ?? '').replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
    expect(() => box.decrypt(parts.join('.'), 'gemini.apiKey')).toThrow(SecretDecryptError);
    expect(() => box.decrypt(payload, 'brave.apiKey')).toThrow(SecretDecryptError);
    expect(() => createSecretBox(randomBytes(32)).decrypt(payload, 'gemini.apiKey')).toThrow(SecretDecryptError);
    expect(() => box.decrypt('garbage', 'x')).toThrow(SecretDecryptError);
  });

  it('error never contains the secret', () => {
    try {
      box.decrypt(box.encrypt(GEMINI_KEY, 'a'), 'b');
    } catch (error) {
      expect(String(error)).not.toContain(GEMINI_KEY);
    }
  });

  it('key resolution: explicit key, dev derivation with warning, production refusal', () => {
    const b64 = randomBytes(32).toString('base64');
    expect(resolveEncryptionKey({ settingsKey: b64, jwtSecret: 'x'.repeat(40), production: true }).length).toBe(32);
    expect(() => resolveEncryptionKey({ settingsKey: 'c2hvcnQ=', jwtSecret: 'x', production: false })).toThrow();
    const warn = vi.fn();
    const jwtSecret = 'j'.repeat(40);
    const a = resolveEncryptionKey({ settingsKey: undefined, jwtSecret, production: false, warn });
    const b = resolveEncryptionKey({ settingsKey: undefined, jwtSecret, production: false, warn });
    expect(a.equals(b)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(() => resolveEncryptionKey({ settingsKey: undefined, jwtSecret, production: true })).toThrow();
  });
});

describe('masking', () => {
  it('shows last four only for long values', () => {
    expect(lastFour(GEMINI_KEY)).toBe('abcd');
    expect(lastFour('short-key')).toBe('');
  });
});

describe('validation', () => {
  const pemKey = generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString()
    .trim();

  it('accepts valid values and normalises a PEM with literal backslash-n', () => {
    const parsed = connectionBodySchema('gsc').parse({
      values: {
        siteUrl: 'sc-domain:example.com',
        clientEmail: 'bot@proj.iam.gserviceaccount.com',
        privateKey: pemKey.split('\n').join(String.raw`\n`),
      },
    }) as { values: { privateKey: string } };
    expect(parsed.values.privateKey).toBe(pemKey);
  });

  it('rejects malformed input', () => {
    const parse = (id: 'gsc' | 'bing' | 'gemini' | 'business', values: Record<string, string>) => () =>
      connectionBodySchema(id).parse({ values });
    expect(parse('gsc', { privateKey: 'not a pem' })).toThrow();
    expect(parse('gsc', { clientEmail: 'nope' })).toThrow();
    expect(parse('gsc', { siteUrl: 'javascript:alert(1)' })).toThrow();
    expect(parse('bing', { siteUrl: 'ftp://x.com' })).toThrow();
    expect(parse('gemini', { apiKey: 'has space in it 1234567890' })).toThrow();
    expect(parse('gemini', { apiKey: 'x'.repeat(301) })).toThrow();
    expect(parse('gemini', { bogus: 'x' })).toThrow();
    expect(parse('business', { domain: 'not a domain' })).toThrow();
    expect(parse('gemini', { apiKey: GEMINI_KEY, model: 'gemini-2.5-flash' })).not.toThrow();
  });
});

describe('resolution order and caching', () => {
  it('uses the database first, then env, then none', async () => {
    const { service, resolver } = setup({ GEMINI_API_KEY: 'env-key-value-1234567890' });
    await resolver.refresh();
    expect(resolver.get('gemini', 'apiKey')).toMatchObject({ source: 'env', value: 'env-key-value-1234567890' });
    expect(resolver.get('brave', 'apiKey').source).toBe('none');
    await service.save('gemini', { values: { apiKey: GEMINI_KEY } }, 'u1');
    expect(resolver.get('gemini', 'apiKey')).toMatchObject({ source: 'database', value: GEMINI_KEY, hint: 'abcd' });
    await service.clear('gemini', 'u1');
    expect(resolver.get('gemini', 'apiKey').source).toBe('env');
  });

  it('caches for the ttl and reloads on refresh', async () => {
    let clock = 1_000_000;
    const { store, box, resolver } = setup({}, () => clock);
    await resolver.refresh();
    const spy = vi.spyOn(store, 'list');
    await resolver.ensureFresh();
    expect(spy).not.toHaveBeenCalled();
    clock += 31_000;
    await resolver.ensureFresh();
    expect(spy).toHaveBeenCalledTimes(1);
    await store.upsert({
      provider: 'brave',
      field: 'apiKey',
      ciphertext: box.encrypt('brave-secret-0123456789', credentialAad('brave', 'apiKey')),
      hint: '',
      updatedBy: null,
      updatedAt: new Date(),
    });
    expect(resolver.get('brave', 'apiKey').source).toBe('none'); // still cached
    await resolver.refresh();
    expect(resolver.get('brave', 'apiKey').value).toBe('brave-secret-0123456789');
  });

  it('skips a row that cannot be decrypted and falls back to env', async () => {
    const { store, resolver } = setup({ SEARCH_API_KEY: 'env-brave-key-1234' });
    await store.upsert({
      provider: 'brave',
      field: 'apiKey',
      ciphertext: 'v1.a.b.c',
      hint: '',
      updatedBy: null,
      updatedAt: new Date(),
    });
    await resolver.refresh();
    expect(resolver.get('brave', 'apiKey').source).toBe('env');
  });
});

describe('connections service', () => {
  it('never exposes the secret, stores only ciphertext, and reports status', async () => {
    const { service, store } = setup();
    const before = await service.list();
    expect(before.find((c) => c.id === 'gemini')?.status).toBe('not_configured');
    const saved = await service.save('gemini', { values: { apiKey: GEMINI_KEY } }, 'user-1');
    const json = JSON.stringify([saved, await service.list()]);
    expect(json).not.toContain(GEMINI_KEY);
    expect(JSON.stringify(store.rows)).not.toContain(GEMINI_KEY);
    expect(saved.status).toBe('connected');
    expect(saved.source).toBe('database');
    expect(saved.fields.find((f) => f.name === 'apiKey')).toMatchObject({
      hint: 'abcd',
      value: null,
      configured: true,
    });
    expect(saved.updatedBy).toBe('user-1');
  });

  it('keeps an unchanged secret when the field is left empty and clears empty non-secret fields', async () => {
    const { service } = setup();
    await service.save('gemini', { values: { apiKey: GEMINI_KEY, model: 'gemini-2.0-flash' } }, 'u');
    const after = await service.save('gemini', { values: { apiKey: '', model: '' } }, 'u');
    expect(after.fields.find((f) => f.name === 'apiKey')?.configured).toBe(true);
    expect(after.fields.find((f) => f.name === 'model')?.source).toBe('none');
    await expect(service.save('gemini', { values: {} }, 'u')).rejects.toThrow('Nothing to update');
  });

  it('test connection runs the adapter (faked, no network) and sanitises failures', async () => {
    const { service, gemini } = setup();
    await service.save('gemini', { values: { apiKey: GEMINI_KEY } }, 'u');
    expect(await service.test('gemini')).toMatchObject({ ok: true });
    expect(gemini.calls).toBe(1);
    gemini.check = () => Promise.reject(new ProviderError('auth', `rejected ${GEMINI_KEY}`));
    const failed = await service.test('gemini');
    expect(failed).toMatchObject({ ok: false, code: 'auth' });
    expect(JSON.stringify(failed)).not.toContain(GEMINI_KEY);
  });

  it('reports not configured without calling the provider, and the business profile has no test', async () => {
    const { service } = setup();
    const unconfigured = createConnectionsService({
      store: memoryStore(),
      getBox: () => createSecretBox(randomBytes(32)),
      resolver: createCredentialResolver({ loadRows: () => Promise.resolve([]), decrypt: () => '', readEnv: () => undefined }),
      providers: { gemini: fakeProvider('gemini', undefined, { configured: false }) },
      profile: () => buildBusinessProfile('example.com', ['Example']),
    });
    expect(await unconfigured.test('gemini')).toMatchObject({ ok: false, code: 'not_configured' });
    await expect(service.test('business')).rejects.toThrow();
  });
});
