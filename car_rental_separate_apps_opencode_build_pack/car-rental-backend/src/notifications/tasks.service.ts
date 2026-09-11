import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { FollowUp, FollowUpDocument } from '../crm/schemas/followup.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Ride, RideDocument } from '../fleet/schemas/ride.schema';
import { EventsService } from '../events/events.service';
import { RewardsService } from '../rewards/rewards.service';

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
    @InjectModel(Ride.name) private rides: Model<RideDocument>,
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
    const horizon = new Date(Date.now() + 30 * 86400000);
    const vehicles = await this.vehicles.find({ companyId }).lean();
    let count = 0;
    for (const v of vehicles as any[]) {
      for (const d of v.documents ?? []) {
        if (d.expiry && new Date(d.expiry) <= horizon && !d.expiryNotified) {
          this.events.publish('document.expiring', companyId, {
            vehicleId: String(v._id), registrationNumber: v.registrationNumber,
            summary: `${d.type ?? 'Document'} expiring for ${v.registrationNumber}`,
          }, `docexp:${v._id}:${d.type}:${d.expiry}`);
          count++;
        }
      }
    }
    return { notified: count };
  }

  private async reviewsRequest(companyId: string) {
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const rides = await this.rides
      .find({ companyId, status: 'Completed', endedAt: { $gte: since } })
      .limit(200).lean();
    for (const r of rides as any[]) {
      this.events.publish('review.requested', companyId, {
        rideId: String(r._id), bookingId: r.bookingId, summary: 'Request ride review',
      }, `review:${r._id}`);
    }
    return { notified: rides.length };
  }
}
