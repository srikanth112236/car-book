import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Job, Queue, Worker } from 'bullmq';
import { RedisService } from '../../redis/redis.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import { TasksService } from '../../notifications/tasks.service';
import { SaasTenantBillingService } from '../../saas-billing/saas-tenant-billing.service';
import { BookingsService } from '../../bookings/bookings.service';
import { SuperadminService } from '../../superadmin/superadmin.service';
import { WebPushService } from '../../push/web-push.service';
import { MAINTENANCE_JOBS, missingMaintenanceJobs } from '../scheduler/maintenance-jobs';

export const MAINTENANCE_QUEUE = 'car-rental-maintenance';

function flag(name: string, fallback = false): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).toLowerCase());
}

/**
 * Production job path.
 *
 * BullMQ repeatable jobs replace the in-process scheduler when Redis is
 * available. Workers are safe to run on every instance: BullMQ hands each job
 * to one worker. Notifications are enqueued as individual jobs so a restart
 * cannot lose them and two instances cannot deliver the same job twice.
 */
@Injectable()
export class QueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name);
  private queue: Queue | null = null;
  private worker: Worker | null = null;
  private lastError: string | null = null;
  private schedulerParity: {
    expected: string[];
    registered: string[];
    missing: string[];
    checkedAt: string;
  } | null = null;
  public enabled = false;

  constructor(
    private readonly redis: RedisService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async onModuleInit() {
    const isProd = String(process.env.NODE_ENV || '').toLowerCase() === 'production';
    const requested = isProd || flag('BULLMQ_ENABLED', false);
    if (!requested) {
      this.logger.log('BullMQ disabled (development fallback scheduler active)');
      return;
    }
    if (!this.redis.ready) {
      this.lastError = 'Redis is not ready';
      this.logger.warn('BullMQ disabled: Redis is not ready');
      return;
    }

    try {
      this.queue = new Queue(MAINTENANCE_QUEUE, {
        connection: this.redis.connectionOptions(),
      });
      this.worker = new Worker(
        MAINTENANCE_QUEUE,
        (job) => this.process(job),
        {
          connection: this.redis.connectionOptions(),
          concurrency: 1,
        },
      );
      this.worker.on('failed', (job, error) => {
        this.logger.warn(`Queue job ${job?.name ?? 'unknown'} failed: ${error.message}`);
      });
      this.worker.on('error', (error) => {
        this.lastError = error.message;
        this.logger.warn(`Queue worker error: ${error.message}`);
      });
      await this.queue.waitUntilReady();
      await this.worker.waitUntilReady();
      await this.registerSchedulers();
      this.enabled = true;
      this.lastError = null;
      this.logger.log(`BullMQ enabled (queue: ${MAINTENANCE_QUEUE})`);
    } catch (error: any) {
      this.lastError = error.message;
      this.logger.warn(`BullMQ disabled: ${error.message}`);
      await this.closeResources();
      return;
    }

    // Startup parity assertion: every registry job must be registered. In
    // strict mode a mismatch fails the boot; otherwise the in-process
    // scheduler runs only the missing jobs.
    const parity = await this.verifySchedulerParity();
    if (parity.missing.length) {
      const message = `Scheduler parity mismatch. Missing BullMQ jobs: ${parity.missing.join(', ')}`;
      this.logger.error(message);
      if (flag('SCHEDULER_PARITY_STRICT', isProd)) {
        await this.closeResources();
        throw new Error(message);
      }
    }
  }

  async verifySchedulerParity() {
    const expected = MAINTENANCE_JOBS.map((job) => job.name);
    if (!this.enabled || !this.queue) {
      this.schedulerParity = {
        expected,
        registered: [],
        missing: expected,
        checkedAt: new Date().toISOString(),
      };
      return this.schedulerParity;
    }
    let registered: string[] = [];
    try {
      const schedulers = await this.queue.getJobSchedulers();
      registered = schedulers
        .map((row: any) =>
          String(
            row.name ||
              row.id ||
              String(row.key || '').split(':').pop() ||
              '',
          ),
        )
        .filter(Boolean);
    } catch (error: any) {
      this.lastError = error.message;
    }
    const missing = missingMaintenanceJobs(registered);
    this.schedulerParity = {
      expected,
      registered,
      missing,
      checkedAt: new Date().toISOString(),
    };
    return this.schedulerParity;
  }

  getSchedulerParity() {
    return this.schedulerParity;
  }

  async onModuleDestroy() {
    await this.closeResources();
  }

  private async closeResources() {
    try {
      await this.worker?.close();
    } catch {
      /* ignore */
    }
    try {
      await this.queue?.close();
    } catch {
      /* ignore */
    }
    this.worker = null;
    this.queue = null;
    this.enabled = false;
  }

  private async registerSchedulers() {
    if (!this.queue) return;
    for (const job of MAINTENANCE_JOBS) {
      await this.queue.upsertJobScheduler(
        job.name,
        { every: job.every },
        {
          name: job.name,
          data: {},
          opts: {
            removeOnComplete: { count: 20 },
            removeOnFail: { count: 100 },
          },
        },
      );
    }
  }

  /** Lazy resolution: NotificationsService imports QueueService, so a static
   *  import here would create a module cycle at class-definition time. */
  private async notifications(): Promise<NotificationsService> {
    const { NotificationsService } = await import('../../notifications/notifications.service');
    return this.moduleRef.get(NotificationsService, { strict: false });
  }

  private async process(job: Job): Promise<Record<string, unknown>> {
    switch (job.name) {
      case 'notification-delivery': {
        const notifications = await this.notifications();
        await notifications.deliverQueued(String(job.data?.id ?? ''));
        return { delivered: true };
      }
      case 'revenue-snapshot': {
        const superadmin = this.moduleRef.get(SuperadminService, { strict: false });
        const snapshot = await superadmin.generateRevenueSnapshot(undefined, 'scheduler');
        return { period: snapshot?.period, generatedAt: snapshot?.generatedAt };
      }
      case 'notification-recovery': {
        const notifications = await this.notifications();
        const count = await notifications.requeuePending();
        return { requeued: count };
      }
      case 'web-push-user': {
        const webPush = this.moduleRef.get(WebPushService, { strict: false });
        return webPush.sendToUser(
          String(job.data?.companyId || ''),
          String(job.data?.userId || ''),
          job.data?.payload || { title: 'Kwiqdo update' },
        );
      }
      case 'tenant-lifecycle': {
        const billing = this.moduleRef.get(SaasTenantBillingService, { strict: false });
        return billing.enforceAllTenantLifecycles();
      }
      case 'no-show': {
        const bookings = this.moduleRef.get(BookingsService, { strict: false });
        return {
          changed: await bookings.markOverdueNoShows(),
          expiredSlots: await bookings.cleanupExpiredAvailabilityReservations(),
        };
      }
      case 'outbox':
      case 'finance-reconcile':
      case 'renewal-tasks':
      case 'recurring-materialize':
      case 'incident-sla':
      case 'abandoned-bookings':
      case 'asset-reconcile':
      case 'pilot-reconcile':
      case 'audit-verify':
      case 'approval-reminders':
      case 'approval-digest':
      case 'notification-retention':
      case 'booking-reminders':
      case 'invoice-overdue':
      case 'subscription-renewals':
      case 'rewards-expiring':
      case 'delivery-rider-reminders':
      case 'delivery-proof-cleanup':
      case 'delivery-dispute-sla':
      case 'delivery-outbox-replay':
      case 'delivery-payout-reconcile':
      case 'delivery-cod-reconcile':
      case 'delivery-kyc-maintenance':
      case 'captain-kyc-cleanup': {
        // Lazy require avoids a module cycle: SchedulerService already injects
        // QueueService. The scheduler owns the job implementations, so both
        // the in-process and durable paths run identical code.
        const { SchedulerService } = require('../scheduler/scheduler.service');
        const scheduler = this.moduleRef.get(SchedulerService, { strict: false });
        await scheduler.runJob(job.name);
        return { ok: true, job: job.name };
      }
      case 'export-job': {
        // Lazy require avoids a module cycle between QueueService and the
        // settings/export job service while keeping one durable worker path.
        const { ExportJobService } = require('../../settings/export-job.service');
        const exports = this.moduleRef.get(ExportJobService, { strict: false });
        return exports.processJob(String(job.data?.id ?? ''));
      }
      case 'document-expiry': {
        const tasks = this.moduleRef.get(TasksService, { strict: false });
        return tasks.runGlobalDocumentExpiry();
      }
      default:
        throw new Error(`Unknown queue job: ${job.name}`);
    }
  }

  async enqueueExportJob(id: string): Promise<boolean> {
    if (!this.enabled || !this.queue) return false;
    try {
      await this.queue.add(
        'export-job',
        { id },
        {
          jobId: `export-${id}`,
          attempts: 3,
          backoff: { type: 'exponential', delay: 3_000 },
          removeOnComplete: { count: 100 },
          removeOnFail: { count: 200 },
        },
      );
      return true;
    } catch (error: any) {
      this.lastError = error.message;
      this.logger.warn(`Could not enqueue export job ${id}: ${error.message}`);
      return false;
    }
  }

  async enqueueNotification(id: string): Promise<boolean> {
    if (!this.enabled || !this.queue) return false;
    // BullMQ rejects ':' in custom job IDs.
    const jobId = `notification-${id}`;
    const existing = await this.queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === 'completed' || state === 'failed') {
        await existing.remove().catch(() => undefined);
      }
    }
    await this.queue.add(
      'notification-delivery',
      { id },
      {
        jobId,
        attempts: 5,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: { count: 500 },
        removeOnFail: { count: 500 },
      },
    );
    return true;
  }

  /** Queue a Web Push fan-out for one user. Falls back to inline delivery. */
  async enqueueWebPush(
    companyId: string,
    userId: string,
    payload: { title: string; body?: string; deepLink?: string; event?: string; tag?: string },
  ): Promise<boolean> {
    if (!this.enabled || !this.queue) return false;
    const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await this.queue.add(
      'web-push-user',
      { companyId, userId, payload },
      {
        jobId: `web-push-${companyId}-${userId}-${nonce}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 3_000 },
        removeOnComplete: { count: 500 },
        removeOnFail: { count: 500 },
      },
    );
    return true;
  }

  async status() {
    if (!this.enabled || !this.queue) {
      return {
        enabled: false,
        redisReady: this.redis.ready,
        queue: MAINTENANCE_QUEUE,
        workerRunning: false,
        parity: this.schedulerParity,
        error: this.lastError,
      };
    }
    const [counts, schedulers] = await Promise.all([
      this.queue.getJobCounts(),
      this.queue.getJobSchedulers(),
    ]);
    return {
      enabled: true,
      redisReady: this.redis.ready,
      queue: MAINTENANCE_QUEUE,
      workerRunning: Boolean(this.worker),
      counts,
      parity: this.schedulerParity,
      schedulers: schedulers.map((scheduler) => ({
        key: scheduler.key,
        name: scheduler.name,
        every: scheduler.every,
        next: scheduler.next,
      })),
      error: this.lastError,
    };
  }
}
