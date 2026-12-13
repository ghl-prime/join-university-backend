import { Schema, Types, model } from 'mongoose';

import type { ConnectionId } from './catalog.js';

/** One saved credential field. `ciphertext` is AES-256-GCM output; no plaintext is ever stored. */
export interface StoredCredential {
  provider: ConnectionId;
  field: string;
  ciphertext: string;
  /** Last four characters of a long-enough secret (or ''), shown masked in the dashboard. */
  hint: string;
  updatedBy: string | null;
  updatedAt: Date;
}

export interface ConnectionsStore {
  list(): Promise<StoredCredential[]>;
  upsert(row: StoredCredential): Promise<void>;
  removeFields(provider: ConnectionId, fields: string[]): Promise<void>;
  /** Deletes every saved field of a provider; returns how many were removed. */
  removeProvider(provider: ConnectionId): Promise<number>;
}

/** Collection `integrationsecrets` (new). */
const schema = new Schema(
  {
    provider: { type: String, required: true },
    field: { type: String, required: true },
    ciphertext: { type: String, required: true },
    hint: { type: String, default: '' },
    updatedBy: { type: Types.ObjectId, default: null },
    updatedAt: { type: Date, required: true },
  },
  { versionKey: false },
);
schema.index({ provider: 1, field: 1 }, { unique: true });

export const IntegrationSecret = model('IntegrationSecret', schema);

export const createMongoConnectionsStore = (): ConnectionsStore => ({
  async list() {
    const rows = await IntegrationSecret.find().lean();
    return rows.map((row) => ({
      provider: row.provider as ConnectionId,
      field: row.field,
      ciphertext: row.ciphertext,
      hint: row.hint ?? '',
      updatedBy: row.updatedBy ? (row.updatedBy as Types.ObjectId).toHexString() : null,
      updatedAt: row.updatedAt,
    }));
  },
  async upsert(row) {
    await IntegrationSecret.updateOne(
      { provider: row.provider, field: row.field },
      {
        $set: {
          ciphertext: row.ciphertext,
          hint: row.hint,
          updatedBy: row.updatedBy && Types.ObjectId.isValid(row.updatedBy) ? row.updatedBy : null,
          updatedAt: row.updatedAt,
        },
      },
      { upsert: true },
    );
  },
  async removeFields(provider, fields) {
    if (fields.length > 0) await IntegrationSecret.deleteMany({ provider, field: { $in: fields } });
  },
  async removeProvider(provider) {
    return (await IntegrationSecret.deleteMany({ provider })).deletedCount;
  },
});
