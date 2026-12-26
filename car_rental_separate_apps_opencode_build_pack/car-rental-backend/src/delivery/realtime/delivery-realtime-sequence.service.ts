import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { RedisService } from '../../redis/redis.service';
import type { DeliveryStreamType } from './delivery-realtime.types';

export const DELIVERY_REALTIME_SEQUENCE_MAX_STREAMS = 10_000;
export const DELIVERY_REALTIME_SEQUENCE_TTL_SECONDS = 86_400;

/**
 * Monotonic per-stream sequence generator (Chunk 4.1, Plan 8.1/8.3).
 * Uses Redis INCR (`delivery:rt:seq:<type>:<id>`) when Redis is ready so all
 * cluster nodes share one sequence; falls back to an in-process map in local
 * dev/tests. Chunk 4.2 builds the per-stream resume buffer on top of these seqs.
 */
@Injectable()
export class DeliveryRealtimeSequenceService {
  private readonly memory = new Map<string, number>();

  constructor(@Optional() private readonly redis?: RedisService) {}

  sequenceKey(streamType: DeliveryStreamType, streamId: string): string {
    const type = String(streamType || '').trim();
    const id = String(streamId || '').trim();
    if (!type || !id) throw new BadRequestException('streamType and streamId are required');
    return `delivery:rt:seq:${type}:${id}`;
  }

  async next(streamType: DeliveryStreamType, streamId: string): Promise<number> {
    const key = this.sequenceKey(streamType, streamId);
    const client = this.redis?.getClient?.() ?? null;
    if (client) {
      try {
        const value = await client.incr(key);
        const seq = Number(value);
        if (Number.isFinite(seq) && seq >= 1) {
          if (seq === 1 && typeof client.expire === 'function') {
            try {
              await client.expire(key, DELIVERY_REALTIME_SEQUENCE_TTL_SECONDS);
            } catch {
              /* TTL is best-effort */
            }
          }
          return seq;
        }
      } catch {
        /* fall back to local sequence below */
      }
    }
    const current = this.memory.get(key) ?? 0;
    const next = current + 1;
    // Refresh insertion order (LRU-ish) and bound memory: one counter per
    // stream would otherwise grow without limit across finished jobs.
    if (this.memory.has(key)) this.memory.delete(key);
    this.memory.set(key, next);
    while (this.memory.size > DELIVERY_REALTIME_SEQUENCE_MAX_STREAMS) {
      const oldest = this.memory.keys().next().value as string | undefined;
      if (!oldest) break;
      this.memory.delete(oldest);
    }
    return next;
  }

  /** Read the last issued sequence in local memory (diagnostics/tests). */
  peekMemory(streamType: DeliveryStreamType, streamId: string): number {
    return this.memory.get(this.sequenceKey(streamType, streamId)) ?? 0;
  }
}
