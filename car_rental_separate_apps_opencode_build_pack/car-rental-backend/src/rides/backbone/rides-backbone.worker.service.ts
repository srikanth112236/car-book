import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { RidesBackboneService } from './rides-backbone.service';
import { RIDE_STATE_EVENT_TYPES } from '../rides/ride-state';
import {
  RIDE_BACKBONE_KEYS,
  buildRideBackboneStreamEvent,
  classifyRideBackboneError,
  computeRideBackboneRetryDelayMs,
  resolveRidesBackbonePolicy,
  resolveRidesWorkerMode,
  type RideBackboneDelayedJob,
  type RidesBackbonePolicy,
} from './rides-backbone.rules';

export interface RideBackboneEntryOutcome {
  outcome: 'ok' | 'retry' | 'dlq' | 'error';
  eventId?: string;
  kind?: string;
  type?: string;
  code?: string;
  message?: string;
  attempts?: number;
  delayedJobId?: string;
}

export interface RideBackboneRunSummary {
  ran: boolean;
  now: string;
  relay?: { scannedRides: number; published: number; skipped: number };
  promote?: { partitions: number; promoted: number; streamRetries: number };
  partitions: number;
  drained: number;
  processed: number;
  ok: number;
  retried: number;
  dlq: number;
  errors: number;
}

/**
 * Local Rides Phase 8.2 worker.
 *
 * Runs only on deployments allowed by `RIDES_WORKER_ROLE` (`worker` or `all`;
 * local/test default `all`, production default `api`). The API process can
 * still enqueue delayed work and relay outbox events; dedicated worker
 * deployments (`node scripts/rides-worker.js`) run the delayed promotion and
 * stream consumer loop without opening an HTTP port.
 */
@Injectable()
export class RidesBackboneWorkerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(RidesBackboneWorkerService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private lastSummary: RideBackboneRunSummary | null = null;

  constructor(
    @Optional() private readonly backbone?: RidesBackboneService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  shouldRun(env: NodeJS.ProcessEnv = process.env): boolean {
    const policy = resolveRidesBackbonePolicy(env);
    const mode = resolveRidesWorkerMode(env);
    return (
      Boolean(this.backbone?.isReady?.()) &&
      policy.enabled &&
      policy.workerEnabled &&
      mode.runWorkers
    );
  }

  onApplicationBootstrap(): void {
    if (this.timer) return;
    const env = process.env;
    if (!this.shouldRun(env)) {
      this.logger.log(
        `Rides backbone worker not started in this process (role=${resolveRidesWorkerMode(env).role})`,
      );
      return;
    }
    const policy = resolveRidesBackbonePolicy(env);
    this.timer = setInterval(() => {
      void this.runOnce().catch((error: any) => {
        this.logger.warn(`Rides backbone worker tick failed: ${error?.message || error}`);
      });
    }, policy.workerPollIntervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
    this.logger.log(
      `Rides backbone worker started (role=${resolveRidesWorkerMode(env).role}, poll=${policy.workerPollIntervalMs}ms, group=${policy.consumerGroup})`,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  getLastSummary(): RideBackboneRunSummary | null {
    return this.lastSummary;
  }

  private resolveDispatch(): any | null {
    if (!this.moduleRef) return null;
    try {
      // Lazy resolution avoids a module cycle: RideLifecycleModule imports
      // RidesBackboneModule (for delayed scheduling), while the worker needs
      // RideDispatchService only at execution time.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { RideDispatchService } = require('../dispatch/ride-dispatch.service');
      return this.moduleRef.get(RideDispatchService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  private resolveRealtimePubSub(): any | null {
    if (!this.moduleRef) return null;
    try {
      // Lazy resolution avoids a module cycle: RidesRealtimeModule is an
      // application-level module; when present, persisted outbox ride events
      // fan out to gateway pods over per-ride/zone Redis Pub/Sub channels.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { RidesRealtimePubSubService } = require('../realtime/rides-realtime-pubsub.service');
      return this.moduleRef.get(RidesRealtimePubSubService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  private resolveRidePushDispatcher(): any | null {
    if (!this.moduleRef) return null;
    try {
      // Phase 2: persisted ride lifecycle events drive inbox + FCM v1 push
      // notifications through RidePushDispatcherService (lazy to avoid cycles).
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { RidePushDispatcherService } = require('../notifications/ride-push-dispatcher.service');
      return this.moduleRef.get(RidePushDispatcherService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  private async dispatchRideEventNotifications(input: {
    companyId: string;
    rideId: string;
    type: string;
    payload: any;
    now: Date;
    env: NodeJS.ProcessEnv;
    notifications?: any;
  }): Promise<void> {
    const notifications = input.notifications ?? this.resolveRidePushDispatcher();
    if (!notifications) return;
    const data =
      input.payload?.data && typeof input.payload.data === 'object'
        ? input.payload.data
        : {};
    const seq = Math.max(0, Math.trunc(Number(input.payload?.seq ?? 0) || 0));
    if (input.type === RIDE_STATE_EVENT_TYPES.created) {
      if (typeof notifications.dispatchRideLifecycleCreated === 'function') {
        await notifications.dispatchRideLifecycleCreated({
          companyId: input.companyId,
          rideId: input.rideId,
          seq: seq || 1,
          status: String(data.status ?? '').trim(),
          now: input.now,
          env: input.env,
        });
      }
      return;
    }
    if (input.type === RIDE_STATE_EVENT_TYPES.stateChanged) {
      const toStatus = String(data.to ?? data.status ?? '').trim();
      if (!toStatus) return;
      if (typeof notifications.dispatchRideTransition === 'function') {
        await notifications.dispatchRideTransition({
          companyId: input.companyId,
          rideId: input.rideId,
          seq,
          toStatus,
          now: input.now,
          env: input.env,
        });
      }
    }
  }

  private async processDelayedOrOutboxEvent(
    entry: { id: string; fields: Record<string, string> },
    options: { now?: Date; env?: NodeJS.ProcessEnv; dispatch?: any; pubsub?: any; notifications?: any } = {},
  ): Promise<{ handled: string; detail?: Record<string, any> }> {
    const fields = entry.fields ?? {};
    const kind = String(fields.kind ?? '').trim();
    const type = String(fields.type ?? '').trim();
    const companyId = String(fields.companyId ?? '').trim();
    const rideId = String(fields.rideId ?? '').trim();
    if (!kind || !type || !companyId || !rideId || !fields.eventId) {
      const error: any = new Error('Backbone stream entry is missing required fields');
      error.code = 'BACKBONE_INVALID_EVENT';
      throw error;
    }
    const env = options.env ?? process.env;
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime())
        ? options.now
        : new Date();
    if (kind === 'ride_event') {
      let payload: any = null;
      try {
        payload =
          typeof fields.payload === 'string' && fields.payload.trim()
            ? JSON.parse(fields.payload)
            : null;
      } catch {
        payload = null;
      }
      // Publish the persisted ride event to gateway pods (best-effort: the
      // persisted event log and polling fallback remain authoritative).
      try {
        const pubsub = options.pubsub ?? this.resolveRealtimePubSub();
        if (payload && pubsub && typeof pubsub.publishRideEvent === 'function') {
          await pubsub.publishRideEvent({
            companyId,
            rideId,
            zoneId: fields.zoneId,
            city: fields.city,
            event: {
              seq: payload.seq,
              type,
              sentAt: payload.sentAt,
              data: payload.data,
            },
          });
        }
      } catch (error: any) {
        this.logger.warn(
          `Rides realtime publish skipped for ${rideId}: ${error?.message || error}`,
        );
      }
      // Phase 2: ride lifecycle transitions + creation also fan out to the
      // unified inbox/FCM v1 pipeline (best-effort, deterministic ids make
      // direct-hook + outbox replay idempotent).
      try {
        await this.dispatchRideEventNotifications({
          companyId,
          rideId,
          type,
          payload,
          now,
          env,
          notifications: options.notifications,
        });
      } catch (error: any) {
        this.logger.warn(
          `Ride notification dispatch skipped for ${rideId}: ${error?.message || error}`,
        );
      }
      return { handled: 'outbox_event', detail: { rideId, type } };
    }
    if (kind !== 'delayed_job') {
      if (kind === 'stream_retry') return { handled: 'stream_retry' };
      const error: any = new Error(`Unsupported backbone stream kind '${kind}'`);
      error.code = 'BACKBONE_INVALID_KIND';
      throw error;
    }
    if (type !== 'offer_expiry' && type !== 'waiting_tick' && type !== 'ride_expiry') {
      const error: any = new Error(`Unsupported delayed backbone job '${type}'`);
      error.code = 'BACKBONE_INVALID_JOB_TYPE';
      throw error;
    }
    const dispatch = options.dispatch ?? this.resolveDispatch();
    if (type === 'offer_expiry') {
      if (!dispatch || typeof dispatch.expireDueOffers !== 'function') {
        const error: any = new Error('Ride dispatch service is not available for offer expiry');
        error.code = 'DISPATCH_UNAVAILABLE';
        throw error;
      }
      const result = await dispatch.expireDueOffers({
        companyId,
        rideId,
        now,
        env,
      });
      return {
        handled: 'offer_expiry',
        detail: {
          expiredCount: Number(result?.expiredCount ?? 0),
          rideId,
        },
      };
    }
    // waiting_tick / ride_expiry: run the idempotent company-scoped lifecycle
    // tick so waiting/expiry state is evaluated by the same pure rules as the
    // existing fallback ticker.
    if (!dispatch) {
      const error: any = new Error('Ride dispatch service is not available');
      error.code = 'DISPATCH_UNAVAILABLE';
      throw error;
    }
    if (typeof dispatch.tick === 'function') {
      const result = await dispatch.tick({
        companyId,
        now,
        env,
        limit: 25,
      });
      return {
        handled: type,
        detail: {
          expiredOffersCount: Number(result?.expiredOffersCount ?? 0),
          searchAdvances: Array.isArray(result?.searchAdvances)
            ? result.searchAdvances.length
            : 0,
        },
      };
    }
    if (typeof dispatch.expireDueOffers === 'function') {
      const result = await dispatch.expireDueOffers({
        companyId,
        rideId,
        now,
        env,
      });
      return { handled: type, detail: { expiredCount: Number(result?.expiredCount ?? 0) } };
    }
    const error: any = new Error('Ride dispatch service cannot run lifecycle ticks');
    error.code = 'DISPATCH_UNAVAILABLE';
    throw error;
  }

  async handleEntry(
    partition: string,
    entry: { id: string; fields: Record<string, string> },
    options: {
      now?: Date;
      env?: NodeJS.ProcessEnv;
      dispatch?: any;
      pubsub?: any;
      notifications?: any;
      group?: string;
    } = {},
  ): Promise<RideBackboneEntryOutcome> {
    const backbone = this.backbone;
    const env = options.env ?? process.env;
    const policy = resolveRidesBackbonePolicy(env);
    const group = options.group ?? policy.consumerGroup;
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime())
        ? options.now
        : new Date();
    const fields = entry.fields ?? {};
    const attempts = Math.max(0, Math.trunc(Number(fields.attempts ?? 0) || 0));
    try {
      await this.processDelayedOrOutboxEvent(entry, {
        now,
        env,
        dispatch: options.dispatch,
        pubsub: options.pubsub,
        notifications: options.notifications,
      });
      if (backbone) {
        const acked = await backbone.ackEntry(partition, group, entry.id);
        if (!acked) {
          return {
            outcome: 'error',
            eventId: fields.eventId,
            kind: fields.kind,
            type: fields.type,
            code: 'BACKBONE_ACK_FAILED',
            message: 'Stream entry was processed but could not be acknowledged',
            attempts,
          };
        }
      }
      return {
        outcome: 'ok',
        eventId: fields.eventId,
        kind: fields.kind,
        type: fields.type,
        attempts,
      };
    } catch (error: any) {
      const info = classifyRideBackboneError(error);
      const nextAttempts = attempts + 1;
      if (!backbone) {
        return {
          outcome: 'error',
          eventId: fields.eventId,
          kind: fields.kind,
          type: fields.type,
          code: info.code,
          message: info.message,
          attempts: nextAttempts,
        };
      }
      const shouldDeadLetter = info.permanent || nextAttempts >= policy.retryMaxAttempts;
      if (shouldDeadLetter) {
        const moved = await backbone.moveToDlq(partition, entry, info, {
          env,
          now,
          attempts: nextAttempts,
        });
        if (moved) await backbone.ackEntry(partition, group, entry.id);
        return {
          outcome: moved ? 'dlq' : 'error',
          eventId: fields.eventId,
          kind: fields.kind,
          type: fields.type,
          code: info.code,
          message: info.message,
          attempts: nextAttempts,
        };
      }
      const delayMs = computeRideBackboneRetryDelayMs(nextAttempts, policy);
      const dueAt = new Date(now.getTime() + delayMs);
      const job: RideBackboneDelayedJob = {
        jobId: `retry:${fields.eventId}:${nextAttempts}`,
        kind: 'stream_retry',
        type: 'stream_retry',
        partition,
        companyId: String(fields.companyId ?? 'unknown-company'),
        rideId: String(fields.rideId ?? 'unknown-ride'),
        zoneId: String(fields.zoneId ?? 'unknown-zone'),
        city: String(fields.city ?? 'unknown-city'),
        dueAt: dueAt.toISOString(),
        createdAt: now.toISOString(),
        attempts: nextAttempts,
        payload: {
          event: {
            ...fields,
            attempts: String(nextAttempts),
          },
        },
      };
      const scheduled = await backbone.scheduleDelayedJob(job, { env });
      if (scheduled) {
        await backbone.ackEntry(partition, group, entry.id);
        return {
          outcome: 'retry',
          eventId: fields.eventId,
          kind: fields.kind,
          type: fields.type,
          code: info.code,
          message: info.message,
          attempts: nextAttempts,
          delayedJobId: job.jobId,
        };
      }
      return {
        outcome: 'error',
        eventId: fields.eventId,
        kind: fields.kind,
        type: fields.type,
        code: 'BACKBONE_RETRY_SCHEDULE_FAILED',
        message: info.message,
        attempts: nextAttempts,
      };
    }
  }

  async drainPartition(
    partition: string,
    options: {
      now?: Date;
      env?: NodeJS.ProcessEnv;
      dispatch?: any;
      pubsub?: any;
      notifications?: any;
      group?: string;
      count?: number;
    } = {},
  ): Promise<{
    partition: string;
    drained: number;
    ok: number;
    retried: number;
    dlq: number;
    errors: number;
  }> {
    const out = { partition, drained: 0, ok: 0, retried: 0, dlq: 0, errors: 0 };
    const backbone = this.backbone;
    if (!backbone) return out;
    const env = options.env ?? process.env;
    const policy: RidesBackbonePolicy = resolveRidesBackbonePolicy(env);
    const group = options.group ?? policy.consumerGroup;
    const consumer = policy.consumerName;
    const count = Math.min(
      500,
      Math.max(
        1,
        Math.trunc(Number(options.count ?? policy.drainBatch) || policy.drainBatch),
      ),
    );
    const reclaimed = await backbone.reclaimPendingEntries(partition, {
      group,
      consumer,
      minIdleMs: Math.max(1, policy.workerPollIntervalMs * 5),
      count,
      env,
    });
    const fresh = await backbone.readGroupEntries(partition, {
      group,
      consumer,
      count,
      blockMs: 0,
      env,
    });
    const entries = [...(reclaimed ?? []), ...(fresh ?? [])];
    for (const entry of entries) {
      out.drained += 1;
      const outcome = await this.handleEntry(partition, entry, {
        now: options.now,
        env,
        dispatch: options.dispatch,
        pubsub: options.pubsub,
        notifications: options.notifications,
        group,
      });
      if (outcome.outcome === 'ok') out.ok += 1;
      else if (outcome.outcome === 'retry') out.retried += 1;
      else if (outcome.outcome === 'dlq') out.dlq += 1;
      else out.errors += 1;
    }
    return out;
  }

  async drainAllPartitions(
    options: {
      now?: Date;
      env?: NodeJS.ProcessEnv;
      dispatch?: any;
      pubsub?: any;
      notifications?: any;
      group?: string;
      count?: number;
      partition?: string;
    } = {},
  ): Promise<{
    partitions: number;
    drained: number;
    ok: number;
    retried: number;
    dlq: number;
    errors: number;
  }> {
    const totals = { partitions: 0, drained: 0, ok: 0, retried: 0, dlq: 0, errors: 0 };
    if (!this.backbone) return totals;
    const partitions = options.partition
      ? [String(options.partition)]
      : await this.backbone.listPartitions();
    for (const partition of partitions) {
      const result = await this.drainPartition(partition, options);
      totals.partitions += 1;
      totals.drained += result.drained;
      totals.ok += result.ok;
      totals.retried += result.retried;
      totals.dlq += result.dlq;
      totals.errors += result.errors;
    }
    return totals;
  }

  async runOnce(
    options: {
      now?: Date;
      env?: NodeJS.ProcessEnv;
      dispatch?: any;
      pubsub?: any;
      notifications?: any;
      skipRelay?: boolean;
      skipPromote?: boolean;
      partition?: string;
    } = {},
  ): Promise<RideBackboneRunSummary> {
    const env = options.env ?? process.env;
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime())
        ? options.now
        : new Date();
    const summary: RideBackboneRunSummary = {
      ran: false,
      now: now.toISOString(),
      partitions: 0,
      drained: 0,
      processed: 0,
      ok: 0,
      retried: 0,
      dlq: 0,
      errors: 0,
    };
    if (!this.backbone || !this.backbone.isReady() || this.running) return summary;
    this.running = true;
    try {
      summary.ran = true;
      if (!options.skipRelay) {
        const relay = await this.backbone.relayRideOutbox({ now, env });
        summary.relay = {
          scannedRides: relay.scannedRides,
          published: relay.published,
          skipped: relay.skipped,
        };
      }
      if (!options.skipPromote) {
        const promote = await this.backbone.promoteDelayedJobs({ now, env });
        summary.promote = {
          partitions: promote.partitions,
          promoted: promote.promoted,
          streamRetries: promote.streamRetries,
        };
      }
      const drained = await this.drainAllPartitions({
        now,
        env,
        dispatch: options.dispatch,
        pubsub: options.pubsub,
        notifications: options.notifications,
        partition: options.partition,
      });
      summary.partitions = drained.partitions;
      summary.drained = drained.drained;
      summary.processed = drained.drained;
      summary.ok = drained.ok;
      summary.retried = drained.retried;
      summary.dlq = drained.dlq;
      summary.errors = drained.errors;
      this.lastSummary = summary;
      return summary;
    } catch (error: any) {
      summary.errors += 1;
      this.logger.warn(`Rides backbone worker run failed: ${error?.message || error}`);
      this.lastSummary = summary;
      return summary;
    } finally {
      this.running = false;
    }
  }
}

export { RIDE_BACKBONE_KEYS, buildRideBackboneStreamEvent };
