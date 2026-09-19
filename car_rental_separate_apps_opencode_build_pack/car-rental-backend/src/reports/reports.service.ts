import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Lead, LeadDocument } from '../crm/schemas/lead.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { FollowUp, FollowUpDocument } from '../crm/schemas/followup.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { Ride, RideDocument } from '../fleet/schemas/ride.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { RewardTxn, RewardTxnDocument } from '../rewards/schemas/reward-txn.schema';
import { Referral, ReferralDocument } from '../rewards/schemas/referral.schema';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess } from '../common/utils/scope.util';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const MAX_REPORT_DAYS = 90;
const MAX_REPORT_LIMIT = 100;

function dates(q: any) {
  const out: any = {};
  let from: Date | undefined;
  let to: Date | undefined;
  if (q.from) {
    from = new Date(q.from);
    if (isNaN(from.getTime())) throw new BadRequestException('Invalid from date');
    out.$gte = from;
  }
  if (q.to) {
    to = new Date(q.to);
    if (isNaN(to.getTime())) throw new BadRequestException('Invalid to date');
    out.$lte = to;
  }
  // Phase 5 harden: cap reporting window to 90 days.
  if (from && to && to.getTime() - from.getTime() > MAX_REPORT_DAYS * 86400000) {
    throw new BadRequestException(`Date window exceeds ${MAX_REPORT_DAYS} days`);
  }
  return Object.keys(out).length ? out : undefined;
}

function paged(items: any[], total: number, page: number, limit: number) {
  return { success: true, data: items, meta: { total, page, limit, pages: Math.ceil(total / Math.max(limit, 1)) } };
}

@Injectable()
export class ReportsService {
  constructor(
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Lead.name) private leads: Model<LeadDocument>,
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    @InjectModel(FollowUp.name) private followups: Model<FollowUpDocument>,
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    @InjectModel(Driver.name) private drivers: Model<DriverDocument>,
    @InjectModel(Ride.name) private rides: Model<RideDocument>,
    @InjectModel(Payment.name) private payments: Model<PaymentDocument>,
    @InjectModel(RewardTxn.name) private rewardTxns: Model<RewardTxnDocument>,
    @InjectModel(Referral.name) private referrals: Model<ReferralDocument>,
  ) {}

  private scope(user: AuthUser, q: any, dateField = 'createdAt') {
    const filter: any = {
      companyId: user.companyId,
      // Reports show REAL operational data only — seeded demo rows
      // (stamped demoSeed by migration/seed script) are always excluded.
      demoSeed: { $ne: true },
    };
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    const d = dates(q);
    if (d) filter[dateField] = d;
    return filter;
  }

  private async query(model: Model<any>, filter: any, q: any, sort: any = { createdAt: -1 }) {
    const page = Math.min(Math.max(parseInt(q.page ?? '1', 10) || 1, 1), 1000);
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, MAX_REPORT_LIMIT);
    const [items, total] = await Promise.all([
      model.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
      model.countDocuments(filter),
    ]);
    return paged(items, total, page, limit);
  }

  bookingsReport(user: AuthUser, q: any) {
    const filter = this.scope(user, q);
    if (q.status) filter.status = q.status;
    if (q.customerId) filter.customerId = q.customerId;
    return this.query(this.bookings, filter, q);
  }

  async revenueReport(user: AuthUser, q: any) {
    const filter = this.scope(user, q, 'paidAt');
    // collected revenue: fully paid + net of partially refunded
    filter.status = { $in: ['Paid', 'Partially Refunded'] };
    const page = Math.min(Math.max(parseInt(q.page ?? '1', 10) || 1, 1), 1000);
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, MAX_REPORT_LIMIT);
    const [items, total, summary] = await Promise.all([
      this.payments.find(filter).sort({ paidAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.payments.countDocuments(filter),
      this.payments.aggregate([
        { $match: filter },
        { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
    ]);
    const res: any = paged(items, total, page, limit);
    res.summary = summary[0] ?? { total: 0, count: 0 };
    return res;
  }

  leadsReport(user: AuthUser, q: any) {
    const filter = this.scope(user, q);
    if (q.status) filter.status = q.status;
    if (q.source) filter.source = q.source;
    return this.query(this.leads, filter, q);
  }

  async leadConversion(user: AuthUser, q: any) {
    const filter = this.scope(user, q);
    const agg: any[] = await this.leads.aggregate([
      { $match: filter },
      { $group: { _id: '$status', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]);
    const total = agg.reduce((s, r) => s + r.count, 0);
    const converted = agg.find((r) => r._id === 'Confirmed')?.count ?? 0;
    return { success: true, data: agg, summary: { total, converted, rate: total ? converted / total : 0 } };
  }

  async fleetUtilization(user: AuthUser, q: any) {
    const vFilter = this.scope(user, q);
    const vehicles = await this.vehicles.find(vFilter).lean();
    const activeStatuses = ['Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'];
    const onTripFilter: any = { companyId: user.companyId, demoSeed: { $ne: true }, status: { $in: activeStatuses } };
    applyBranchFence(onTripFilter, user);
    const onTrip = await this.bookings.countDocuments(onTripFilter);
    const byStatus: Record<string, number> = {};
    for (const v of vehicles as any[]) byStatus[v.status] = (byStatus[v.status] ?? 0) + 1;
    return { success: true, data: { total: vehicles.length, byStatus, activeBookings: onTrip } };
  }

  async driverPerformance(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId };
    const d = dates(q);
    applyBranchFence(filter, user);
    const drivers = await this.drivers.find(filter).lean();
    const scopedDriverIds = new Set((drivers as any[]).map((x) => String(x._id)));

    const match: any = { companyId: user.companyId, demoSeed: { $ne: true }, status: 'Completed' };
    if (d) match.endedAt = d;
    if (q.driverId) {
      match.driverId = String(q.driverId);
      // Fail-closed: a requested driver outside the user's branch scope returns nothing.
      if (scopedDriverIds.size && !scopedDriverIds.has(String(q.driverId))) {
        return { success: true, data: [] };
      }
    } else if (scopedDriverIds.size > 0) {
      match.driverId = { $in: [...scopedDriverIds] };
    } else {
      return { success: true, data: [] };
    }
    const agg: any[] = await this.rides.aggregate([
      { $match: match },
      { $group: { _id: '$driverId', rides: { $sum: 1 }, toll: { $sum: '$toll' }, parking: { $sum: '$parking' } } },
      { $sort: { rides: -1 } },
    ]);
    const names = new Map((drivers as any[]).map((x) => [String(x._id), x.name]));
    return {
      success: true,
      data: agg.map((r) => ({ driverId: r._id, driverName: names.get(String(r._id)) ?? 'Unknown', ...r })),
    };
  }

  customersReport(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId, demoSeed: { $ne: true } };
    applyBranchFence(filter, user);
    if (q.search) {
      // Phase 5 harden: escape regex + cap search length at 100 chars.
      const s = String(q.search).slice(0, 100);
      const rx = new RegExp(escapeRegExp(s), 'i');
      filter.$or = [{ name: rx }, { phone: rx }];
    }
    if (q.status) filter.status = q.status;
    return this.query(this.customers, filter, q);
  }

  rewardsReport(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId, demoSeed: { $ne: true } };
    if (q.type) filter.type = q.type;
    if (q.customerId) filter.customerId = q.customerId;
    const d = dates(q);
    if (d) filter.createdAt = d;
    return this.query(this.rewardTxns, filter, q);
  }

  referralsReport(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId, demoSeed: { $ne: true } };
    if (q.status) filter.status = q.status;
    return this.query(this.referrals, filter, q);
  }

  followupsDue(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId, demoSeed: { $ne: true }, status: 'pending', dueAt: { $lte: q.before ? new Date(q.before) : new Date() } };
    return this.query(this.followups, filter, q, { dueAt: 1 });
  }
}
