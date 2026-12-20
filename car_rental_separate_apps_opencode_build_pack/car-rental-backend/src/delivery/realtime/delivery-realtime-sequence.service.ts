import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { RedisService } from '../../redis/redis.service';
import type { DeliveryStreamType } from './delivery-realtime.types';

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
        if (Number.isFinite(seq) && seq >= 1) return seq;
      } catch {
        /* fall back to local sequence below */
      }
    }
    const next = (this.memory.get(key) ?? 0) + 1;
    this.memory.set(key, next);
    return next;
  }

  /** Read the last issued sequence in local memory (diagnostics/tests). */
  peekMemory(streamType: DeliveryStreamType, streamId: string): number {
    return this.memory.get(this.sequenceKey(streamType, streamId)) ?? 0;
  }
}
