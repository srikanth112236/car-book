import { Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import Redis from 'ioredis';
import { RedisService } from '../../redis/redis.service';

export type DeliveryPubSubHandler = (message: any) => void | Promise<void>;

/**
 * Redis Pub/Sub adapter for delivery realtime fan-out (Chunk 4.1).
 *
 * One channel (`delivery:realtime`) carries room/event/envelope messages. With
 * Redis ready, publish uses the shared Redis client and each gateway instance
 * keeps a dedicated subscriber connection; message handlers then emit only to
 * their own local sockets (each connected socket receives an event exactly once
 * across the cluster). Without Redis (dev/tests), a module-level in-memory bus
 * gives the same multi-instance simulation semantics inside one process.
 */
const MEMORY_BUS = new Map<string, Set<DeliveryPubSubHandler>>();

@Injectable()
export class DeliveryRealtimePubSubService implements OnModuleDestroy {
  private readonly logger = new Logger(DeliveryRealtimePubSubService.name);
  private readonly localHandlers = new Map<string, Set<DeliveryPubSubHandler>>();
  private subClient: Redis | null = null;
  private readonly redisChannels = new Set<string>();
  private redisSubscribing: Promise<void> | null = null;

  constructor(@Optional() private readonly redis?: RedisService) {}

  private redisClient(): any | null {
    try {
      return this.redis?.getClient?.() ?? null;
    } catch {
      return null;
    }
  }

  private dispatchLocal(channel: string, message: any): void {
    const handlers = this.localHandlers.get(channel);
    if (!handlers) return;
    for (const handler of [...handlers]) {
      try {
        const result = handler(message);
        if (result && typeof (result as Promise<void>).catch === 'function') {
          (result as Promise<void>).catch(() => undefined);
        }
      } catch {
        /* isolate subscriber failures */
      }
    }
  }

  private memoryHandlers(channel: string): Set<DeliveryPubSubHandler> {
    let set = MEMORY_BUS.get(channel);
    if (!set) {
      set = new Set();
      MEMORY_BUS.set(channel, set);
    }
    return set;
  }

  private async ensureRedisSubscriber(channels: string[]): Promise<void> {
    const toSubscribe = channels.filter((channel) => !this.redisChannels.has(channel));
    if (toSubscribe.length === 0) return;
    if (this.redisSubscribing) {
      await this.redisSubscribing.catch(() => undefined);
      const remaining = channels.filter((channel) => !this.redisChannels.has(channel));
      if (remaining.length === 0) return;
      return this.ensureRedisSubscriber(remaining);
    }
    const client = this.redisClient();
    if (!client) return;
    this.redisSubscribing = (async () => {
      try {
        if (!this.subClient) {
          this.subClient = new Redis(this.redis!.connectionOptions());
          this.subClient.on('error', (error) => {
            this.logger.warn(`delivery realtime subscriber error: ${error.message}`);
          });
          this.subClient.on('message', (channel: string, raw: string) => {
            let parsed: any;
            try {
              parsed = JSON.parse(raw);
            } catch {
              return;
            }
            this.dispatchLocal(channel, parsed);
          });
        }
        for (const channel of toSubscribe) {
          await this.subClient!.subscribe(channel);
          this.redisChannels.add(channel);
        }
      } catch (error: any) {
        this.logger.warn(`delivery realtime Redis subscribe failed: ${error?.message || error}`);
      } finally {
        this.redisSubscribing = null;
      }
    })();
    await this.redisSubscribing.catch(() => undefined);
  }

  async subscribe(channel: string, handler: DeliveryPubSubHandler): Promise<() => Promise<void>> {
    const ch = String(channel || '').trim();
    if (!ch) throw new Error('channel is required');
    let set = this.localHandlers.get(ch);
    if (!set) {
      set = new Set();
      this.localHandlers.set(ch, set);
    }
    set.add(handler);
    // Always keep the in-memory bus handler as a fallback when Redis publish fails.
    this.memoryHandlers(ch).add(handler);
    if (this.redisClient()) {
      await this.ensureRedisSubscriber([ch]);
    }
    let active = true;
    return async () => {
      if (!active) return;
      active = false;
      const local = this.localHandlers.get(ch);
      if (local) {
        local.delete(handler);
        if (local.size === 0) this.localHandlers.delete(ch);
      }
      const memory = MEMORY_BUS.get(ch);
      if (memory) {
        memory.delete(handler);
        if (memory.size === 0) MEMORY_BUS.delete(ch);
      }
    };
  }

  async publish(channel: string, message: any): Promise<void> {
    const ch = String(channel || '').trim();
    if (!ch) throw new Error('channel is required');
    const client = this.redisClient();
    if (client) {
      try {
        await client.publish(ch, JSON.stringify(message));
        return;
      } catch (error: any) {
        this.logger.warn(`delivery realtime Redis publish failed: ${error?.message || error}; delivering locally`);
        // Fall back to local handlers so events still reach sockets on this node.
        this.dispatchLocal(ch, message);
        return;
      }
    }
    const handlers = MEMORY_BUS.get(ch);
    if (!handlers) return;
    for (const handler of [...handlers]) {
      try {
        const result = handler(JSON.parse(JSON.stringify(message)));
        if (result && typeof (result as Promise<void>).catch === 'function') {
          (result as Promise<void>).catch(() => undefined);
        }
      } catch {
        /* isolate handler failures */
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    for (const [channel, set] of this.localHandlers.entries()) {
      const memory = MEMORY_BUS.get(channel);
      if (memory) {
        for (const handler of set) memory.delete(handler);
        if (memory.size === 0) MEMORY_BUS.delete(channel);
      }
    }
    this.localHandlers.clear();
    if (this.subClient) {
      try {
        await this.subClient.quit();
      } catch {
        /* ignore */
      }
      this.subClient = null;
    }
    this.redisChannels.clear();
  }
}
