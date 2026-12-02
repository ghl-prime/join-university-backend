import mongoose from 'mongoose';

import { env } from '@/config/env.js';
import { ensureSrvResolution } from '@/config/srv-dns.js';
import { logger } from '@/core/logger.js';

mongoose.set('strictQuery', true);
// Unknown fields are dropped rather than stored; zod already rejects them at the edge.
mongoose.set('strict', true);

let connecting: Promise<typeof mongoose> | undefined;

export const connectDatabase = async (uri: string = env.DATABASE_URI): Promise<typeof mongoose> => {
  if (mongoose.connection.readyState === mongoose.ConnectionStates.connected) return mongoose;
  await ensureSrvResolution(uri, env.DNS_FALLBACK_SERVERS);
  connecting ??= mongoose
    .connect(uri, {
      ...(env.DB_NAME ? { dbName: env.DB_NAME } : {}),
      serverSelectionTimeoutMS: 15_000,
      // Collections are small; building declared indexes (unique slugs/keys) on start-up is cheap and safe.
      autoIndex: true,
    })
    .then((connection) => {
      logger.info({ db: connection.connection.name }, 'MongoDB connected');
      return connection;
    })
    .catch((error: unknown) => {
      connecting = undefined;
      throw error;
    });
  return connecting;
};

export const disconnectDatabase = async (): Promise<void> => {
  connecting = undefined;
  await mongoose.disconnect();
};

export const isDatabaseReady = (): boolean =>
  mongoose.connection.readyState === mongoose.ConnectionStates.connected;
