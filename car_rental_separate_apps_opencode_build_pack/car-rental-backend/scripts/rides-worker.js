#!/usr/bin/env node
/**
 * Dedicated Local Rides worker deployment entrypoint (Phase 8.2).
 *
 * Boots the Nest application context (DI/DB/Redis) WITHOUT opening an HTTP
 * listener, with `RIDES_WORKER_ROLE=worker` so the API-only inline lifecycle
 * ticker is disabled in API pods and this worker owns:
 *   - outbox relay -> partitioned Redis Streams
 *   - delayed sorted-set promotion (offer expiry / waiting / ride expiry / retries)
 *   - consumer-group stream processing + DLQ/retry handling
 *
 * Usage (after `npm run build` in car-rental-backend):
 *   RIDES_WORKER_ROLE=worker node scripts/rides-worker.js
 */
process.env.RIDES_WORKER_ROLE = process.env.RIDES_WORKER_ROLE || 'worker';

const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('../dist/app.module');

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  let closing = false;
  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    // eslint-disable-next-line no-console
    console.log(`[rides-worker] received ${signal}; closing application context`);
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  // eslint-disable-next-line no-console
  console.log(
    `[rides-worker] started role=${process.env.RIDES_WORKER_ROLE} pid=${process.pid} (no HTTP listener)`,
  );
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error('[rides-worker] failed to start', error);
  process.exit(1);
});
