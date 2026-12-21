import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { RedisService } from '../../redis/redis.service';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import {
  RIDE_BACKBONE_KEYS,
  buildOfferExpiryJob,
  buildRideBackboneStreamEvent,
  buildRideExpiryJob,
  buildRideOutboxRecord,
  buildWaitingTickJob,
  classifyRideBackboneError,
  decodeRideBackboneFields,
  encodeRideBackboneFields,
  parseRideBackboneDelayedJob,
  resolveRidesBackbonePolicy,
  serializeRideBackboneDelayedJob,
  type RideBackboneDelayedJob,
  type RideBackboneErrorInfo,
  type RidesBackbonePolicy,
} from './rides-backbone.rules';

export interface RideBackboneRelayResult {
  enabled: boolean;
  scannedRides: number;
  published: number;
  skipped: number;
  invalid: number;
  error?: string;
}

export interface RideBackbonePromoteResult {
  enabled: boolean;
  partitions: number;
  promoted: number;
  streamRetries: number;
  skipped: number;
  error?: string;
}

export interface RideBackboneStreamEntry {
  id: string;
  fields: Record<string, string>;
}

export interface RideBackboneDlqEntry {
  partition: string;
  id: string;
  fields: Record<string, string>;
}

export interface RideBackboneStats {
  enabled: boolean;
  redisReady: boolean;
  consumerGroup: string;
  partitions: Array<{
    partition: string;
    streamLength: number;
    delayed: number;
    dlqLength: number;
  }>;
  totals: { partitions: number; stream: number; delayed: number; dlq: number };
}

/**
 * Local Rides Phase 8.2 queue/stream backbone.
 *
 * The persisted ride outbox (`rides.events`) is relayed into Redis Streams
 * partitioned by `city:zoneId`. Delayed work (offer expiry, waiting ticks,
 * ride expiry, stream retries) lives in per-partition sorted sets and is
 * promoted into the same partition stream when due. Consumers use a Redis
 * consumer group; failures are retried with backoff or moved to a per-partition
 * DLQ stream. Redis unavailability degrades to no-op/false; the API's durable
 * ride tables and existing in-process lifecycle fallback remain authoritative.
 */
@Injectable()
export class RidesBackboneService {
  private readonly logger = new Logger(RidesBackboneService.name);
  private warned = false;

  constructor(
    @Optional() private readonly redis?: RedisService,
    @Optional()
    @InjectModel(Ride.name)
    private readonly rides?: Model<RideDocument>,
  ) {}

  private getClient(): any | null {
    try {
      return this.redis?.getClient?.() ?? null;
    } catch {
      return null;
    }
  }

  private warnOnce(action: string, error: any): void {
    if (this.warned) return;
    this.warned = true;
    this.logger.warn(
      `rides backbone ${action} failed: ${error?.message || error} (fallback unchanged)`,
    );
  }

  isReady(): boolean {
    return this.getClient() !== null;
  }

  policy(env: NodeJS.ProcessEnv = process.env): RidesBackbonePolicy {
    return resolveRidesBackbonePolicy(env);
  }

  private async addToStream(
    client: any,
    partition: string,
    fields: Record<string, unknown>,
    policy: RidesBackbonePolicy,
  ): Promise<string | null> {
    const encoded = encodeRideBackboneFields(fields);
    const id = await client.xadd(
      RIDE_BACKBONE_KEYS.stream(partition),
      'MAXLEN',
      '~',
      String(policy.streamMaxLen),
      '*',
      ...encoded,
    );
    await client.sadd(RIDE_BACKBONE_KEYS.partitions(), partition);
    return typeof id === 'string' ? id : String(id ?? '');
  }

  async relayRideOutbox(
    options: {
      now?: Date;
      env?: NodeJS.ProcessEnv;
      limit?: number;
      lookbackMs?: number;
      eventsPerRide?: number;
    } = {},
  ): Promise<RideBackboneRelayResult> {
    const client = this.getClient();
    const env = options.env ?? process.env;
    const policy = resolveRidesBackbonePolicy(env);
    if (!client || !policy.enabled) {
      return { enabled: false, scannedRides: 0, published: 0, skipped: 0, invalid: 0 };
    }
    if (!this.rides) {
      return { enabled: true, scannedRides: 0, published: 0, skipped: 0, invalid: 0 };
    }
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime())
        ? options.now
        : new Date();
    const lookbackMs = Math.max(
      0,
      Number.isFinite(Number(options.lookbackMs))
        ? Number(options.lookbackMs)
        : policy.outboxLookbackMs,
    );
    const since = new Date(now.getTime() - lookbackMs);
    const limit = Math.min(
      1000,
      Math.max(1, Math.trunc(Number(options.limit ?? policy.outboxBatchRides) || policy.outboxBatchRides)),
    );
    const perRide = Math.min(
      500,
      Math.max(
        1,
        Math.trunc(
          Number(options.eventsPerRide ?? policy.outboxEventsPerRide) ||
            policy.outboxEventsPerRide,
        ),
      ),
    );
    const result: RideBackboneRelayResult = {
      enabled: true,
      scannedRides: 0,
      published: 0,
      skipped: 0,
      invalid: 0,
    };
    try {
      const rows: any[] = await this.rides
        .find({ updatedAt: { $gte: since } })
        .sort({ updatedAt: -1 })
        .limit(limit)
        .lean();
      const rides = Array.isArray(rows) ? rows : [];
      result.scannedRides = rides.length;
      for (const ride of rides) {
        const events = Array.isArray(ride?.events) ? ride.events : [];
        if (events.length === 0) continue;
        const recent = events.slice(-perRide);
        for (let index = 0; index < recent.length; index += 1) {
          const record = buildRideOutboxRecord(ride, recent[index], index, {
            now,
            maxPayloadChars: policy.maxEventPayloadChars,
          });
          if (!record) {
            result.invalid += 1;
            continue;
          }
          const dedupeKey = RIDE_BACKBONE_KEYS.dedupe(record.eventId);
          const claimed = await client.set(
            dedupeKey,
            '1',
            'EX',
            policy.dedupeTtlSec,
            'NX',
          );
          if (claimed !== 'OK') {
            result.skipped += 1;
            continue;
          }
          try {
            await this.addToStream(
              client,
              record.partition,
              {
                ...buildRideBackboneStreamEvent({
                  kind: 'ride_event',
                  type: record.type,
                  companyId: record.companyId,
                  rideId: record.rideId,
                  zoneId: record.zoneId,
                  city: record.city,
                  partition: record.partition,
                  eventId: record.eventId,
                  payload: {
                    seq: record.seq,
                    sentAt: record.sentAt,
                    data: (() => {
                      try {
                        return JSON.parse(record.payload);
                      } catch {
                        return record.payload;
                      }
                    })(),
                  },
                  createdAt: now,
                }),
              },
              policy,
            );
            result.published += 1;
          } catch (error: any) {
            // Allow the outbox relay to retry this event on the next tick.
            await client.del(dedupeKey).catch(() => undefined);
            throw error;
          }
        }
      }
      return result;
    } catch (error: any) {
      this.warnOnce('outbox relay', error);
      return { ...result, error: String(error?.message || error) };
    }
  }

  async scheduleDelayedJob(
    job: RideBackboneDelayedJob | null | undefined,
    options: { env?: NodeJS.ProcessEnv } = {},
  ): Promise<boolean> {
    const client = this.getClient();
    const env = options.env ?? process.env;
    const policy = resolveRidesBackbonePolicy(env);
    if (!client || !policy.enabled || !job) return false;
    const parsed = parseRideBackboneDelayedJob(serializeRideBackboneDelayedJob(job));
    if (!parsed) return false;
    try {
      const dueMs = Date.parse(parsed.dueAt);
      const member = serializeRideBackboneDelayedJob(parsed);
      await client.zadd(RIDE_BACKBONE_KEYS.delayed(parsed.partition), dueMs, member);
      await client.sadd(RIDE_BACKBONE_KEYS.delayedPartitions(), parsed.partition);
      if (typeof client.expire === 'function') {
        await client.expire(
          RIDE_BACKBONE_KEYS.delayed(parsed.partition),
          policy.delayedRetentionSec,
        );
      }
      return true;
    } catch (error: any) {
      this.warnOnce('schedule delayed job', error);
      return false;
    }
  }

  scheduleOfferExpiry(
    ride: any,
    offer: any,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<boolean> {
    return this.scheduleDelayedJob(
      buildOfferExpiryJob({
        ride,
        offer,
        now: options.now,
        env: options.env,
      }),
      { env: options.env },
    );
  }

  scheduleWaitingTick(
    ride: any,
    options: { now?: Date; env?: NodeJS.ProcessEnv; stage?: 'pickup' | 'drop' } = {},
  ): Promise<boolean> {
    return this.scheduleDelayedJob(
      buildWaitingTickJob({
        ride,
        now: options.now,
        env: options.env,
        stage: options.stage,
      }),
      { env: options.env },
    );
  }

  scheduleRideExpiry(
    ride: any,
    dueAt: Date | string,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<boolean> {
    return this.scheduleDelayedJob(
      buildRideExpiryJob({ ride, dueAt, now: options.now }),
      { env: options.env },
    );
  }

  async promoteDelayedJobs(
    options: {
      now?: Date;
      env?: NodeJS.ProcessEnv;
      limit?: number;
    } = {},
  ): Promise<RideBackbonePromoteResult> {
    const client = this.getClient();
    const env = options.env ?? process.env;
    const policy = resolveRidesBackbonePolicy(env);
    const result: RideBackbonePromoteResult = {
      enabled: Boolean(client && policy.enabled),
      partitions: 0,
      promoted: 0,
      streamRetries: 0,
      skipped: 0,
    };
    if (!client || !policy.enabled) return result;
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime())
        ? options.now
        : new Date();
    const nowMs = now.getTime();
    const limit = Math.min(
      1000,
      Math.max(
        1,
        Math.trunc(
          Number(options.limit ?? policy.delayedBatch) || policy.delayedBatch,
        ),
      ),
    );
    try {
      const rawPartitions = await client.smembers(RIDE_BACKBONE_KEYS.delayedPartitions());
      const partitions: string[] = [
        ...new Set<string>(
          (Array.isArray(rawPartitions) ? rawPartitions : [])
            .map((entry: any) => String(entry || ''))
            .filter(Boolean),
        ),
      ];
      result.partitions = partitions.length;
      for (const partition of partitions) {
        const delayedKey = RIDE_BACKBONE_KEYS.delayed(partition);
        const due: string[] = await client.zrangebyscore(
          delayedKey,
          '-inf',
          nowMs,
          'LIMIT',
          0,
          limit,
        );
        for (const member of Array.isArray(due) ? due : []) {
          const job = parseRideBackboneDelayedJob(member);
          if (!job) {
            await client.zrem(delayedKey, member);
            result.skipped += 1;
            continue;
          }
          if (job.partition !== partition) {
            await client.zrem(delayedKey, member);
            result.skipped += 1;
            continue;
          }
          try {
            if (job.kind === 'stream_retry') {
              const original =
                job.payload && typeof job.payload.event === 'object' && job.payload.event
                  ? (job.payload.event as Record<string, any>)
                  : null;
              if (!original || !original.kind || !original.eventId) {
                await client.zrem(delayedKey, member);
                result.skipped += 1;
                continue;
              }
              await this.addToStream(
                client,
                partition,
                {
                  ...buildRideBackboneStreamEvent({
                    kind: original.kind,
                    type: String(original.type ?? 'ride_event'),
                    companyId: String(original.companyId ?? job.companyId),
                    rideId: String(original.rideId ?? job.rideId),
                    zoneId: String(original.zoneId ?? job.zoneId),
                    city: String(original.city ?? job.city),
                    partition,
                    eventId: String(original.eventId),
                    attempts: Math.max(0, Number(job.attempts ?? original.attempts ?? 0)),
                    payload: (() => {
                      try {
                        return JSON.parse(String(original.payload ?? '{}'));
                      } catch {
                        return {};
                      }
                    })(),
                  }),
                },
                policy,
              );
              result.streamRetries += 1;
            } else {
              await this.addToStream(
                client,
                partition,
                {
                  ...buildRideBackboneStreamEvent({
                    kind: 'delayed_job',
                    type: job.type,
                    companyId: job.companyId,
                    rideId: job.rideId,
                    zoneId: job.zoneId,
                    city: job.city,
                    partition,
                    eventId: `${job.jobId}:${nowMs}`,
                    attempts: 0,
                    payload: {
                      jobId: job.jobId,
                      dueAt: job.dueAt,
                      ...(job.payload ?? {}),
                    },
                  }),
                },
                policy,
              );
            }
            await client.zrem(delayedKey, member);
            result.promoted += 1;
          } catch (error: any) {
            this.warnOnce('promote delayed job', error);
            result.error = String(error?.message || error);
            break;
          }
        }
        const remaining = await client.zcard(delayedKey);
        if (Number(remaining) === 0) {
          await client.srem(RIDE_BACKBONE_KEYS.delayedPartitions(), partition);
        }
      }
      return result;
    } catch (error: any) {
      this.warnOnce('promote delayed jobs', error);
      return { ...result, error: String(error?.message || error) };
    }
  }

  async listPartitions(): Promise<string[]> {
    const client = this.getClient();
    if (!client) return [];
    try {
      const streamPartitions = await client.smembers(RIDE_BACKBONE_KEYS.partitions());
      const delayedPartitions = await client.smembers(
        RIDE_BACKBONE_KEYS.delayedPartitions(),
      );
      return [
        ...new Set(
          [...(streamPartitions ?? []), ...(delayedPartitions ?? [])]
            .map(String)
            .filter(Boolean),
        ),
      ].sort();
    } catch (error: any) {
      this.warnOnce('list partitions', error);
      return [];
    }
  }

  async ensureGroup(
    partition: string,
    options: { group?: string; env?: NodeJS.ProcessEnv } = {},
  ): Promise<boolean> {
    const client = this.getClient();
    if (!client) return false;
    const policy = resolveRidesBackbonePolicy(options.env ?? process.env);
    const group = options.group ?? policy.consumerGroup;
    try {
      await client.xgroup(
        'CREATE',
        RIDE_BACKBONE_KEYS.stream(partition),
        group,
        '0',
        'MKSTREAM',
      );
      await client.sadd(RIDE_BACKBONE_KEYS.partitions(), partition);
      return true;
    } catch (error: any) {
      if (String(error?.message || error).includes('BUSYGROUP')) return true;
      this.warnOnce('create consumer group', error);
      return false;
    }
  }

  async readGroupEntries(
    partition: string,
    options: {
      group?: string;
      consumer?: string;
      count?: number;
      blockMs?: number;
      env?: NodeJS.ProcessEnv;
    } = {},
  ): Promise<RideBackboneStreamEntry[] | null> {
    const client = this.getClient();
    if (!client) return null;
    const env = options.env ?? process.env;
    const policy = resolveRidesBackbonePolicy(env);
    const group = options.group ?? policy.consumerGroup;
    const consumer = options.consumer ?? policy.consumerName;
    const count = Math.min(
      500,
      Math.max(
        1,
        Math.trunc(Number(options.count ?? policy.drainBatch) || policy.drainBatch),
      ),
    );
    const okGroup = await this.ensureGroup(partition, { group, env });
    if (!okGroup) return null;
    try {
      const blockMs = Math.max(0, Math.trunc(Number(options.blockMs ?? 0) || 0));
      const args: any[] = [
        'GROUP',
        group,
        consumer,
        'COUNT',
        String(count),
        ...(blockMs > 0 ? ['BLOCK', String(blockMs)] : []),
        'STREAMS',
        RIDE_BACKBONE_KEYS.stream(partition),
        '>',
      ];
      const result: any = await client.xreadgroup(...args);
      if (!Array.isArray(result)) return [];
      const entries: RideBackboneStreamEntry[] = [];
      for (const streamRow of result) {
        const rows = Array.isArray(streamRow) ? streamRow[1] : [];
        for (const row of Array.isArray(rows) ? rows : []) {
          const id = String(Array.isArray(row) ? row[0] : row?.id ?? '');
          const fields = Array.isArray(row) ? decodeRideBackboneFields(row[1]) : {};
          if (id) entries.push({ id, fields });
        }
      }
      return entries;
    } catch (error: any) {
      this.warnOnce('read consumer group', error);
      return null;
    }
  }

  async reclaimPendingEntries(
    partition: string,
    options: {
      group?: string;
      consumer?: string;
      minIdleMs?: number;
      count?: number;
      env?: NodeJS.ProcessEnv;
    } = {},
  ): Promise<RideBackboneStreamEntry[] | null> {
    const client = this.getClient();
    if (!client) return null;
    const env = options.env ?? process.env;
    const policy = resolveRidesBackbonePolicy(env);
    const group = options.group ?? policy.consumerGroup;
    const consumer = options.consumer ?? policy.consumerName;
    const minIdleMs = Math.max(
      1,
      Math.trunc(
        Number(options.minIdleMs ?? policy.workerPollIntervalMs * 5) ||
          policy.workerPollIntervalMs * 5,
      ),
    );
    const count = Math.min(
      500,
      Math.max(
        1,
        Math.trunc(Number(options.count ?? policy.drainBatch) || policy.drainBatch),
      ),
    );
    try {
      if (typeof client.xpending !== 'function' || typeof client.xclaim !== 'function') {
        return [];
      }
      const pending: any = await client.xpending(
        RIDE_BACKBONE_KEYS.stream(partition),
        group,
        'IDLE',
        minIdleMs,
        '-',
        '+',
        count,
      );
      const ids = (Array.isArray(pending) ? pending : [])
        .map((row: any) => String(Array.isArray(row) ? row[0] : row?.id ?? ''))
        .filter(Boolean);
      if (ids.length === 0) return [];
      const claimed: any = await client.xclaim(
        RIDE_BACKBONE_KEYS.stream(partition),
        group,
        consumer,
        minIdleMs,
        ...ids,
      );
      const entries: RideBackboneStreamEntry[] = [];
      for (const row of Array.isArray(claimed) ? claimed : []) {
        const id = String(Array.isArray(row) ? row[0] : row?.id ?? '');
        const fields = Array.isArray(row) ? decodeRideBackboneFields(row[1]) : {};
        if (id) entries.push({ id, fields });
      }
      return entries;
    } catch (error: any) {
      this.warnOnce('reclaim pending', error);
      return null;
    }
  }

  async ackEntry(partition: string, group: string, id: string): Promise<boolean> {
    const client = this.getClient();
    if (!client) return false;
    try {
      await client.xack(RIDE_BACKBONE_KEYS.stream(partition), group, id);
      if (typeof client.xdel === 'function') {
        await client.xdel(RIDE_BACKBONE_KEYS.stream(partition), id);
      }
      return true;
    } catch (error: any) {
      this.warnOnce('ack stream entry', error);
      return false;
    }
  }

  async moveToDlq(
    partition: string,
    entry: RideBackboneStreamEntry,
    errorInfo: RideBackboneErrorInfo,
    options: { env?: NodeJS.ProcessEnv; now?: Date; attempts?: number } = {},
  ): Promise<boolean> {
    const client = this.getClient();
    if (!client) return false;
    const policy = resolveRidesBackbonePolicy(options.env ?? process.env);
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime())
        ? options.now
        : new Date();
    const attempts = Math.max(
      1,
      Math.trunc(Number(options.attempts ?? entry.fields.attempts ?? 1) || 1),
    );
    const fields = {
      ...entry.fields,
      partition,
      attempts: String(attempts),
      failedAt: now.toISOString(),
      dlqCode: errorInfo.code,
      dlqMessage: errorInfo.message,
      lastError: `${errorInfo.code}: ${errorInfo.message}`.slice(0, 1000),
    };
    try {
      await client.xadd(
        RIDE_BACKBONE_KEYS.dlq(partition),
        'MAXLEN',
        '~',
        String(policy.dlqMaxLen),
        '*',
        ...encodeRideBackboneFields(fields),
      );
      await client.sadd(RIDE_BACKBONE_KEYS.partitions(), partition);
      return true;
    } catch (error: any) {
      this.warnOnce('move to DLQ', error);
      return false;
    }
  }

  async listDlq(
    options: { partition?: string; limit?: number; env?: NodeJS.ProcessEnv } = {},
  ): Promise<RideBackboneDlqEntry[]> {
    const client = this.getClient();
    if (!client) return [];
    const limit = Math.min(
      500,
      Math.max(1, Math.trunc(Number(options.limit ?? 100) || 100)),
    );
    const partitions = options.partition
      ? [String(options.partition)]
      : await this.listPartitions();
    const out: RideBackboneDlqEntry[] = [];
    try {
      for (const partition of partitions) {
        const rows: any = await client.xrange(
          RIDE_BACKBONE_KEYS.dlq(partition),
          '-',
          '+',
          'COUNT',
          limit,
        );
        for (const row of Array.isArray(rows) ? rows : []) {
          const id = String(Array.isArray(row) ? row[0] : row?.id ?? '');
          const fields = Array.isArray(row) ? decodeRideBackboneFields(row[1]) : {};
          if (id) out.push({ partition, id, fields });
        }
      }
      return out;
    } catch (error: any) {
      this.warnOnce('list DLQ', error);
      return [];
    }
  }

  async replayDlq(
    options: {
      partition?: string;
      limit?: number;
      env?: NodeJS.ProcessEnv;
      now?: Date;
    } = {},
  ): Promise<{ partition: string; replayed: number; skipped: number }> {
    const client = this.getClient();
    const partition = String(options.partition ?? '').trim();
    if (!client || !partition) return { partition, replayed: 0, skipped: 0 };
    const policy = resolveRidesBackbonePolicy(options.env ?? process.env);
    const limit = Math.min(
      500,
      Math.max(1, Math.trunc(Number(options.limit ?? 100) || 100)),
    );
    try {
      const rows: any = await client.xrange(
        RIDE_BACKBONE_KEYS.dlq(partition),
        '-',
        '+',
        'COUNT',
        limit,
      );
      let replayed = 0;
      let skipped = 0;
      for (const row of Array.isArray(rows) ? rows : []) {
        const id = String(Array.isArray(row) ? row[0] : row?.id ?? '');
        const fields = Array.isArray(row) ? decodeRideBackboneFields(row[1]) : {};
        if (
          !id ||
          !fields.kind ||
          !fields.type ||
          !fields.companyId ||
          !fields.rideId ||
          !fields.eventId
        ) {
          skipped += 1;
          continue;
        }
        const replayFields = {
          ...buildRideBackboneStreamEvent({
            kind: fields.kind as any,
            type: fields.type,
            companyId: fields.companyId,
            rideId: fields.rideId,
            zoneId: fields.zoneId,
            city: fields.city,
            partition,
            eventId: fields.eventId,
            attempts: 0,
            payload: (() => {
              try {
                return JSON.parse(String(fields.payload ?? '{}'));
              } catch {
                return {};
              }
            })(),
          }),
        };
        await this.addToStream(client, partition, replayFields, policy);
        await client.xdel(RIDE_BACKBONE_KEYS.dlq(partition), id);
        replayed += 1;
      }
      return { partition, replayed, skipped };
    } catch (error: any) {
      this.warnOnce('replay DLQ', error);
      return { partition, replayed: 0, skipped: 0 };
    }
  }

  async discardDlq(
    options: { partition?: string; limit?: number; env?: NodeJS.ProcessEnv } = {},
  ): Promise<{ partition: string; discarded: number }> {
    const client = this.getClient();
    const partition = String(options.partition ?? '').trim();
    if (!client || !partition) return { partition, discarded: 0 };
    const limit = Math.min(
      500,
      Math.max(1, Math.trunc(Number(options.limit ?? 100) || 100)),
    );
    try {
      const rows: any = await client.xrange(
        RIDE_BACKBONE_KEYS.dlq(partition),
        '-',
        '+',
        'COUNT',
        limit,
      );
      let discarded = 0;
      for (const row of Array.isArray(rows) ? rows : []) {
        const id = String(Array.isArray(row) ? row[0] : row?.id ?? '');
        if (!id) continue;
        await client.xdel(RIDE_BACKBONE_KEYS.dlq(partition), id);
        discarded += 1;
      }
      return { partition, discarded };
    } catch (error: any) {
      this.warnOnce('discard DLQ', error);
      return { partition, discarded: 0 };
    }
  }

  async stats(options: { env?: NodeJS.ProcessEnv } = {}): Promise<RideBackboneStats> {
    const client = this.getClient();
    const policy = resolveRidesBackbonePolicy(options.env ?? process.env);
    const base: RideBackboneStats = {
      enabled: Boolean(client && policy.enabled),
      redisReady: Boolean(this.redis?.ready),
      consumerGroup: policy.consumerGroup,
      partitions: [],
      totals: { partitions: 0, stream: 0, delayed: 0, dlq: 0 },
    };
    if (!client) return base;
    try {
      const partitions = await this.listPartitions();
      for (const partition of partitions) {
        const streamLength = Number(
          (await client.xlen(RIDE_BACKBONE_KEYS.stream(partition))) || 0,
        );
        const delayed = Number(
          (await client.zcard(RIDE_BACKBONE_KEYS.delayed(partition))) || 0,
        );
        const dlqLength = Number(
          (await client.xlen(RIDE_BACKBONE_KEYS.dlq(partition))) || 0,
        );
        base.partitions.push({ partition, streamLength, delayed, dlqLength });
        base.totals.stream += streamLength;
        base.totals.delayed += delayed;
        base.totals.dlq += dlqLength;
      }
      base.totals.partitions = base.partitions.length;
      return base;
    } catch (error: any) {
      this.warnOnce('stats', error);
      return base;
    }
  }
}

export { classifyRideBackboneError, resolveRidesBackbonePolicy };
