import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { FollowUp, FollowUpDocument } from '../crm/schemas/followup.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { FLEET_RIDE_MODEL, Ride, RideDocument } from '../fleet/schemas/ride.schema';
import { EventsService } from '../events/events.service';
import { RewardsService } from '../rewards/rewards.service';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Invoice, InvoiceDocument } from '../finance/schemas/invoice.schema';
import {
  CustomerSubscription,
  CustomerSubscriptionDocument,
} from '../subscriptions/schemas/customer-subscription.schema';
import { RewardTxn, RewardTxnDocument } from '../rewards/schemas/reward-txn.schema';

/**
 * Scheduled jobs (follow-ups, document expiry, reward expiry, review requests).
 * Trigger via POST /tasks/run/:name (admin) or any external scheduler.
 * Designed to move to BullMQ repeatable jobs when Redis is available.
 */
@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

  constructor(
    @InjectModel(FollowUp.name) private followups: Model<FollowUpDocument>,
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    @InjectModel(Driver.name) private drivers: Model<DriverDocument>,
    @InjectModel(FLEET_RIDE_MODEL) private rides: Model<RideDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Invoice.name) private invoices: Model<InvoiceDocument>,
    @InjectModel(CustomerSubscription.name)
    private subscriptions: Model<CustomerSubscriptionDocument>,
    @InjectModel(RewardTxn.name) private rewardTxns: Model<RewardTxnDocument>,
    private events: EventsService,
    private rewards: RewardsService,
  ) {}

  private lastRun = new Map<string, number>();

  async run(companyId: string, name: string) {
    const allowed = new Set([
      'followups-due',
      'documents-expiring',
      'rewards-expire',
      'reviews-request',
      'booking-reminders',
      'invoice-overdue',
      'subscription-renewals',
      'rewards-expiring',
    ]);
    if (!allowed.has(name)) throw new BadRequestException(`unknown task: ${name}`);
    // Phase 5 harden: throttle — max once per 60s per company+task.
    const key = `${companyId}:${name}`;
    const now = Date.now();
    const last = this.lastRun.get(key) ?? 0;
    if (now - last < 60000) {
      throw new BadRequestException(`Task '${name}' was run recently. Wait before retrying.`);
    }
    this.lastRun.set(key, now);
    switch (name) {
      case 'followups-due': return this.followupsDue(companyId);
      case 'documents-expiring': return this.documentsExpiring(companyId);
      case 'rewards-expire': return this.rewards.expirePoints(companyId);
      case 'reviews-request': return this.reviewsRequest(companyId);
      case 'booking-reminders': return this.bookingReminders(companyId);
      case 'invoice-overdue': return this.invoicesOverdue(companyId);
      case 'subscription-renewals': return this.subscriptionRenewals(companyId);
      case 'rewards-expiring': return this.rewardsExpiring(companyId);
    }
  }

  private async allCompanyIds(): Promise<string[]> {
    try {
      const ids: any[] = await this.bookings.db.collection('tenants').distinct('companyId');
      return ids.filter(Boolean).map(String);
    } catch {
      return [];
    }
  }

  /** Bookings scheduled within the reminder horizon (default 24h). */
  async bookingReminders(companyId: string) {
    const now = new Date();
    const horizonHours = Math.max(1, Number(process.env.BOOKING_REMINDER_HOURS || 24));
    const horizon = new Date(now.getTime() + horizonHours * 3600_000);
    const rows: any[] = await this.bookings
      .find({
        companyId,
        scheduledAt: { $gte: now, $lte: horizon },
        status: { $nin: ['Draft', 'Cancelled', 'Completed', 'No Show', 'Closed'] },
      })
      .limit(500)
      .lean();
    let notified = 0;
    for (const b of rows) {
      const scheduledIso = b.scheduledAt ? new Date(b.scheduledAt).toISOString() : '';
      if (!scheduledIso) continue;
      const label = new Date(scheduledIso).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      const pickup = b.trip?.pickup || b.pickup || '';
      const drop = b.trip?.drop || b.drop || '';
      this.events.publish(
        'booking.reminder',
        companyId,
        {
          bookingId: String(b._id),
          bookingNumber: b.bookingNumber,
          customerId: b.customerId,
          driverId: b.driverId,
          branchId: b.branchId,
          vehicleId: b.vehicleId,
          scheduledAt: scheduledIso,
          pickup,
          drop,
          summary: `Reminder: booking ${b.bookingNumber} is scheduled for ${label}${pickup ? ` (${pickup}${drop ? ` to ${drop}` : ''})` : ''}.`,
          ...(b.marketplace ? { customerDeepLink: '/customer/marketplace' } : {}),
        },
        `booking-reminder:${String(b._id)}:${scheduledIso}`,
      );
      notified += 1;
    }
    return { notified, horizonHours };
  }

  /** Issued invoices with an outstanding balance past their due window. */
  async invoicesOverdue(companyId: string) {
    const now = new Date();
    const overdueDays = Math.max(1, Number(process.env.INVOICE_OVERDUE_DAYS || 7));
    const cutoff = new Date(now.getTime() - overdueDays * 86400_000);
    const dayKey = now.toISOString().slice(0, 10);
    const rows: any[] = await this.invoices
      .find({
        companyId,
        balance: { $gt: 0 },
        status: { $in: ['Issued', 'Partially Paid'] },
        issuedAt: { $lte: cutoff },
      })
      .limit(500)
      .lean();
    let notified = 0;
    for (const inv of rows) {
      const balance = Number(inv.balance || 0);
      if (!(balance > 0)) continue;
      this.events.publish(
        'invoice.overdue',
        companyId,
        {
          invoiceId: String(inv._id),
          invoiceNumber: inv.invoiceNumber,
          bookingId: inv.bookingId,
          customerId: inv.customerId,
          branchId: inv.branchId,
          total: inv.total,
          balance,
          overdueDays,
          summary: `Invoice ${inv.invoiceNumber} is overdue with balance ${balance.toFixed(2)}.`,
        },
        `invoice-overdue:${String(inv._id)}:${dayKey}`,
      );
      notified += 1;
    }
    return { notified, overdueDays };
  }

  /** Active CaaS subscriptions approaching their period end. */
  async subscriptionRenewals(companyId: string) {
    const now = new Date();
    const horizonDays = Math.max(
      1,
      Number(process.env.SUBSCRIPTION_RENEWAL_REMINDER_DAYS || 7),
    );
    const horizon = new Date(now.getTime() + horizonDays * 86400_000);
    const rows: any[] = await this.subscriptions
      .find({
        companyId,
        status: 'Active',
        currentPeriodEnd: { $gte: now, $lte: horizon },
      })
      .limit(500)
      .lean();
    let notified = 0;
    for (const sub of rows) {
      const end = new Date(sub.currentPeriodEnd);
      const daysLeft = Math.max(1, Math.ceil((end.getTime() - now.getTime()) / 86400_000));
      const endKey = end.toISOString().slice(0, 10);
      this.events.publish(
        'subscription.renewal_due',
        companyId,
        {
          subscriptionId: String(sub._id),
          customerId: sub.customerId,
          branchId: sub.branchId,
          planName: sub.planName || sub.agreementSummary?.planName,
          currentPeriodEnd: end.toISOString(),
          daysLeft,
          monthlyFee: sub.monthlyFee,
          autoRenew: sub.autoRenew !== false,
          summary: `CaaS subscription for ${sub.planName || 'plan'} renews in ${daysLeft} day${daysLeft === 1 ? '' : 's'} (${endKey}).`,
        },
        `subscription-renewal:${String(sub._id)}:${endKey}`,
      );
      notified += 1;
    }
    return { notified, horizonDays };
  }

  /** Customer reward balances with points expiring within the horizon. */
  async rewardsExpiring(companyId: string) {
    const now = new Date();
    const horizonDays = Math.max(1, Number(process.env.REWARD_EXPIRY_REMINDER_DAYS || 7));
    const horizon = new Date(now.getTime() + horizonDays * 86400_000);
    const dayKey = now.toISOString().slice(0, 10);
    const txns: any[] = await this.rewardTxns
      .find({
        companyId,
        points: { $gt: 0 },
        expiresAt: { $gte: now, $lte: horizon },
      })
      .limit(2000)
      .lean();
    const grouped = new Map<string, { points: number; expiresAt: Date; branchId?: string }>();
    for (const txn of txns) {
      const customerId = String(txn.customerId || '');
      if (!customerId) continue;
      const expiresAt = new Date(txn.expiresAt);
      const current = grouped.get(customerId);
      if (current) {
        current.points += Number(txn.points || 0);
        if (expiresAt < current.expiresAt) current.expiresAt = expiresAt;
      } else {
        grouped.set(customerId, {
          points: Number(txn.points || 0),
          expiresAt,
          branchId: txn.branchId,
        });
      }
    }
    let notified = 0;
    for (const [customerId, entry] of grouped) {
      const points = Math.round(entry.points);
      if (!(points > 0)) continue;
      this.events.publish(
        'reward.expiring',
        companyId,
        {
          customerId,
          branchId: entry.branchId,
          points,
          expiresAt: entry.expiresAt.toISOString(),
          summary: `${points} reward point${points === 1 ? '' : 's'} expire on ${entry.expiresAt.toISOString().slice(0, 10)}.`,
        },
        `reward-expiring:${companyId}:${customerId}:${dayKey}`,
      );
      notified += 1;
    }
    return { notified, horizonDays, transactions: txns.length };
  }

  async runGlobalBookingReminders() {
    let notified = 0;
    const ids = await this.allCompanyIds();
    for (const companyId of ids) {
      try {
        notified += (await this.bookingReminders(companyId)).notified;
      } catch (error: any) {
        this.logger.warn(`Booking reminder scan failed for ${companyId}: ${error?.message || error}`);
      }
    }
    return { notified, companies: ids.length };
  }

  async runGlobalInvoicesOverdue() {
    let notified = 0;
    const ids = await this.allCompanyIds();
    for (const companyId of ids) {
      try {
        notified += (await this.invoicesOverdue(companyId)).notified;
      } catch (error: any) {
        this.logger.warn(`Invoice overdue scan failed for ${companyId}: ${error?.message || error}`);
      }
    }
    return { notified, companies: ids.length };
  }

  async runGlobalSubscriptionRenewals() {
    let notified = 0;
    const ids = await this.allCompanyIds();
    for (const companyId of ids) {
      try {
        notified += (await this.subscriptionRenewals(companyId)).notified;
      } catch (error: any) {
        this.logger.warn(
          `Subscription renewal scan failed for ${companyId}: ${error?.message || error}`,
        );
      }
    }
    return { notified, companies: ids.length };
  }

  async runGlobalRewardsExpiring() {
    let notified = 0;
    const ids = await this.allCompanyIds();
    for (const companyId of ids) {
      try {
        notified += (await this.rewardsExpiring(companyId)).notified;
      } catch (error: any) {
        this.logger.warn(
          `Reward expiry reminder scan failed for ${companyId}: ${error?.message || error}`,
        );
      }
    }
    return { notified, companies: ids.length };
  }

  private async followupsDue(companyId: string) {
    const due = await this.followups
      .find({ companyId, status: 'pending', dueAt: { $lte: new Date() } })
      .limit(200).lean();
    for (const f of due as any[]) {
      this.events.publish('followup.due', companyId, {
        followupId: String(f._id), leadId: f.leadId,
        assignedUserId: f.assignedUserId, summary: f.note ?? 'Follow-up due',
      }, `followup-due:${f._id}`);
    }
    return { notified: due.length };
  }

  private async documentsExpiring(companyId: string) {
    return this.scanExpiries(companyId);
  }

  /** Nightly/global sweep used by the scheduler; safe to run for all tenants. */
  async runGlobalDocumentExpiry() {
    return this.scanExpiries(undefined);
  }

  private async scanExpiries(companyId?: string) {
    const horizon = new Date(Date.now() + 30 * 86400000);
    const vehicleFilter: any = companyId ? { companyId } : {};
    const driverFilter: any = companyId ? { companyId, status: { $ne: 'deleted' } } : { status: { $ne: 'deleted' } };
    const [vehicles, drivers] = await Promise.all([
      this.vehicles.find(vehicleFilter).lean(),
      this.drivers.find(driverFilter).lean(),
    ]);
    let count = 0;

    const push = (company: string, key: string, type: string, summary: string, meta: any) => {
      this.events.publish('document.expiring', company, { ...meta, summary }, key);
      count++;
    };

    for (const v of vehicles as any[]) {
      const docs = [
        ...(v.documents ?? []).map((d: any) => ({ type: d.type ?? 'Document', expiry: d.expiry })),
        ...Object.entries(v.compliance ?? {}).map(([key, val]: [string, any]) => ({
          type: key,
          expiry: val?.validTo ?? val?.expiry ?? val?.expiresAt,
        })),
      ];
      for (const d of docs) {
        if (!d.expiry) continue;
        const expiry = new Date(d.expiry);
        if (isNaN(expiry.getTime()) || expiry > horizon) continue;
        push(
          v.companyId,
          `docexp:${v._id}:${d.type}:${expiry.toISOString().slice(0, 10)}`,
          'vehicle',
          `${d.type} ${expiry < new Date() ? 'EXPIRED' : 'expiring'} for ${v.registrationNumber}`,
          { vehicleId: String(v._id), registrationNumber: v.registrationNumber, branchId: v.branchId, documentType: d.type, expiry },
        );
      }
    }

    for (const d of drivers as any[]) {
      const checks: Array<[string, any]> = [
        ['Driving licence', d.licenseExpiry],
        ['Driver badge', d.badgeExpiry],
        ['Medical fitness', d.medicalExpiry],
        ['Police verification', d.policeVerificationExpiry],
        ...Object.entries(d.compliance ?? {}).map(([key, val]: [string, any]) => [
          key,
          val?.validTo ?? val?.expiry ?? val?.expiresAt,
        ] as [string, any]),
      ];
      for (const [type, raw] of checks) {
        if (!raw) continue;
        const expiry = new Date(raw);
        if (isNaN(expiry.getTime()) || expiry > horizon) continue;
        push(
          d.companyId,
          `drcexp:${d._id}:${type}:${expiry.toISOString().slice(0, 10)}`,
          'driver',
          `${type} ${expiry < new Date() ? 'EXPIRED' : 'expiring'} for driver ${d.name}`,
          { driverId: String(d._id), driverName: d.name, branchId: d.branchId, documentType: type, expiry },
        );
      }
    }

    return { notified: count };
  }

  private async reviewsRequest(companyId: string) {
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const rides = await this.rides
      .find({ companyId, status: 'Completed', endedAt: { $gte: since } })
      .limit(200).lean();
    const bookingIds = [...new Set(rides.map((r: any) => String(r.bookingId || '')).filter(Boolean))];
    const bookings: any[] = bookingIds.length
      ? await this.bookings
          .find({ _id: { $in: bookingIds }, companyId })
          .select('customerId branchId')
          .lean()
      : [];
    const bookingMap = new Map(bookings.map((b: any) => [String(b._id), b]));
    for (const r of rides as any[]) {
      const booking = bookingMap.get(String(r.bookingId || '')) as any;
      this.events.publish('review.requested', companyId, {
        rideId: String(r._id),
        bookingId: r.bookingId,
        customerId: booking?.customerId,
        branchId: booking?.branchId ?? r.branchId,
        summary: 'Request ride review',
      }, `review:${r._id}`);
    }
    return { notified: rides.length };
  }
}
