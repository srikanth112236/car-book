import { Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import Redis from 'ioredis';
import { RedisService } from '../../redis/redis.service';
import {
  buildRideRealtimeRideMessage,
  buildRideRealtimeSubjectMessage,
  buildRideRealtimeZoneMessage,
  parseRidesRealtimePubSubMessage,
  resolveRidesRealtimePubSubPolicy,
  type RideRealtimeEventInput,
  type RidesRealtimePubSubMessage,
} from './rides-realtime-pubsub.rules';

export type RidesRealtimePubSubHandler = (
  message: RidesRealtimePubSubMessage,
) => void | Promise<void>;

export interface RideRealtimePublishResult {
  published: boolean;
  ride: boolean;
  zone: boolean;
  channels: string[];
}

export interface RideRealtimeSubjectPublishResult {
  published: boolean;
  channel?: string;
  room?: string;
  event?: string;
}

/**
 * Redis Pub/Sub adapter for Local Rides realtime fan-out (Phase 8.3).
 *
 * Each ride and zone has its own channel (`rides:rt:ride:<company>:<ride>` and
 * `rides:rt:zone:<company>:<zone>`). Gateway pods subscribe only to channels
 * that have at least one local socket, and publish goes through the shared
 * Redis client so any pod can notify every gateway pod. Standard Redis Pub/Sub
 * channels work across Redis Cluster nodes (broadcast Pub/Sub); payloads are
 * validated against the pure rules before any handler runs.
 *
 * Without Redis (local dev/tests) or when `RIDES_REALTIME_PUBSUB_ENABLED=false`
 * a bound in-process bus preserves single-node behavior; cross-pod convergence
 * then comes from persisted `ride.events` replay/polling (SSE/poll fallback).
 */
@Injectable()
export class RidesRealtimePubSubService implements OnModuleDestroy {
  private readonly logger = new Logger(RidesRealtimePubSubService.name);
  private readonly localHandlers = new Map<string, Set<RidesRealtimePubSubHandler>>();
  private readonly redisChannels = new Set<string>();
  private subClient: any = null;
  private redisSubscribing: Promise<void> | null = null;

  constructor(@Optional() private readonly redis?: RedisService) {}

  private policy() {
    return resolveRidesRealtimePubSubPolicy(process.env);
  }

  private redisClient(): any | null {
    try {
      return this.redis?.getClient?.() ?? null;
    } catch {
      return null;
    }
  }

  isEnabled(): boolean {
    return this.policy().enabled;
  }

  /** True when Pub/Sub is enabled and the shared Redis client is ready. */
  isReady(): boolean {
    return this.isEnabled() && Boolean(this.redisClient());
  }

  /** Number of channels with local subscriptions on this service instance. */
  getLocalChannelCount(): number {
    return this.localHandlers.size;
  }

  /** Create the dedicated subscriber connection; overridable in tests. */
  protected createSubscriber(options: Record<string, any>): any {
    return new Redis(options);
  }

  private dispatchLocal(channel: string, message: RidesRealtimePubSubMessage): Promise<number> {
    const handlers = this.localHandlers.get(channel);
    if (!handlers || handlers.size === 0) return Promise.resolve(0);
    return this.dispatchHandlers(handlers, message);
  }

  private async dispatchHandlers(
    handlers: Iterable<RidesRealtimePubSubHandler>,
    message: RidesRealtimePubSubMessage,
  ): Promise<number> {
    let delivered = 0;
    for (const handler of [...handlers]) {
      delivered += 1;
      try {
        const result = handler(message);
        if (result && typeof (result as Promise<void>).catch === 'function') {
          await (result as Promise<void>).catch(() => undefined);
        }
      } catch {
        /* isolate one subscriber failure from the rest */
      }
    }
    return delivered;
  }

  private memoryHandlers(channel: string): Set<RidesRealtimePubSubHandler> {
    let set = MEMORY_BUS.get(channel);
    if (!set) {
      set = new Set<RidesRealtimePubSubHandler>();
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
    if (!this.redis) return;
    this.redisSubscribing = (async () => {
      try {
        if (!this.subClient) {
          const options = this.redis!.connectionOptions();
          this.subClient = this.createSubscriber(options);
          this.subClient.on('error', (error: any) => {
            this.logger.warn(`rides realtime subscriber error: ${error?.message || error}`);
          });
          this.subClient.on('message', (channel: string, raw: string) => {
            let parsed: unknown;
            try {
              parsed = JSON.parse(raw);
            } catch {
              return;
            }
            const message = parseRidesRealtimePubSubMessage(parsed);
            if (!message) return;
            void this.dispatchLocal(channel, message);
          });
        }
        for (const channel of toSubscribe) {
          await this.subClient.subscribe(channel);
          this.redisChannels.add(channel);
        }
      } catch (error: any) {
        this.logger.warn(
          `rides realtime Redis subscribe failed: ${error?.message || error}; polling fallback remains active`,
        );
      } finally {
        this.redisSubscribing = null;
      }
    })();
    await this.redisSubscribing.catch(() => undefined);
  }

  async subscribe(
    channel: string,
    handler: RidesRealtimePubSubHandler,
  ): Promise<() => Promise<void>> {
    const ch = String(channel || '').trim();
    if (!ch) throw new Error('channel is required');
    if (typeof handler !== 'function') throw new Error('handler is required');
    if (!this.policy().enabled) {
      return async () => undefined;
    }
    let local = this.localHandlers.get(ch);
    if (!local) {
      local = new Set<RidesRealtimePubSubHandler>();
      this.localHandlers.set(ch, local);
    }
    local.add(handler);
    this.memoryHandlers(ch).add(handler);
    if (this.redisClient()) {
      await this.ensureRedisSubscriber([ch]);
    }
    let active = true;
    return async () => {
      if (!active) return;
      active = false;
      const current = this.localHandlers.get(ch);
      if (current) {
        current.delete(handler);
        if (current.size === 0) this.localHandlers.delete(ch);
      }
      const memory = MEMORY_BUS.get(ch);
      if (memory) {
        memory.delete(handler);
        if (memory.size === 0) MEMORY_BUS.delete(ch);
      }
      if (
        this.subClient &&
        this.redisChannels.has(ch) &&
        !this.localHandlers.has(ch)
      ) {
        this.redisChannels.delete(ch);
        try {
          await this.subClient.unsubscribe(ch);
        } catch {
          /* subscriber may already be gone */
        }
      }
    };
  }

  async publish(channel: string, message: RidesRealtimePubSubMessage): Promise<boolean> {
    const ch = String(channel || '').trim();
    if (!ch || !this.policy().enabled) return false;
    const validated = parseRidesRealtimePubSubMessage(message);
    if (!validated || validated.channel !== ch) return false;
    const serialized = JSON.stringify(validated);
    const client = this.redisClient();
    if (client) {
      try {
        await client.publish(ch, serialized);
        return true;
      } catch (error: any) {
        this.logger.warn(
          `rides realtime Redis publish failed: ${error?.message || error}; delivering locally`,
        );
        await this.dispatchHandlers(this.memoryHandlers(ch), validated);
        return false;
      }
    }
    await this.dispatchHandlers(this.memoryHandlers(ch), validated);
    return true;
  }

  /**
   * Publish a persisted ride event envelope to its ride channel and, when the
   * ride belongs to a zone, the tenant zone channel for ops subscribers.
   * Never invents events: invalid sequence/type inputs are ignored.
   */
  async publishRideEvent(input: {
    companyId: string;
    rideId: string;
    zoneId?: string;
    city?: string;
    event: RideRealtimeEventInput;
  }): Promise<RideRealtimePublishResult> {
    const empty: RideRealtimePublishResult = {
      published: false,
      ride: false,
      zone: false,
      channels: [],
    };
    if (!this.policy().enabled) return empty;
    const rideMessage = buildRideRealtimeRideMessage(input);
    if (!rideMessage) return empty;
    const result: RideRealtimePublishResult = { ...empty, channels: [rideMessage.channel] };
    result.ride = await this.publish(rideMessage.channel, rideMessage);
    result.published = result.ride;
    const zoneId = String(input?.zoneId ?? '').trim();
    if (zoneId) {
      const zoneMessage = buildRideRealtimeZoneMessage({
        companyId: input.companyId,
        zoneId,
        rideId: input.rideId,
        event: input.event,
      });
      if (zoneMessage && zoneMessage.channel !== rideMessage.channel) {
        result.channels.push(zoneMessage.channel);
        result.zone = await this.publish(zoneMessage.channel, zoneMessage);
        result.published = result.ride || result.zone;
      }
    }
    return result;
  }

  /**
   * Publish an authenticated subject-room hint event (captain/customer reward
   * or savings update). Hints only: clients refetch the authoritative REST
   * snapshot. Invalid/unknown events are ignored.
   */
  async publishSubjectEvent(input: {
    companyId: string;
    role: 'captain' | 'customer';
    subjectId: string;
    event: string;
    data?: Record<string, any>;
    now?: Date;
  }): Promise<RideRealtimeSubjectPublishResult> {
    if (!this.policy().enabled) return { published: false };
    const message = buildRideRealtimeSubjectMessage(input);
    if (!message) return { published: false };
    const published = await this.publish(message.channel, message);
    return {
      published,
      channel: message.channel,
      room: message.room,
      event: message.event,
    };
  }

  async onModuleDestroy(): Promise<void> {
    for (const [channel, handlers] of [...this.localHandlers.entries()]) {
      const memory = MEMORY_BUS.get(channel);
      if (memory) {
        for (const handler of handlers) memory.delete(handler);
        if (memory.size === 0) MEMORY_BUS.delete(channel);
      }
    }
    this.localHandlers.clear();
    this.redisChannels.clear();
    if (this.subClient) {
      try {
        await this.subClient.quit?.();
      } catch {
        /* ignore */
      }
      this.subClient = null;
    }
  }
}

/**
 * In-process fallback bus shared by all Pub/Sub service instances in this
 * process so tests and local dev without Redis still exercise per-channel
 * fan-out semantics. Redis mode uses the dedicated subscriber instead.
 */
const MEMORY_BUS = new Map<string, Set<RidesRealtimePubSubHandler>>();
