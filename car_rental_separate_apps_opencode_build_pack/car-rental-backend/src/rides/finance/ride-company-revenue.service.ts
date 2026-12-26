import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHash } from 'crypto';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { createDoc, findManyLean, findOneLean, normalizeNow } from '../rides/ride-store.utils';
import {
  RideCompanyRevenueEntry,
  type RideCompanyRevenueEntryDocument,
} from './schemas/ride-company-revenue-entry.schema';

/**
 * Company/platform revenue ledger (explicit accounting for the company share
 * of `split_70_30` and `online_100` bookings).
 *
 * Each completed ride with a booking payment mode gets exactly one immutable
 * row (idempotent by deterministic revenueId + unique rideId):
 *   - companyCollectPaise: online company share collected from the rider
 *   - companyRetainedPaise: commission + platform fee + tax kept by the company
 *   - pilotWalletCreditPaise: excess credited to the pilot's Kwiqdo Wallet
 *   - collectionStatus: `collected_online` (online/company_qr) or `dues_accrued`
 *     (cash rail: pilot collected the full fare and owes the company share)
 *
 * Reads are tenant-scoped admin queries over the `ride_company_revenue_entries`
 * collection. This is separate from the pilot mobility ledger.
 */

export const RIDE_COMPANY_REVENUE_INVALID = 'RIDE_COMPANY_REVENUE_INVALID';

export function deterministicCompanyRevenueId(input: {
  companyId: string;
  rideId: string;
}): string {
  const digest = createHash('sha256')
    .update(`${input.companyId}|${input.rideId}`)
    .digest('hex')
    .slice(0, 24);
  return `crev_${digest}`;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function nonNegInt(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : 0;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

@Injectable()
export class RideCompanyRevenueService {
  constructor(
    @InjectModel(RideCompanyRevenueEntry.name)
    private readonly entries: Model<RideCompanyRevenueEntryDocument>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  toRevenueDto(row: any): Record<string, any> | null {
    if (!row) return null;
    return {
      revenueId: String(row.revenueId ?? ''),
      rideId: String(row.rideId ?? ''),
      riderId: String(row.riderId ?? ''),
      currency: String(row.currency ?? 'INR'),
      bookingPaymentMode: String(row.bookingPaymentMode ?? ''),
      ...(row.paymentMode ? { paymentMode: String(row.paymentMode) } : {}),
      ...(row.paymentStatus ? { paymentStatus: String(row.paymentStatus) } : {}),
      collectionStatus: String(row.collectionStatus ?? 'collected_online'),
      companyShareStatus: String(row.companyShareStatus ?? 'pending'),
      totalChargePaise: nonNegInt(row.totalChargePaise),
      commissionBasePaise: nonNegInt(row.commissionBasePaise),
      commissionPaise: nonNegInt(row.commissionPaise),
      platformFeePaise: nonNegInt(row.platformFeePaise),
      taxPaise: nonNegInt(row.taxPaise),
      companyCollectPaise: nonNegInt(row.companyCollectPaise),
      companyRetainedPaise: nonNegInt(row.companyRetainedPaise),
      pilotDirectPaise: nonNegInt(row.pilotDirectPaise),
      pilotWalletCreditPaise: nonNegInt(row.pilotWalletCreditPaise),
      recordedAt: iso(row.recordedAt) ?? new Date(0).toISOString(),
      ...(row.createdBy ? { createdBy: String(row.createdBy) } : {}),
    };
  }

  /**
   * Record the company revenue row for a completed ride's immutable financial
   * snapshot. Idempotent per ride: replays (webhook/retry/concurrent
   * confirmation) return the original row with `replayed: true`. Legacy rides
   * without `bookingPaymentMode` are skipped (`entry: null`).
   */
  async recordRideRevenue(
    financial: Record<string, any>,
    options: { now?: Date; actorId?: string } = {},
  ): Promise<{ entry: any | null; replayed: boolean; skipped?: boolean }> {
    if (!financial || typeof financial !== 'object') {
      throw new BadRequestException({
        code: RIDE_COMPANY_REVENUE_INVALID,
        message: 'financial snapshot is required',
      });
    }
    const bookingPaymentMode = clean(financial.bookingPaymentMode).toLowerCase();
    if (bookingPaymentMode !== 'split_70_30' && bookingPaymentMode !== 'online_100') {
      return { entry: null, replayed: false, skipped: true };
    }
    const companyId = clean(financial.companyId);
    const rideId = clean(financial.rideId);
    const riderId = clean(financial.riderId);
    if (!companyId || !rideId || !riderId) {
      throw new BadRequestException({
        code: RIDE_COMPANY_REVENUE_INVALID,
        message: 'companyId, rideId and riderId are required to record company revenue',
      });
    }
    const existing = await findOneLean(this.entries, { rideId });
    if (existing) return { entry: existing, replayed: true };

    const now = normalizeNow(options.now ?? financial.paidAt ?? financial.completedAt);
    const totalChargePaise = nonNegInt(financial.totalChargePaise);
    const commissionBasePaise = nonNegInt(financial.commissionBasePaise);
    const commissionPaise = nonNegInt(financial.commissionPaise);
    const platformFeePaise = nonNegInt(financial.platformFeeChargePaise);
    const taxPaise = nonNegInt(financial.taxPaise);
    const companyCollectPaise = nonNegInt(financial.companyCollectPaise);
    const pilotDirectPaise = nonNegInt(financial.pilotDirectPaise);
    const pilotWalletCreditPaise = nonNegInt(financial.pilotWalletCreditPaise);
    const companyRetainedPaise = Math.max(
      0,
      Math.trunc(
        Number(
          financial.companyRetainedPaise ??
            Math.max(0, companyCollectPaise - pilotWalletCreditPaise),
        ) || 0,
      ),
    );
    const paymentMode = clean(financial.paymentMode).toLowerCase();
    const paymentStatus = clean(financial.paymentStatus).toLowerCase();
    const collectionStatus =
      paymentMode === 'cash' ? 'dues_accrued' : 'collected_online';
    const companyShareStatus =
      paymentStatus === 'paid' || financial.companyShareStatus === 'confirmed'
        ? 'confirmed'
        : 'pending';
    const revenueId = deterministicCompanyRevenueId({ companyId, rideId });
    const doc: Record<string, any> = {
      revenueId,
      rideId,
      companyId,
      riderId,
      bookingPaymentMode,
      ...(paymentMode ? { paymentMode } : {}),
      ...(paymentStatus ? { paymentStatus } : {}),
      collectionStatus,
      companyShareStatus,
      currency: 'INR',
      totalChargePaise,
      commissionBasePaise,
      commissionPaise,
      platformFeePaise,
      taxPaise,
      companyCollectPaise,
      companyRetainedPaise,
      pilotDirectPaise,
      pilotWalletCreditPaise,
      recordedAt: now,
      ...(options.actorId ? { createdBy: clean(options.actorId) } : {}),
    };
    try {
      const created = await createDoc(this.entries, doc);
      if (this.audit) {
        await this.audit
          .write({
            companyId,
            actorId: options.actorId ?? 'company_revenue_service',
            action: 'rides.company_revenue.recorded',
            entity: 'rides.companyRevenueEntry',
            entityId: revenueId,
            after: {
              revenueId,
              rideId,
              riderId,
              bookingPaymentMode,
              companyCollectPaise,
              companyRetainedPaise,
              pilotWalletCreditPaise,
              collectionStatus,
            },
          })
          .catch(() => undefined);
      }
      return { entry: created, replayed: false };
    } catch (error: any) {
      if (error?.code === 11000 || error?.code === 11001 || error?.keyPattern) {
        const raced =
          (await findOneLean(this.entries, { rideId })) ??
          (await findOneLean(this.entries, { revenueId }));
        if (raced) return { entry: raced, replayed: true };
      }
      throw error;
    }
  }

  private adminCompanyId(user: AuthUser | Record<string, any>): string {
    const companyId = clean((user as any)?.companyId);
    if (!companyId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    }
    return companyId;
  }

  private dateRangeFilter(query: Record<string, any>): Record<string, any> {
    const from = query?.from ? new Date(String(query.from)) : null;
    const to = query?.to ? new Date(String(query.to)) : null;
    if (from && !Number.isFinite(from.getTime())) {
      throw new BadRequestException({
        code: RIDE_COMPANY_REVENUE_INVALID,
        message: 'from must be a valid date',
      });
    }
    if (to && !Number.isFinite(to.getTime())) {
      throw new BadRequestException({
        code: RIDE_COMPANY_REVENUE_INVALID,
        message: 'to must be a valid date',
      });
    }
    if (!from && !to) return {};
    return {
      recordedAt: {
        ...(from ? { $gte: from } : {}),
        ...(to ? { $lte: to } : {}),
      },
    };
  }

  private summarize(rows: any[]): Record<string, any> {
    const totals = {
      totalChargePaise: 0,
      commissionPaise: 0,
      platformFeePaise: 0,
      taxPaise: 0,
      companyCollectPaise: 0,
      companyRetainedPaise: 0,
      pilotDirectPaise: 0,
      pilotWalletCreditPaise: 0,
      collectedOnlinePaise: 0,
      duesAccruedPaise: 0,
      splitCount: 0,
      online100Count: 0,
    };
    for (const row of rows) {
      totals.totalChargePaise += nonNegInt(row.totalChargePaise);
      totals.commissionPaise += nonNegInt(row.commissionPaise);
      totals.platformFeePaise += nonNegInt(row.platformFeePaise);
      totals.taxPaise += nonNegInt(row.taxPaise);
      totals.companyCollectPaise += nonNegInt(row.companyCollectPaise);
      totals.companyRetainedPaise += nonNegInt(row.companyRetainedPaise);
      totals.pilotDirectPaise += nonNegInt(row.pilotDirectPaise);
      totals.pilotWalletCreditPaise += nonNegInt(row.pilotWalletCreditPaise);
      if (row.collectionStatus === 'dues_accrued') {
        totals.duesAccruedPaise += nonNegInt(row.companyRetainedPaise);
      } else {
        totals.collectedOnlinePaise += nonNegInt(row.companyRetainedPaise);
      }
      if (row.bookingPaymentMode === 'online_100') totals.online100Count += 1;
      else totals.splitCount += 1;
    }
    return { entryCount: rows.length, totals };
  }

  /** Tenant-scoped company revenue listing + period summary (admin). */
  async listRevenue(
    user: AuthUser | Record<string, any>,
    query: { from?: string; to?: string; page?: number; limit?: number; riderId?: string } = {},
  ): Promise<Record<string, any>> {
    const companyId = this.adminCompanyId(user);
    const dateFilter = this.dateRangeFilter(query ?? {});
    const filter: Record<string, any> = { companyId, ...dateFilter };
    if (clean(query?.riderId)) filter.riderId = clean(query.riderId);
    const page = Math.max(1, Math.trunc(Number(query?.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(query?.limit) || 50)));
    const [rows, allRows] = await Promise.all([
      findManyLean(this.entries, filter, undefined, {
        sort: { recordedAt: -1 },
        skip: (page - 1) * limit,
        limit,
      }),
      findManyLean(this.entries, filter, undefined, { sort: { recordedAt: -1 } }),
    ]);
    return {
      companyId,
      currency: 'INR',
      page,
      limit,
      items: rows.map((row: any) => this.toRevenueDto(row)),
      summary: this.summarize(allRows),
    };
  }

  /** Company revenue summary only (admin). */
  async getRevenueSummary(
    user: AuthUser | Record<string, any>,
    query: { from?: string; to?: string; riderId?: string } = {},
  ): Promise<Record<string, any>> {
    const companyId = this.adminCompanyId(user);
    const filter: Record<string, any> = { companyId, ...this.dateRangeFilter(query ?? {}) };
    if (clean(query?.riderId)) filter.riderId = clean(query.riderId);
    const rows = await findManyLean(this.entries, filter);
    return { companyId, currency: 'INR', ...this.summarize(rows) };
  }

  /** Single ride company revenue row (admin, tenant-scoped). */
  async getEntryForCompany(
    user: AuthUser | Record<string, any>,
    rideIdInput: string,
  ): Promise<Record<string, any>> {
    const companyId = this.adminCompanyId(user);
    const rideId = clean(rideIdInput);
    if (!rideId) {
      throw new BadRequestException({
        code: RIDE_COMPANY_REVENUE_INVALID,
        message: 'rideId is required',
      });
    }
    const row = await findOneLean(this.entries, { companyId, rideId });
    if (!row) {
      throw new NotFoundException({
        code: 'RIDE_COMPANY_REVENUE_NOT_FOUND',
        message: 'No company revenue entry recorded for this ride',
        rideId,
      });
    }
    return { companyId, ...this.toRevenueDto(row) } as Record<string, any>;
  }
}
