import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { MilestoneEngineService } from './milestone-engine.service';
import {
  MILESTONE_OUTBOX_MAX_ATTEMPTS,
  outboxBackoffMs,
} from './milestone-engine.rules';
import { MilestoneOutbox, type MilestoneOutboxDocument } from './schemas/milestone-outbox.schema';

export interface MilestoneOutboxBatchResult {
  claimed: number;
  processed: number;
  failed: number;
  deadLettered: number;
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function errorMessage(error: any): string {
  return String(error?.message ?? error ?? 'unknown error').slice(0, 500);
}

/**
 * Durable outbox worker for the captain milestone engine (Phase 3).
 *
 * Claims pending/failed rows with an atomic findOneAndUpdate, runs the
 * idempotent MilestoneEngineService, retries failures with exponential backoff
 * and dead-letters after `MILESTONE_OUTBOX_MAX_ATTEMPTS`. Polls on an unref'd
 * interval (default 10s) so the Nest process exits cleanly in tests.
 */
@Injectable()
export class MilestoneOutboxWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MilestoneOutboxWorkerService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    @InjectModel(MilestoneOutbox.name)
    private readonly outbox: Model<MilestoneOutboxDocument>,
    private readonly engine: MilestoneEngineService,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
  ) {}

  onModuleInit(): void {
    if (this.timer) return;
    const raw = Number(process.env.REWARDS_WORKER_POLL_MS);
    const intervalMs = Number.isFinite(raw) && raw >= 1000 ? Math.floor(raw) : 10_000;
    this.timer = setInterval(() => {
      void this.processBatch(50, new Date()).catch((error: any) => {
        this.logger.warn(`milestone outbox poll failed: ${error?.message || error}`);
      });
    }, intervalMs);
    (this.timer as any).unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async recoverStaleProcessing(now: Date): Promise<number> {
    const staleCutoff = new Date(now.getTime() - 5 * 60_000);
    const result: any = await this.outbox.updateMany(
      { status: 'processing', updatedAt: { $lt: staleCutoff } },
      {
        $set: {
          status: 'failed',
          nextAttemptAt: now,
          lastError: 'Worker lease expired; requeued',
        },
      },
    );
    return Number(result?.modifiedCount ?? result?.nModified ?? 0) || 0;
  }

  private async claimNext(now: Date): Promise<any | null> {
    const candidates: any[] = await this.outbox
      .find({
        $or: [{ status: 'pending' }, { status: 'failed' }],
        nextAttemptAt: { $lte: now },
      })
      .sort({ nextAttemptAt: 1, createdAt: 1 })
      .limit(5)
      .lean();
    for (const candidate of Array.isArray(candidates) ? candidates : []) {
      const attempts = Number(candidate?.attempts ?? 0);
      const claimed: any = await this.outbox.findOneAndUpdate(
        {
          _id: candidate._id,
          eventId: candidate.eventId,
          status: candidate.status,
          attempts,
        },
        {
          $set: { status: 'processing' },
          $inc: { attempts: 1 },
        },
        { new: true },
      );
      if (claimed) return plain(claimed);
    }
    return null;
  }

  /** Claim and process up to `limit` due outbox events. Safe to call repeatedly. */
  async processBatch(
    limit: number = 50,
    nowInput: Date = new Date(),
  ): Promise<MilestoneOutboxBatchResult> {
    if (this.running) {
      return { claimed: 0, processed: 0, failed: 0, deadLettered: 0 };
    }
    this.running = true;
    const now = nowInput instanceof Date && Number.isFinite(nowInput.getTime())
      ? nowInput
      : new Date();
    const max = Math.max(1, Math.min(500, Math.floor(Number(limit) || 50)));
    const result: MilestoneOutboxBatchResult = {
      claimed: 0,
      processed: 0,
      failed: 0,
      deadLettered: 0,
    };
    try {
      await this.recoverStaleProcessing(now);
      for (let i = 0; i < max; i += 1) {
        const event = await this.claimNext(now);
        if (!event) break;
        result.claimed += 1;
        const eventType = String(event.type ?? 'unknown');
        try {
          await this.engine.processEvent(
            {
              eventId: String(event.eventId),
              companyId: String(event.companyId),
              type: String(event.type),
              payload: event.payload && typeof event.payload === 'object' ? event.payload : {},
              attempts: Number(event.attempts ?? 0),
              createdAt: event.createdAt,
            },
            { now },
          );
          await this.outbox.updateOne(
            { eventId: event.eventId, status: 'processing' },
            {
              $set: {
                status: 'processed',
                processedAt: now,
                updatedAt: now,
              },
              $unset: { lastError: 1 },
            },
          );
          result.processed += 1;
          this.deliveryMetrics?.inc('rewards_outbox_events_total', {
            result: 'processed',
            type: eventType,
          });
        } catch (error) {
          const attempts = Math.max(1, Number(event.attempts ?? 1) || 1);
          const message = errorMessage(error);
          this.deliveryMetrics?.inc('rewards_grant_failures_total', { type: eventType });
          if (attempts >= MILESTONE_OUTBOX_MAX_ATTEMPTS) {
            await this.outbox.updateOne(
              { eventId: event.eventId, status: 'processing' },
              {
                $set: {
                  status: 'dead_letter',
                  lastError: message,
                  updatedAt: now,
                },
              },
            );
            result.deadLettered += 1;
            this.deliveryMetrics?.inc('rewards_outbox_events_total', {
              result: 'dead_letter',
              type: eventType,
            });
            this.logger.warn(
              `milestone outbox event ${event.eventId} dead-lettered after ${attempts} attempt(s): ${message}`,
            );
          } else {
            const nextAttemptAt = new Date(now.getTime() + outboxBackoffMs(attempts));
            await this.outbox.updateOne(
              { eventId: event.eventId, status: 'processing' },
              {
                $set: {
                  status: 'failed',
                  nextAttemptAt,
                  lastError: message,
                  updatedAt: now,
                },
              },
            );
            result.failed += 1;
            this.deliveryMetrics?.inc('rewards_outbox_events_total', {
              result: 'retry',
              type: eventType,
            });
          }
        }
      }
      await this.updateLagMetric(now);
      return result;
    } finally {
      this.running = false;
    }
  }

  /** Outbox lag = age of the oldest pending/failed event (gauge for alerts). */
  private async updateLagMetric(now: Date): Promise<void> {
    const metrics: any = this.deliveryMetrics;
    if (!metrics || typeof metrics.setGauge !== 'function') return;
    try {
      const filter = { status: { $in: ['pending', 'failed'] } };
      const oldest: any = await this.outbox.findOne(filter).sort({ createdAt: 1 }).lean();
      if (!oldest) {
        metrics.setGauge('rewards_outbox_lag_ms', 0);
        metrics.setGauge('rewards_outbox_pending_events', 0);
        return;
      }
      const created = oldest.createdAt ? new Date(oldest.createdAt).getTime() : NaN;
      const lagMs = Number.isFinite(created) ? Math.max(0, now.getTime() - created) : 0;
      metrics.setGauge('rewards_outbox_lag_ms', lagMs);
      if (typeof this.outbox.countDocuments === 'function') {
        metrics.setGauge('rewards_outbox_pending_events', await this.outbox.countDocuments(filter));
      }
    } catch {
      /* lag metric is best-effort */
    }
  }
}
