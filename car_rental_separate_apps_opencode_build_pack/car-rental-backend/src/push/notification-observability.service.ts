import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { PushDevice } from './schemas/push-device.schema';
import {
  NotificationDelivery,
  type NotificationDeliveryDocument,
} from './schemas/notification-delivery.schema';
import {
  buildNotificationRolloutStatus,
  evaluateNotificationObservability,
  renderNotificationPrometheus,
  resolveNotificationObservabilityPolicy,
  sanitizeNotificationDelivery,
  summarizePushDevices,
  type NotificationDeliveryRecord,
  type NotificationObservabilitySnapshot,
  type NotificationRolloutStatus,
} from './notification-observability.rules';

const MAX_DEVICE_ROWS = 50_000;
const MAX_DELIVERY_PAGE_LIMIT = 200;

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  const parsed = new Date(String(value));
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function invalidQuery(message: string): BadRequestException {
  return new BadRequestException({
    code: 'NOTIFICATION_OPS_INVALID_QUERY',
    message,
  });
}

/**
 * Query Mongo/Mongoose models and raw collections with bounded sort/skip/limit.
 * Read-only and tolerant of both Mongoose Query (`lean`) and native cursors
 * (`toArray`) so the ops report CLI can share this service.
 */
async function queryRows(
  model: any,
  filter: Record<string, any>,
  options: { sort?: Record<string, any>; limit?: number; skip?: number } = {},
): Promise<any[]> {
  if (!model || typeof model.find !== 'function') return [];
  let query = model.find(filter);
  if (!query || typeof query !== 'object') return [];
  if (options.sort && typeof query.sort === 'function') query = query.sort(options.sort);
  if (options.skip && typeof query.skip === 'function') query = query.skip(options.skip);
  if (options.limit && typeof query.limit === 'function') query = query.limit(options.limit);
  let rows: any;
  if (typeof query.toArray === 'function') {
    rows = await query.toArray();
  } else if (typeof query.lean === 'function') {
    rows = await query.lean();
  } else {
    rows = await query;
  }
  return Array.isArray(rows) ? rows : rows ? [rows] : [];
}

async function countRows(model: any, filter: Record<string, any>): Promise<number> {
  if (model && typeof model.countDocuments === 'function') {
    try {
      const count = Number(await model.countDocuments(filter));
      if (Number.isFinite(count) && count >= 0) return Math.floor(count);
    } catch {
      /* fall back to bounded scan for test/in-memory models */
    }
  }
  try {
    const rows = await queryRows(model, filter);
    return rows.length;
  } catch {
    return 0;
  }
}

export interface NotificationHealthOptions {
  companyId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  windowMinutes?: number | string;
  refresh?: boolean;
}

export interface NotificationDeliveryQuery {
  companyId?: string;
  event?: string;
  audience?: string;
  channel?: string;
  status?: string;
  notificationId?: string;
  principalId?: string;
  deviceId?: string;
  provider?: string;
  since?: string | Date;
  until?: string | Date;
  page?: number | string;
  limit?: number | string;
}

export interface NotificationDeliveryListResult {
  generatedAt: string;
  items: Array<Record<string, any>>;
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
  filters: Record<string, any>;
}

export interface NotificationRolloutOptions {
  companyId?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Phase 6 notification observability + admin ops read service.
 *
 * Read-only aggregation over `notification_deliveries` (delivery health by
 * event/channel/audience, recent sanitized failures, alerts + runbooks),
 * paginated delivery triage search, and rollout diagnostics (flags, FCM
 * readiness without secrets, scheduler status, push-device coverage).
 */
@Injectable()
export class NotificationObservabilityService {
  private readonly logger = new Logger(NotificationObservabilityService.name);
  private readonly cache = new Map<
    string,
    { atMs: number; result: NotificationObservabilitySnapshot }
  >();

  constructor(
    @InjectModel(NotificationDelivery.name)
    private readonly deliveries: Model<NotificationDeliveryDocument>,
    @Optional()
    @InjectModel(PushDevice.name)
    private readonly devices?: Model<PushDevice>,
  ) {}

  private windowFor(
    policy: ReturnType<typeof resolveNotificationObservabilityPolicy>,
    windowMinutesInput: unknown,
  ): number {
    const parsed = Number(windowMinutesInput);
    if (windowMinutesInput !== undefined && windowMinutesInput !== null && String(windowMinutesInput).trim() !== '' && Number.isFinite(parsed)) {
      return clampInt(parsed, policy.windowMinutes, 5, 1440);
    }
    return policy.windowMinutes;
  }

  private unavailableSnapshot(input: {
    companyId?: string;
    now: Date;
    env?: NodeJS.ProcessEnv;
    windowMinutes: number;
    reason: string;
  }): NotificationObservabilitySnapshot {
    return evaluateNotificationObservability({
      companyId: input.companyId,
      rows: [],
      now: input.now,
      env: input.env,
      windowMinutes: input.windowMinutes,
      available: false,
      unavailableReason: input.reason,
    });
  }

  async getHealth(
    options: NotificationHealthOptions = {},
  ): Promise<NotificationObservabilitySnapshot> {
    const env = options.env ?? process.env;
    const policy = resolveNotificationObservabilityPolicy(env);
    const companyId = clean(options.companyId) || undefined;
    const windowMinutes = this.windowFor(policy, options.windowMinutes);
    const useCache = options.now === undefined && options.refresh !== true && policy.cacheMs > 0;
    const cacheKey = [
      companyId || '*',
      windowMinutes,
      policy.minSamples,
      policy.maxRows,
      policy.pushFailureWarn,
      policy.pushFailureCritical,
      policy.providerUnavailableWarn,
      policy.providerUnavailableCritical,
      policy.inboxFailureWarn,
      policy.inboxFailureCritical,
      policy.criticalFailureMax,
    ].join('|');
    if (useCache) {
      const cached = this.cache.get(cacheKey);
      if (cached && Date.now() - cached.atMs < policy.cacheMs) {
        return cached.result;
      }
    }

    const now = asDate(options.now) ?? new Date();
    const from = new Date(now.getTime() - windowMinutes * 60_000);
    const filter: Record<string, any> = {
      createdAt: { $gte: from, $lte: now },
      ...(companyId ? { companyId } : {}),
    };
    try {
      const fetched = await queryRows(this.deliveries, filter, {
        sort: { createdAt: -1 },
        limit: policy.maxRows + 1,
      });
      const truncated = fetched.length > policy.maxRows;
      const rows = (truncated ? fetched.slice(0, policy.maxRows) : fetched) as NotificationDeliveryRecord[];
      const result = evaluateNotificationObservability({
        companyId,
        rows,
        now,
        env,
        windowMinutes,
        truncated,
      });
      if (useCache) {
        this.cache.set(cacheKey, { atMs: Date.now(), result });
        if (this.cache.size > 50) {
          const oldest = [...this.cache.entries()].sort((a, b) => a[1].atMs - b[1].atMs)[0];
          if (oldest) this.cache.delete(oldest[0]);
        }
      }
      return result;
    } catch (error: any) {
      this.logger.warn(
        `notification observability query failed: ${error?.message ?? error}`,
      );
      return this.unavailableSnapshot({
        companyId,
        now,
        env,
        windowMinutes,
        reason: 'delivery_query_failed',
      });
    }
  }

  async getDeliveries(
    query: NotificationDeliveryQuery = {},
  ): Promise<NotificationDeliveryListResult> {
    const filter: Record<string, any> = {};
    const companyId = clean(query?.companyId);
    if (companyId) filter.companyId = companyId;
    const event = clean(query?.event).toLowerCase();
    if (event) filter.event = event;
    const notificationId = clean(query?.notificationId);
    if (notificationId) filter.notificationId = notificationId;
    const principalId = clean(query?.principalId);
    if (principalId) filter.principalId = principalId;
    const deviceId = clean(query?.deviceId);
    if (deviceId) filter.deviceId = deviceId;
    const provider = clean(query?.provider);
    if (provider) filter.provider = provider;

    const audience = clean(query?.audience).toLowerCase();
    if (audience) {
      if (audience !== 'customer' && audience !== 'captain') {
        throw invalidQuery('audience must be customer or captain');
      }
      filter.audience = audience;
    }
    const channel = clean(query?.channel).toLowerCase();
    if (channel) {
      if (!['push', 'inbox', 'sms'].includes(channel)) {
        throw invalidQuery('channel must be push, inbox or sms');
      }
      filter.channel = channel;
    }
    const status = clean(query?.status).toLowerCase();
    if (status) {
      if (!['sent', 'skipped', 'failed', 'dead'].includes(status)) {
        throw invalidQuery('status must be sent, skipped, failed or dead');
      }
      filter.status = status;
    }

    const since = query?.since ? asDate(query.since) : null;
    const until = query?.until ? asDate(query.until) : null;
    if (query?.since && !since) throw invalidQuery('since must be a valid ISO timestamp');
    if (query?.until && !until) throw invalidQuery('until must be a valid ISO timestamp');
    if (since && until && since.getTime() > until.getTime()) {
      throw invalidQuery('since must be earlier than or equal to until');
    }
    if (since || until) {
      filter.createdAt = {
        ...(since ? { $gte: since } : {}),
        ...(until ? { $lte: until } : {}),
      };
    }

    const page = clampInt(query?.page, 1, 1, 100_000);
    const limit = clampInt(query?.limit, 50, 1, MAX_DELIVERY_PAGE_LIMIT);
    let rows: any[] = [];
    let total = 0;
    try {
      [rows, total] = await Promise.all([
        queryRows(this.deliveries, filter, {
          sort: { createdAt: -1 },
          skip: (page - 1) * limit,
          limit,
        }),
        countRows(this.deliveries, filter),
      ]);
    } catch (error: any) {
      this.logger.warn(`notification delivery search failed: ${error?.message ?? error}`);
      rows = [];
      total = 0;
    }

    return {
      generatedAt: new Date().toISOString(),
      items: rows.map((row) => sanitizeNotificationDelivery(row as NotificationDeliveryRecord)),
      total,
      page,
      limit,
      hasMore: page * limit < total,
      filters: {
        ...(companyId ? { companyId } : {}),
        ...(event ? { event } : {}),
        ...(audience ? { audience } : {}),
        ...(channel ? { channel } : {}),
        ...(status ? { status } : {}),
        ...(notificationId ? { notificationId } : {}),
        ...(principalId ? { principalId } : {}),
        ...(deviceId ? { deviceId } : {}),
        ...(provider ? { provider } : {}),
        ...(since ? { since: since.toISOString() } : {}),
        ...(until ? { until: until.toISOString() } : {}),
      },
    };
  }

  async getRollout(
    options: NotificationRolloutOptions = {},
  ): Promise<NotificationRolloutStatus> {
    const companyId = clean(options.companyId) || undefined;
    let devices = null as ReturnType<typeof summarizePushDevices> | null;
    let deviceQueryError: string | undefined;
    if (this.devices) {
      try {
        const deviceFilter = companyId ? { companyId } : {};
        const rows = await queryRows(this.devices, deviceFilter, {
          limit: MAX_DEVICE_ROWS + 1,
        });
        const truncated = rows.length > MAX_DEVICE_ROWS;
        const sliced = truncated ? rows.slice(0, MAX_DEVICE_ROWS) : rows;
        devices = summarizePushDevices(sliced as any[], truncated);
      } catch (error: any) {
        deviceQueryError = 'device_query_failed';
        this.logger.warn(`push device coverage query failed: ${error?.message ?? error}`);
      }
    }
    return buildNotificationRolloutStatus({
      env: options.env ?? process.env,
      companyId: companyId ?? null,
      devices,
      deviceQueryError,
    });
  }

  async renderPrometheus(
    options: NotificationHealthOptions = {},
  ): Promise<string> {
    const snapshot = await this.getHealth(options);
    return renderNotificationPrometheus(snapshot);
  }

  /** Clear the short-lived health cache (tests/ops). */
  invalidateCache(): void {
    this.cache.clear();
  }
}
