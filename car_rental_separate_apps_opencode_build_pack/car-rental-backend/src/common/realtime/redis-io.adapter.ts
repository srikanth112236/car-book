import { INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import type { ServerOptions } from 'socket.io';

/**
 * Multi-replica Socket.IO adapter backed by Redis Pub/Sub (`@socket.io/redis-adapter`).
 * Allows all Socket.IO namespaces (`/realtime`, delivery, rides) to broadcast
 * across multiple Container App replicas behind sticky sessions.
 *
 * Fails gracefully to the default in-memory adapter when `REDIS_URL` is absent
 * or unreachable so local dev and single-node tests keep working unchanged.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly redisLogger = new Logger(RedisIoAdapter.name);
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;

  constructor(appOrHttpServer: INestApplicationContext) {
    super(appOrHttpServer);
  }

  async connectToRedis(redisUrl?: string): Promise<boolean> {
    const url = String(redisUrl || '').trim();
    if (!url) {
      this.redisLogger.warn('REDIS_URL not set; Socket.IO running with in-memory adapter');
      return false;
    }

    const opts = {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
      retryStrategy: (times: number) => (times > 5 ? null : Math.min(times * 500, 3000)),
    };

    const pubClient = new Redis(url, opts);
    const subClient = pubClient.duplicate();

    pubClient.on('error', (err) => this.redisLogger.warn(`Socket.IO Redis pub error: ${err.message}`));
    subClient.on('error', (err) => this.redisLogger.warn(`Socket.IO Redis sub error: ${err.message}`));

    try {
      await Promise.all([pubClient.connect(), subClient.connect()]);
      this.pubClient = pubClient;
      this.subClient = subClient;
      this.adapterConstructor = createAdapter(pubClient, subClient);
      const redacted = url.replace(/\/\/([^/@]+)@/, '//***@');
      this.redisLogger.log(`Socket.IO Redis adapter connected: ${redacted}`);
      return true;
    } catch (err: any) {
      this.redisLogger.warn(`Socket.IO Redis adapter unavailable (${err?.message || 'connect failed'}); falling back to in-memory adapter`);
      pubClient.disconnect();
      subClient.disconnect();
      return false;
    }
  }

  createIOServer(port: number, options?: ServerOptions) {
    const server = super.createIOServer(port, options);
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }

  async close(server: any): Promise<void> {
    await super.close(server);
    await Promise.allSettled([
      this.pubClient?.quit(),
      this.subClient?.quit(),
    ]);
  }
}
