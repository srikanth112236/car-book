import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { RedisService } from '../../redis/redis.service';
import type { DeliveryRealtimeEnvelope, DeliveryStreamType } from './delivery-realtime.types';

export const DELIVERY_REALTIME_BUFFER_DEFAULT_SIZE = 200;
export const DELIVERY_REALTIME_BUFFER_MIN_SIZE = 10;
export const DELIVERY_REALTIME_BUFFER_MAX_SIZE = 1000;
export const DELIVERY_REALTIME_BUFFER_DEFAULT_TTL_SECONDS = 3600;
export const DELIVERY_REALTIME_BUFFER_MIN_TTL_SECONDS = 60;
export const DELIVERY_REALTIME_BUFFER_MAX_TTL_SECONDS = 86_400;

export interface DeliveryRealtimeResumeResult {
  stream: { type: DeliveryStreamType; id: string };
  fromSeq: number;
  events: DeliveryRealtimeEnvelope[];
  latestSeq: number;
  earliestSeq: number | null;
  truncated: boolean;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function parseClampedEnv(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) ? clampInt(parsed, min, max) : fallback;
}

export function resolveDeliveryRealtimeBufferSize(env: NodeJS.ProcessEnv = process.env): number {
  return parseClampedEnv(
    env,
    'DELIVERY_REALTIME_BUFFER_SIZE',
    DELIVERY_REALTIME_BUFFER_DEFAULT_SIZE,
    DELIVERY_REALTIME_BUFFER_MIN_SIZE,
    DELIVERY_REALTIME_BUFFER_MAX_SIZE,
  );
}

export function resolveDeliveryRealtimeBufferTtlSeconds(env: NodeJS.ProcessEnv = process.env): number {
  return parseClampedEnv(
    env,
    'DELIVERY_REALTIME_BUFFER_TTL_SECONDS',
    DELIVERY_REALTIME_BUFFER_DEFAULT_TTL_SECONDS,
    DELIVERY_REALTIME_BUFFER_MIN_TTL_SECONDS,
    DELIVERY_REALTIME_BUFFER_MAX_TTL_SECONDS,
  );
}

/**
 * Per-stream replay buffer (Chunk 4.2, Plan 8.1).
 *
 * Every published envelope is appended after its monotonic stream `seq` is
 * allocated. The buffer is bounded (default 200 events per stream, oldest
 * events trimmed) and stored in Redis when available so a reconnecting client
 * on any cluster node can replay `events where seq > lastSeq`. Without Redis
 * (local dev/tests) an in-process bounded buffer provides the same semantics.
 */
@Injectable()
export class DeliveryRealtimeBufferService {
  private readonly memory = new Map<string, DeliveryRealtimeEnvelope[]>();

  constructor(@Optional() private readonly redis?: RedisService) {}

  private redisClient(): any | null {
    try {
      return this.redis?.getClient?.() ?? null;
    } catch {
      return null;
    }
  }

  bufferKey(streamType: DeliveryStreamType, streamId: string): string {
    const type = String(streamType || '').trim();
    const id = String(streamId || '').trim();
    if (!type || !id) throw new BadRequestException('streamType and streamId are required');
    return `delivery:rt:buf:${type}:${id}`;
  }

  private validateStream(streamType: unknown, streamId: unknown): {
    type: DeliveryStreamType;
    id: string;
  } {
    const type = String(streamType || '').trim() as DeliveryStreamType;
    const id = String(streamId || '').trim();
    if (!type || !id) throw new BadRequestException('streamType and streamId are required');
    if (!['job', 'rider', 'zone'].includes(type)) {
      throw new BadRequestException(`Unknown realtime stream type '${type}'`);
    }
    return { type, id };
  }

  private appendMemory(key: string, envelope: DeliveryRealtimeEnvelope, capacity: number): void {
    const list = this.memory.get(key) ?? [];
    const existingIndex = list.findIndex((entry) => entry.seq === envelope.seq);
    if (existingIndex >= 0) {
      list[existingIndex] = envelope;
    } else {
      const last = list[list.length - 1];
      if (!last || envelope.seq > last.seq) {
        // Common case: monotonic per-stream seq appends in order.
        list.push(envelope);
      } else {
        list.push(envelope);
        list.sort((a, b) => a.seq - b.seq);
      }
    }
    if (list.length > capacity) list.splice(0, list.length - capacity);
    this.memory.set(key, list);
  }

  private readMemory(key: string): DeliveryRealtimeEnvelope[] {
    const list = this.memory.get(key) ?? [];
    return list.map((entry) => JSON.parse(JSON.stringify(entry)));
  }

  async append(envelope: DeliveryRealtimeEnvelope): Promise<void> {
    if (!envelope || typeof envelope !== 'object') {
      throw new BadRequestException('envelope is required');
    }
    const stream = this.validateStream(envelope.stream?.type, envelope.stream?.id);
    const seq = Number(envelope.seq);
    if (!Number.isFinite(seq) || seq < 1) {
      throw new BadRequestException('envelope seq must be a positive number');
    }
    const normalized: DeliveryRealtimeEnvelope = {
      ...envelope,
      room: `${stream.type}:${stream.id}`,
      stream,
    };
    const key = this.bufferKey(stream.type, stream.id);
    const capacity = resolveDeliveryRealtimeBufferSize(process.env);
    const ttlSeconds = resolveDeliveryRealtimeBufferTtlSeconds(process.env);

    // Always update local memory so a Redis failure never destroys local replay.
    this.appendMemory(key, normalized, capacity);

    const client = this.redisClient();
    if (!client) return;
    try {
      if (typeof client.zadd !== 'function') return;
      await client.zadd(key, seq, JSON.stringify(normalized));
      let trimmed = false;
      if (typeof client.zremrangebyrank === 'function') {
        // Keep the newest `capacity` members (rank 0 is the lowest seq).
        const removed = await client.zremrangebyrank(key, 0, -(capacity + 1));
        trimmed = Number(removed) > 0;
      }
      // Refresh TTL only on creation/trim so high-frequency location pings do
      // not pay an extra Redis round trip for every event.
      if (typeof client.expire === 'function' && (seq === 1 || trimmed)) {
        await client.expire(key, ttlSeconds);
      }
    } catch {
      /* local memory fallback above remains authoritative for this node */
    }
  }

  async readAll(streamType: DeliveryStreamType, streamId: string): Promise<DeliveryRealtimeEnvelope[]> {
    const stream = this.validateStream(streamType, streamId);
    const key = this.bufferKey(stream.type, stream.id);
    const client = this.redisClient();
    if (client && typeof client.zrange === 'function') {
      try {
        const rows: string[] = await client.zrange(key, 0, -1);
        if (Array.isArray(rows) && rows.length > 0) {
          const parsed: DeliveryRealtimeEnvelope[] = [];
          for (const raw of rows) {
            try {
              const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
              if (value && typeof value === 'object' && Number.isFinite(Number(value.seq))) {
                parsed.push(value as DeliveryRealtimeEnvelope);
              }
            } catch {
              /* ignore corrupted member */
            }
          }
          if (parsed.length > 0) {
            return parsed.sort((a, b) => Number(a.seq) - Number(b.seq));
          }
        }
      } catch {
        /* fall back to memory below */
      }
    }
    return this.readMemory(key).sort((a, b) => Number(a.seq) - Number(b.seq));
  }

  /** Return buffered envelopes with `seq > lastSeq` in ascending seq order. */
  async resume(
    streamType: DeliveryStreamType,
    streamId: string,
    lastSeq = 0,
  ): Promise<DeliveryRealtimeResumeResult> {
    const stream = this.validateStream(streamType, streamId);
    const cursor = Number(lastSeq);
    if (!Number.isInteger(cursor) || cursor < 0) {
      throw new BadRequestException('lastSeq must be a non-negative integer');
    }
    const all = await this.readAll(stream.type, stream.id);
    const events = all.filter((entry) => Number(entry.seq) > cursor);
    const earliestSeq = all.length > 0 ? Number(all[0].seq) : null;
    const highestSeq = all.length > 0 ? Number(all[all.length - 1].seq) : 0;
    const truncated = events.length > 0 && Number(events[0].seq) > cursor + 1;
    return {
      stream,
      fromSeq: cursor,
      events,
      latestSeq: Math.max(cursor, highestSeq),
      earliestSeq,
      truncated,
    };
  }

  /** Diagnostics/test seam: clear local memory (Redis keys expire by TTL). */
  clearMemory(streamType?: DeliveryStreamType, streamId?: string): void {
    if (streamType && streamId) {
      this.memory.delete(this.bufferKey(streamType, streamId));
      return;
    }
    this.memory.clear();
  }
}
