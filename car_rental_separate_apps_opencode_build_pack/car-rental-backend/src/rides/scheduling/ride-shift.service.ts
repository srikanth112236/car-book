import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import { findManyLean, findOneAndUpdateLean, findOneLean, normalizeNow } from '../rides/ride-store.utils';
import { RideFinancial } from '../finance/schemas/ride-financial.schema';
import { Ride } from '../rides/schemas/ride.schema';
import {
  RiderShiftPlan,
  type RiderShiftPlanDocument,
} from './schemas/rider-shift-plan.schema';
import { buildRideShiftSuggestions } from './ride-scheduling.rules';

/**
 * Rider shift planner (P1.3): historical demand/earnings suggestions +
 * persisted weekly online-window plan with optional reminders.
 */

export const RIDE_SHIFT_PLAN_AUDIT_ACTION = 'rider.shift.plan_changed';
export const RIDE_SHIFT_SUGGESTION_WINDOW_DAYS = 28;
export const RIDE_SHIFT_MAX_WINDOWS = 14;

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export interface RideShiftWindowInput {
  dayOfWeek: number;
  startHour: number;
  endHour: number;
  zoneId?: string;
}

export function normalizeRideShiftWindows(raw: unknown): RideShiftWindowInput[] {
  if (!Array.isArray(raw)) {
    throw new BadRequestException({
      code: 'RIDE_SHIFT_INVALID',
      reasonCode: 'INVALID_WINDOWS',
      message: 'windows must be an array',
    });
  }
  if (raw.length > RIDE_SHIFT_MAX_WINDOWS) {
    throw new BadRequestException({
      code: 'RIDE_SHIFT_INVALID',
      reasonCode: 'TOO_MANY_WINDOWS',
      message: `At most ${RIDE_SHIFT_MAX_WINDOWS} shift windows are allowed`,
    });
  }
  const seen = new Set<string>();
  const windows: RideShiftWindowInput[] = [];
  for (const entry of raw) {
    const dayOfWeek = Number((entry as any)?.dayOfWeek);
    const startHour = Number((entry as any)?.startHour);
    const endHour = Number((entry as any)?.endHour);
    if (
      !Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6 ||
      !Number.isInteger(startHour) || startHour < 0 || startHour > 23 ||
      !Number.isInteger(endHour) || endHour < 1 || endHour > 24 ||
      endHour <= startHour
    ) {
      throw new BadRequestException({
        code: 'RIDE_SHIFT_INVALID',
        reasonCode: 'INVALID_WINDOW',
        message: 'Each window needs dayOfWeek 0..6 and startHour < endHour within 0..24',
      });
    }
    const zoneId = clean((entry as any)?.zoneId).slice(0, 120) || undefined;
    const key = `${dayOfWeek}:${startHour}:${endHour}:${zoneId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    windows.push({ dayOfWeek, startHour, endHour, ...(zoneId ? { zoneId } : {}) });
  }
  return windows;
}

@Injectable()
export class RideShiftService {
  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<any>,
    @InjectModel(RideFinancial.name) private readonly financials: Model<any>,
    @InjectModel(RiderShiftPlan.name)
    private readonly plans: Model<RiderShiftPlanDocument>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort */
    }
  }

  private identity(rider: RideRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = clean((rider as any)?.companyId);
    const riderId = clean((rider as any)?.riderId);
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    return { companyId, riderId };
  }

  toPlanDto(row: any, riderId: string): Record<string, any> {
    if (!row) {
      return { riderId, windows: [], remindersEnabled: false };
    }
    return {
      riderId: String(row.riderId ?? riderId),
      windows: Array.isArray(row.windows) ? row.windows.map((w: any) => ({ ...w })) : [],
      remindersEnabled: row.remindersEnabled === true,
      ...(iso(row.lastReminderAt) ? { lastReminderAt: iso(row.lastReminderAt) } : {}),
      ...(iso(row.updatedAt) ? { updatedAt: iso(row.updatedAt) } : {}),
    };
  }

  /** GET /rider/rides/shift/suggestions — ranked IST demand windows (28d history). */
  async getSuggestions(
    rider: RideRiderPrincipal,
    options: { now?: Date; limit?: number } = {},
  ): Promise<Record<string, any>> {
    const { companyId } = this.identity(rider);
    const now = normalizeNow(options.now);
    const from = new Date(now.getTime() - RIDE_SHIFT_SUGGESTION_WINDOW_DAYS * 86_400_000);
    const [demandRows, earningRows] = await Promise.all([
      findManyLean(
        this.rides,
        {
          companyId,
          createdAt: { $gte: from },
          status: { $nin: ['cancelled_by_customer', 'cancelled_by_driver', 'expired', 'refunded', 'scheduled'] },
        },
        undefined,
        { limit: 20_000 },
      ),
      findManyLean(
        this.financials,
        { companyId, completedAt: { $gte: from } },
        undefined,
        { limit: 20_000 },
      ),
    ]);
    const suggestions = buildRideShiftSuggestions({
      demandAts: demandRows.map((row: any) => row.createdAt).filter(Boolean),
      earnings: earningRows.map((row: any) => ({
        completedAt: row.completedAt,
        riderFareNetPaise: row.riderFareNetPaise,
      })),
      limit: options.limit,
    });
    return {
      generatedAt: now.toISOString(),
      windowDays: RIDE_SHIFT_SUGGESTION_WINDOW_DAYS,
      suggestions,
    };
  }

  /** GET /rider/rides/shift/plan */
  async getPlan(rider: RideRiderPrincipal): Promise<Record<string, any>> {
    const { companyId, riderId } = this.identity(rider);
    const row = await findOneLean(this.plans, { companyId, riderId });
    return this.toPlanDto(row, riderId);
  }

  /** PUT /rider/rides/shift/plan — upsert weekly windows + reminder toggle. */
  async upsertPlan(
    rider: RideRiderPrincipal,
    dto: { windows?: unknown; remindersEnabled?: boolean } | Record<string, any>,
    options: { now?: Date } = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.identity(rider);
    const now = normalizeNow(options.now);
    const windows = normalizeRideShiftWindows((dto as any)?.windows ?? []);
    const remindersEnabled = (dto as any)?.remindersEnabled === true;
    const existing = await findOneLean(this.plans, { companyId, riderId });
    const row =
      (await findOneAndUpdateLean(
        this.plans,
        { companyId, riderId },
        {
          $set: { windows, remindersEnabled, updatedAt: now },
          $setOnInsert: { createdAt: now, version: 0 },
          $inc: { version: 1 },
        },
        { upsert: true, new: true },
      )) ?? existing;
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: RIDE_SHIFT_PLAN_AUDIT_ACTION,
      entity: 'rides.riderShiftPlan',
      entityId: riderId,
      before: existing
        ? { windows: existing.windows ?? [], remindersEnabled: existing.remindersEnabled === true }
        : null,
      after: { windows, remindersEnabled },
    });
    return this.toPlanDto(row, riderId);
  }
}
