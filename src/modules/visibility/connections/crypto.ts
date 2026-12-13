import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM envelope for credentials saved from the dashboard. Payload format: `v1.<iv>.<tag>.<ciphertext>`
 * (base64url). The `aad` (provider + field) is authenticated, so a ciphertext copied to another field fails to
 * decrypt. Any tampering raises SecretDecryptError; the message never contains key or plaintext material.
 */
export class SecretDecryptError extends Error {
  constructor() {
    super('Stored credential could not be decrypted (wrong key or modified data)');
    this.name = 'SecretDecryptError';
  }
}

export interface SecretBox {
  encrypt(plaintext: string, aad: string): string;
  decrypt(payload: string, aad: string): string;
}

const VERSION = 'v1';

export const createSecretBox = (key: Buffer): SecretBox => {
  if (key.length !== 32) throw new Error('Encryption key must be exactly 32 bytes');
  return {
    encrypt(plaintext, aad) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(aad));
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return [
        VERSION,
        iv.toString('base64url'),
        cipher.getAuthTag().toString('base64url'),
        ciphertext.toString('base64url'),
      ].join('.');
    },
    decrypt(payload, aad) {
      try {
        const [version, iv, tag, ciphertext] = payload.split('.');
        if (version !== VERSION || !iv || !tag || ciphertext === undefined) throw new Error('format');
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
        decipher.setAAD(Buffer.from(aad));
        decipher.setAuthTag(Buffer.from(tag, 'base64url'));
        return Buffer.concat([
          decipher.update(Buffer.from(ciphertext, 'base64url')),
          decipher.final(),
        ]).toString('utf8');
      } catch {
        throw new SecretDecryptError();
      }
    },
  };
};

export interface KeyOptions {
  settingsKey: string | undefined;
  jwtSecret: string;
  production: boolean;
  warn?: (message: string) => void;
}

/**
 * SETTINGS_ENCRYPTION_KEY (32 bytes, base64) when set. Without it, development derives a key from the JWT access
 * secret via HKDF and warns; production refuses (credentials are never encrypted with a guessable key there).
 */
export const resolveEncryptionKey = (options: KeyOptions): Buffer => {
  if (options.settingsKey) {
    const key = Buffer.from(options.settingsKey, 'base64');
    if (key.length !== 32) throw new Error('SETTINGS_ENCRYPTION_KEY must be 32 bytes, base64 encoded');
    return key;
  }
  if (options.production) {
    throw new Error('SETTINGS_ENCRYPTION_KEY is not set; saving credentials from the dashboard is disabled');
  }
  options.warn?.(
    'SETTINGS_ENCRYPTION_KEY is not set; deriving the credential encryption key from JWT_ACCESS_SECRET (development only)',
  );
  return Buffer.from(
    hkdfSync('sha256', options.jwtSecret, 'llc-integration-secrets', 'settings-encryption-key-v1', 32),
  );
};

/** Short hint safe to show: the last four characters, only when the value is long enough that this reveals little. */
export const lastFour = (value: string): string => (value.length >= 12 ? value.slice(-4) : '');
