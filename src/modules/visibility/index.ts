import { env, isProduction } from '@/config/env.js';
import { logger } from '@/core/logger.js';
import { analyticsService } from '@/modules/analytics/analytics.service.js';

import { User } from '@/modules/users/user.model.js';

import { credentialAad } from './connections/catalog.js';
import { createSecretBox, resolveEncryptionKey, type SecretBox } from './connections/crypto.js';
import { createCredentialResolver, type CredentialResolver } from './connections/resolver.js';
import { type ConnectionsService, createConnectionsService } from './connections/service.js';
import { createMongoConnectionsStore } from './connections/store.js';
import { createRunner } from './runner.js';
import { createScheduler, type Scheduler } from './scheduler.js';
import { createMongoStore } from './store/mongo-store.js';
import { createLiveConfig, createLiveProviders } from './visibility.config.js';
import { createVisibilityRoutes } from './visibility.routes.js';
import { createVisibilityService, type VisibilityService } from './visibility.service.js';

/** Default wiring (Mongoose store, env-configured providers, global fetch), built on first use. */
interface Container {
  service: VisibilityService;
  connections: ConnectionsService;
  resolver: CredentialResolver;
  scheduler: Scheduler;
  shutdown: () => void;
}

let container: Container | undefined;

const getContainer = (): Container => {
  if (!container) {
    const store = createMongoStore();
    let box: SecretBox | undefined;
    const getBox = (): SecretBox =>
      (box ??= createSecretBox(
        resolveEncryptionKey({
          settingsKey: env.SETTINGS_ENCRYPTION_KEY,
          jwtSecret: env.JWT_ACCESS_SECRET,
          production: isProduction,
          warn: (message) => {
            logger.warn(message);
          },
        }),
      ));
    const connectionsStore = createMongoConnectionsStore();
    const resolver = createCredentialResolver({
      loadRows: () => connectionsStore.list(),
      decrypt: (row) => getBox().decrypt(row.ciphertext, credentialAad(row.provider, row.field)),
      readEnv: (name) => {
        const value = (env as Record<string, unknown>)[name];
        return typeof value === 'string' ? value : undefined;
      },
      onError: (message) => {
        logger.warn(message);
      },
    });
    const config = createLiveConfig(resolver);
    const providers = createLiveProviders(resolver);
    const runner = createRunner({ store, providers, config, logger });
    const service = createVisibilityService({
      store,
      providers,
      config,
      runner,
      refreshCredentials: () => resolver.ensureFresh(),
      // AI referral visits + AI crawler hits from the website analytics (separate from answer mentions)
      trafficMetrics: () => analyticsService.aiTrafficSummary(30),
    });
    const scheduler = createScheduler({
      store,
      runner,
      effectiveSchedule: service.effectiveSchedule,
      logger,
    });
    const connections = createConnectionsService({
      store: connectionsStore,
      getBox,
      resolver,
      providers,
      profile: () => config.profile,
      recordUsage: (provider, at) => store.incrementUsage(provider, at),
      userLabels: async (ids) => {
        const users = await User.find({ _id: { $in: ids } })
          .select('email name')
          .lean();
        return new Map(users.map((u) => [String(u._id), u.name ? `${u.name} (${u.email})` : u.email]));
      },
      audit: ({ action, provider, fields, userId }) => {
        logger.info({ action, provider, fields, userId }, 'Visibility connection changed');
      },
    });
    container = { service, connections, resolver, scheduler, shutdown: runner.shutdown };
  }
  return container;
};

/** Express router mounted at /api/v1/admin/visibility (see routes/v1.ts). */
export const visibilityAdminRoutes = createVisibilityRoutes(
  () => getContainer().service,
  () => getContainer().connections,
);

/** Starts the in-process scheduler (stale-run recovery + optional weekly run). Call after the DB is connected. */
export const startVisibility = (): void => {
  const { scheduler, resolver } = getContainer();
  void resolver.refresh();
  scheduler.start();
};

/** Stops the scheduler and asks a running run to stop after its current check (it is marked interrupted, resumable). */
export const stopVisibility = (): void => {
  if (!container) return;
  container.scheduler.stop();
  container.shutdown();
};
