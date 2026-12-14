import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Customer, CustomerDocument } from './schemas/customer.schema';
import {
  CustomerHealthSnapshot,
  CustomerHealthSnapshotDocument,
  HealthBand,
} from './schemas/customer-health-snapshot.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { SupportTicket, SupportTicketDocument } from '../superadmin/schemas/support-ticket.schema';
import { CustomerReview, CustomerReviewDocument } from '../portal/schemas/customer-review.schema';
import { CampaignsService } from './campaigns.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess } from '../common/utils/scope.util';
import { ChurnReasonDto, LifecycleCampaignDto, LifecycleSegment } from './dto/customer-success.dto';

export interface HealthFactors {
  recencyDays: number | null;
  completedTrips: number;
  totalBookings: number;
  lifetimeValue: number;
  failedPayments: number;
  openTickets: number;
  avgRating: number | null;
}

const dayKey = (date = new Date()) => date.toISOString().slice(0, 10);
const DAY_MS = 24 * 60 * 60 * 1000;

function daysSince(value?: Date | string | null): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return null;
  return Math.max(0, Math.floor((Date.now() - time) / DAY_MS));
}

/**
 * Pure scoring function so the banding rules are testable without a database.
 * Weights: recency 30, frequency 20, spend 20, payment health 15, support 10,
 * review rating 5.
 */
export function scoreHealth(f: HealthFactors): number {
  let score = 0;
  const r = f.recencyDays;
  score += r == null ? 0 : r <= 30 ? 30 : r <= 60 ? 24 : r <= 90 ? 18 : r <= 180 ? 10 : r <= 365 ? 4 : 0;
  score += f.completedTrips >= 6 ? 20 : f.completedTrips >= 3 ? 15 : f.completedTrips >= 1 ? 8 : 0;
  score +=
    f.lifetimeValue >= 200_000
      ? 20
      : f.lifetimeValue >= 100_000
        ? 16
        : f.lifetimeValue >= 50_000
          ? 12
          : f.lifetimeValue >= 20_000
            ? 8
            : f.lifetimeValue > 0
              ? 4
              : 0;
  score += Math.max(0, 15 - Math.min(15, f.failedPayments * 5));
  score += f.openTickets === 0 ? 10 : f.openTickets === 1 ? 6 : f.openTickets === 2 ? 2 : 0;
  score += f.avgRating == null ? 3 : f.avgRating >= 4.5 ? 5 : f.avgRating >= 3.5 ? 3 : 1;
  return Math.max(0, Math.min(100, Math.round(score)));
}

export function bandFor(score: number, churned = false): HealthBand {
  if (churned) return 'churned';
  if (score >= 75) return 'healthy';
  if (score >= 50) return 'watch';
  return 'at-risk';
}

export function churnCutoff(days = 90): Date {
  return new Date(Date.now() - days * DAY_MS);
}

@Injectable()
export class CustomerSuccessService {
  constructor(
    @InjectModel(Customer.name) private readonly customers: Model<CustomerDocument>,
    @InjectModel(CustomerHealthSnapshot.name)
    private readonly snapshots: Model<CustomerHealthSnapshotDocument>,
    @InjectModel(Booking.name) private readonly bookings: Model<BookingDocument>,
    @InjectModel(Payment.name) private readonly payments: Model<PaymentDocument>,
    @InjectModel(SupportTicket.name) private readonly tickets: Model<SupportTicketDocument>,
    @InjectModel(CustomerReview.name) private readonly reviews: Model<CustomerReviewDocument>,
    private readonly campaigns: CampaignsService,
  ) {}

  /**
   * Recompute the health score for every (or one) customer in a company.
   * Bulk aggregation keeps this safe for the daily scheduler.
   */
  async recomputeCompany(companyId: string, opts: { customerId?: string; limit?: number } = {}) {
    const filter: any = { companyId, status: { $ne: 'deleted' } };
    if (opts.customerId) filter._id = opts.customerId;
    const customers: any[] = await this.customers
      .find(filter)
      .select('_id branchId churnedAt lastCompletedAt lastBookingAt createdAt')
      .limit(Math.min(Math.max(Number(opts.limit) || 5000, 1), 20000))
      .lean();
    if (!customers.length) {
      return { customers: 0, healthy: 0, watch: 0, atRisk: 0, churned: 0, unknown: 0 };
    }

    const ids = customers.map((c) => String(c._id));
    const since = new Date(Date.now() - 180 * DAY_MS);

    const [bookingRows, paymentRows, ticketRows, reviewRows] = await Promise.all([
      this.bookings.aggregate([
        { $match: { companyId, customerId: { $in: ids } } },
        {
          $group: {
            _id: '$customerId',
            total: { $sum: 1 },
            completed: { $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] } },
            spend: {
              $sum: {
                $cond: [
                  { $eq: ['$status', 'Completed'] },
                  { $ifNull: ['$pricingSnapshot.total', 0] },
                  0,
                ],
              },
            },
            lastCompleted: {
              $max: { $cond: [{ $eq: ['$status', 'Completed'] }, '$scheduledAt', null] },
            },
            lastCreated: { $max: '$createdAt' },
          },
        },
      ]),
      this.payments.aggregate([
        { $match: { companyId, status: 'Failed', createdAt: { $gte: since }, customerId: { $in: ids } } },
        { $group: { _id: '$customerId', failed: { $sum: 1 } } },
      ]),
      this.tickets.aggregate([
        {
          $match: {
            companyId,
            customerId: { $in: ids },
            status: { $in: ['open', 'assigned', 'in_progress', 'waiting_on_tenant'] },
          },
        },
        { $group: { _id: '$customerId', open: { $sum: 1 } } },
      ]),
      this.reviews.aggregate([
        { $match: { companyId, customerId: { $in: ids }, status: 'published' } },
        { $group: { _id: '$customerId', avgRating: { $avg: '$rating' } } },
      ]),
    ]);

    const bookingMap = new Map<string, any>(bookingRows.map((r: any) => [String(r._id), r]));
    const paymentMap = new Map<string, any>(paymentRows.map((r: any) => [String(r._id), r]));
    const ticketMap = new Map<string, any>(ticketRows.map((r: any) => [String(r._id), r]));
    const reviewMap = new Map<string, any>(reviewRows.map((r: any) => [String(r._id), r]));

    const stats = { customers: 0, healthy: 0, watch: 0, atRisk: 0, churned: 0, unknown: 0 };
    const updates: any[] = [];
    const snapshotOps: any[] = [];
    const day = dayKey();

    for (const customer of customers) {
      const id = String(customer._id);
      const b = bookingMap.get(id) ?? {};
      const lastActivity = b.lastCompleted ?? b.lastCreated ?? customer.lastCompletedAt ?? customer.lastBookingAt;
      const factors: HealthFactors = {
        recencyDays: daysSince(lastActivity),
        completedTrips: Number(b.completed || 0),
        totalBookings: Number(b.total || 0),
        lifetimeValue: Number(b.spend || 0),
        failedPayments: Number(paymentMap.get(id)?.failed || 0),
        openTickets: Number(ticketMap.get(id)?.open || 0),
        avgRating:
          reviewMap.get(id)?.avgRating == null ? null : Number(reviewMap.get(id)?.avgRating),
      };
      const churned = Boolean(customer.churnedAt);
      const score = churned ? 0 : scoreHealth(factors);
      const band = bandFor(score, churned);
      stats.customers += 1;
      if (band === 'healthy') stats.healthy += 1;
      else if (band === 'watch') stats.watch += 1;
      else if (band === 'at-risk') stats.atRisk += 1;
      else if (band === 'churned') stats.churned += 1;
      else stats.unknown += 1;

      updates.push({
        updateOne: {
          filter: { _id: customer._id },
          update: {
            $set: {
              healthScore: score,
              healthBand: band,
              healthUpdatedAt: new Date(),
              lifetimeValue: factors.lifetimeValue,
              lastCompletedAt: b.lastCompleted ?? customer.lastCompletedAt,
              lastBookingAt: b.lastCreated ?? customer.lastBookingAt,
            },
          },
        },
      });
      snapshotOps.push({
        updateOne: {
          filter: { companyId, customerId: id, day },
          update: { $set: { day, score, band, factors } },
          upsert: true,
        },
      });
    }

    if (updates.length) await this.customers.bulkWrite(updates);
    if (snapshotOps.length) await this.snapshots.bulkWrite(snapshotOps);
    return stats;
  }

  async recomputeCustomer(companyId: string, customerId: string) {
    const stats = await this.recomputeCompany(companyId, { customerId });
    if (!stats.customers) throw new NotFoundException('Customer not found');
    return this.getHealth(companyId, customerId);
  }

  async summary(companyId: string) {
    const rows: any[] = await this.customers.aggregate([
      { $match: { companyId, status: { $ne: 'deleted' } } },
      { $group: { _id: '$healthBand', count: { $sum: 1 } } },
    ]);
    const counts: Record<string, number> = {};
    let total = 0;
    for (const row of rows) {
      counts[String(row._id ?? 'unknown')] = Number(row.count || 0);
      total += Number(row.count || 0);
    }
    return {
      total,
      healthy: counts.healthy || 0,
      watch: counts.watch || 0,
      atRisk: counts['at-risk'] || 0,
      churned: counts.churned || 0,
      unknown: counts.unknown || 0,
      generatedAt: new Date(),
    };
  }

  async list(
    user: AuthUser,
    q: { band?: string; reason?: string; search?: string; page?: any; limit?: any; branchId?: string } = {},
  ) {
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(Math.max(Number(q.limit) || 20, 1), 100);
    const filter: any = { companyId: user.companyId, status: { $ne: 'deleted' } };
    if (q.band && ['healthy', 'watch', 'at-risk', 'churned', 'unknown'].includes(q.band)) {
      filter.healthBand = q.band;
    }
    if (q.reason) filter.churnReason = q.reason;
    if (q.search) {
      const search = String(q.search).trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { name: new RegExp(search, 'i') },
        { phone: new RegExp(search, 'i') },
        { email: new RegExp(search, 'i') },
        { customerNumber: new RegExp(search, 'i') },
      ];
    }
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    const [data, total] = await Promise.all([
      this.customers
        .find(filter)
        .select(
          'customerNumber name phone email city branchId healthScore healthBand healthUpdatedAt lifetimeValue lastCompletedAt lastBookingAt churnReason churnNote churnedAt',
        )
        .sort({ healthScore: 1, lastCompletedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.customers.countDocuments(filter),
    ]);
    return { success: true, data, meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
  }

  async getHealth(companyId: string, customerId: string) {
    const customer: any = await this.customers
      .findOne({ _id: customerId, companyId })
      .select(
        'customerNumber name phone email healthScore healthBand healthUpdatedAt lifetimeValue lastCompletedAt churnReason churnNote churnedAt',
      )
      .lean();
    if (!customer) throw new NotFoundException('Customer not found');
    const history = await this.snapshots
      .find({ companyId, customerId })
      .sort({ day: -1 })
      .limit(30)
      .lean();
    return { customer, history };
  }

  async setChurnReason(user: AuthUser, customerId: string, dto: ChurnReasonDto) {
    const customer: any = await this.customers.findOne({ _id: customerId, companyId: user.companyId });
    if (!customer) throw new NotFoundException('Customer not found');
    assertBranchAccess(user, customer.branchId);
    customer.churnReason = dto.reason;
    customer.churnNote = dto.note ? String(dto.note).slice(0, 500) : undefined;
    customer.churnedAt = new Date();
    await customer.save();
    await this.recomputeCustomer(user.companyId, customerId);
    return { success: true, churnReason: dto.reason, churnedAt: customer.churnedAt };
  }

  async clearChurn(user: AuthUser, customerId: string) {
    const customer: any = await this.customers.findOne({ _id: customerId, companyId: user.companyId });
    if (!customer) throw new NotFoundException('Customer not found');
    assertBranchAccess(user, customer.branchId);
    customer.churnReason = undefined;
    customer.churnNote = undefined;
    customer.churnedAt = undefined;
    await customer.save();
    await this.recomputeCustomer(user.companyId, customerId);
    return { success: true };
  }

  async audience(user: AuthUser, segment: LifecycleSegment) {
    if (!['at-risk', 'win-back', 'watch', 'healthy'].includes(segment)) {
      throw new BadRequestException('Unknown lifecycle segment');
    }
    const filter: any = { companyId: user.companyId, status: { $ne: 'deleted' } };
    if (segment === 'at-risk') filter.healthBand = 'at-risk';
    if (segment === 'watch') filter.healthBand = 'watch';
    if (segment === 'healthy') filter.healthBand = 'healthy';
    if (segment === 'win-back') {
      filter.$or = [
        { healthBand: 'churned' },
        { healthBand: 'at-risk', lastCompletedAt: { $lt: churnCutoff(90) } },
        { healthBand: 'at-risk', lastCompletedAt: { $exists: false } },
      ];
    }
    applyBranchFence(filter, user);
    const rows: any[] = await this.customers
      .find(filter)
      .select('customerNumber name phone email healthScore healthBand lastCompletedAt churnReason')
      .sort({ healthScore: 1, lastCompletedAt: 1 })
      .limit(500)
      .lean();
    const seen = new Set<string>();
    const customers = rows.filter((row) => {
      const id = String(row._id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    return { segment, total: customers.length, customers };
  }

  async dispatchCampaign(user: AuthUser, dto: LifecycleCampaignDto) {
    const audience = await this.audience(user, dto.segment);
    if (!audience.total) {
      throw new BadRequestException(`No customers matched the ${dto.segment} segment`);
    }
    const result: any = await this.campaigns.dispatchCampaign(user, {
      title: dto.title,
      subject: dto.subject,
      htmlContent: dto.htmlContent,
      discountCode: dto.discountCode,
      discountType: dto.discountType,
      discountValue: dto.discountValue,
      validUntil: dto.validUntil,
      targetType: 'specific',
      targetCriteria: { customerIds: audience.customers.map((c: any) => String(c._id)) },
      channel: 'email',
      branchId: dto.branchId,
    });
    return { ...result, segment: dto.segment, audience: audience.total };
  }
}
