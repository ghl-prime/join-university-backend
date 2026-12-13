import type { Server } from 'node:http';

import { createApp } from '@/app.js';
import { connectDatabase, disconnectDatabase } from '@/config/db.js';
import { env } from '@/config/env.js';
import { logger } from '@/core/logger.js';
import { startVisibility, stopVisibility } from '@/modules/visibility/index.js';

let server: Server | undefined;
let shuttingDown = false;

const shutdown = async (signal: string, exitCode = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down');
  // Force-exit if connections do not drain in time.
  const timer = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, 10_000);
  timer.unref();
  try {
    // A running visibility run stops after its current check; stale-run recovery marks it interrupted (resumable).
    stopVisibility();
    if (server) {
      const closing = server;
      await new Promise<void>((resolve, reject) => {
        closing.close((error) => {
          if (error) reject(error);
          else resolve();
        });
        closing.closeIdleConnections();
      });
    }
    await disconnectDatabase();
    logger.info('Shutdown complete');
  } catch (error) {
    logger.error({ err: error }, 'Error during shutdown');
    exitCode = 1;
  }
  process.exit(exitCode);
};

const main = async () => {
  await connectDatabase();
  const app = createApp();
  server = app.listen(env.PORT, env.HOST, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'JU API listening');
  });
  // Stale-run recovery + optional weekly visibility run (off unless VISIBILITY_SCHEDULE_ENABLED=true).
  startVisibility();
  server.on('error', (error: NodeJS.ErrnoException) => {
    logger.fatal(
      { err: error },
      error.code === 'EADDRINUSE' ? `Port ${env.PORT} is already in use` : 'Server error',
    );
    process.exit(1);
  });
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  void shutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Uncaught exception');
  void shutdown('uncaughtException', 1);
});

main().catch((error: unknown) => {
  logger.fatal({ err: error }, 'Failed to start');
  process.exit(1);
});
