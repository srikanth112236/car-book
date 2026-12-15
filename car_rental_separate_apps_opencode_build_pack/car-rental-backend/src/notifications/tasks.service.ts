import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { FollowUp, FollowUpDocument } from '../crm/schemas/followup.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { Ride, RideDocument } from '../fleet/schemas/ride.schema';
import { EventsService } from '../events/events.service';
import { RewardsService } from '../rewards/rewards.service';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';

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
    @InjectModel(Ride.name) private rides: Model<RideDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    private events: EventsService,
    private rewards: RewardsService,
  ) {}

  private lastRun = new Map<string, number>();

  async run(companyId: string, name: string) {
    const allowed = new Set(['followups-due', 'documents-expiring', 'rewards-expire', 'reviews-request']);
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
    }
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
