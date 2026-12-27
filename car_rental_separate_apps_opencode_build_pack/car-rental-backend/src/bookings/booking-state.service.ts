import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Booking, BookingDocument, canTransition } from './schemas/booking.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import {
  CompanySettings,
  CompanySettingsDocument,
} from '../settings/schemas/company-settings.schema';
import { WaitlistEntry, WaitlistEntryDocument } from './schemas/waitlist-entry.schema';
import {
  AssetAllocation,
  AssetAllocationDocument,
} from '../common/allocation/asset-allocation.schema';
import { AssetAllocationService } from '../common/allocation/asset-allocation.service';
import { EventsService } from '../events/events.service';
import { AuditLogService } from '../common/audit/audit-log.service';
import { BranchConfigService } from '../settings/branch-config.service';
import {
  listBookingAvailabilitySlots,
  markAvailabilitySlotsBooked,
  releaseBookingAvailabilitySlots,
  reserveAvailabilitySlots,
} from '../common/utils/availability-slot.util';
import { round2 } from '../common/utils/money.util';

export const ACTIVE_BOOKING_STATUSES = [
  'Pending',
  'Confirmed',
  'Driver Assigned',
  'Driver Accepted',
  'Driver Arrived',
  'Ride Started',
  'Ride In Progress',
];
export const TERMINAL_BOOKING_STATUSES = ['Completed', 'Cancelled', 'No Show', 'Refunded'];

export interface TransitionOptions {
  actorId?: string;
  actorRole?: string;
  reason?: string;
  source?: string;
  expectedVersion?: number;
  /** Trusted internal repair paths only. Never expose from an HTTP DTO. */
  allowInvalidTransition?: boolean;
  patch?: Record<string, any>;
  cancellation?: Record<string, any>;
}

/**
 * The single writer for booking status.
 *
 * Every role (staff, driver, customer, inspection, finance, scheduler) goes
 * through `transition()`. It provides:
 *  - optimistic concurrency (`statusVersion`)
 *  - one release matrix for every terminal state
 *  - completion gates
 *  - audit + domain event
 */
@Injectable()
export class BookingStateService {
  private readonly logger = new Logger(BookingStateService.name);

  constructor(
    @InjectModel(Booking.name) private readonly bookings: Model<BookingDocument>,
    @InjectModel(Vehicle.name) private readonly vehicles: Model<VehicleDocument>,
    @InjectModel(Driver.name) private readonly drivers: Model<DriverDocument>,
    @InjectModel(Payment.name) private readonly payments: Model<PaymentDocument>,
    @InjectModel(CompanySettings.name)
    private readonly companySettings: Model<CompanySettingsDocument>,
    @InjectModel(WaitlistEntry.name)
    private readonly waitlist: Model<WaitlistEntryDocument>,
    @InjectModel(AssetAllocation.name)
    private readonly allocationsModel: Model<AssetAllocationDocument>,
    private readonly allocations: AssetAllocationService,
    private readonly events: EventsService,
    private readonly auditLog: AuditLogService,
    private readonly branchConfig: BranchConfigService,
  ) {}

  private async load(input: any): Promise<any> {
    if (!input) throw new NotFoundException('Booking not found');
    if (typeof input === 'string') {
      const doc = await this.bookings.findById(input);
      if (!doc) throw new NotFoundException('Booking not found');
      return doc;
    }
    return input;
  }

  private versionFilter(expected: number) {
    if (expected > 0) return { statusVersion: expected };
    return {
      $or: [
        { statusVersion: 0 },
        { statusVersion: { $exists: false } },
        { statusVersion: null },
      ],
    };
  }

  private async cancellationPatch(booking: any, opts: TransitionOptions) {
    if (opts.cancellation) return opts.cancellation;
    const settings: any = await this.companySettings
      .findOne({ companyId: booking.companyId })
      .select('cancellationPolicy')
      .lean();
    const policy: any = settings?.cancellationPolicy || {};
    const freeHours = Number(policy.freeCancellationHours ?? 24);
    const fullPct = Math.max(0, Math.min(100, Number(policy.refundPercent ?? 100)));
    const latePct = Math.max(0, Math.min(100, Number(policy.lateRefundPercent ?? 50)));
    const hoursToStart = booking.scheduledAt
      ? (new Date(booking.scheduledAt).getTime() - Date.now()) / 3_600_000
      : Number.POSITIVE_INFINITY;
    const refundPercent = hoursToStart >= freeHours ? fullPct : latePct;
    const paid = Number(booking.paymentSummary?.paid ?? 0);
    return {
      reason: opts.reason,
      cancelledAt: new Date(),
      by: opts.actorId,
      source: opts.source || 'staff',
      policy: { freeHours, refundPercent },
      refundDue: round2(Math.max(0, paid) * (refundPercent / 100)),
    };
  }

  /**
   * Strict completion gate. A customer-submitted or rejected return is not
   * enough: the return handover must be staff-approved and the balance settled.
   */
  async assertCompletionGates(booking: any) {
    if (booking.delivery?.mode === 'doorstep' && booking.delivery?.status !== 'collected') {
      throw new BadRequestException('Doorstep vehicle must be collected before completion');
    }
    const total = Number(booking.pricingSnapshot?.total || 0);
    const paidRows: any[] = await this.payments.aggregate([
      {
        $match: {
          companyId: booking.companyId,
          bookingId: String(booking._id),
          status: { $in: ['Paid', 'Partially Refunded'] },
        },
      },
      {
        $group: {
          _id: null,
          total: {
            $sum: {
              $subtract: ['$amount', { $ifNull: ['$refundedAmount', 0] }],
            },
          },
        },
      },
    ]);
    const paid = Number(paidRows?.[0]?.total || 0);
    const balance = Math.max(0, round2(total - paid));
    if (balance > 0.009) {
      throw new BadRequestException(
        `Booking balance of ${balance} must be settled before completion`,
      );
    }
    // Relay journeys complete per-leg QR handovers; the parent has no single
    // return handover of its own. The leg workflow still enforces both QR gates.
    if (!booking.isRelay && booking.returnHandover?.status !== 'approved') {
      throw new BadRequestException(
        'A staff-approved return handover is required before completion',
      );
    }
    if (Number(booking.depositAmount || 0) > 0 && booking.depositStatus === 'held') {
      throw new BadRequestException(
        'Release or forfeit the security deposit before completing the booking',
      );
    }
    const pendingDamage = await this.bookings.db.collection('inspections').countDocuments({
      companyId: booking.companyId,
      bookingId: String(booking._id),
      'damageClaim.status': { $in: ['proposed', 'approved'] },
      'damageClaim.amount': { $gt: 0 },
    });
    if (pendingDamage > 0) {
      throw new BadRequestException(
        'A damage claim is still proposed or unbilled. Resolve it before completion',
      );
    }
    const pending = await this.payments.countDocuments({
      companyId: booking.companyId,
      bookingId: String(booking._id),
      status: { $in: ['Pending', 'Processing', 'Failed'] },
    });
    if (pending > 0) {
      throw new BadRequestException(
        'Pending or failed payments must be resolved before completion',
      );
    }
  }

  async transition(input: any, to: string, opts: TransitionOptions = {}): Promise<any> {
    const booking = await this.load(input);
    const from = String(booking.status);
    if (!canTransition(from, to) && !opts.allowInvalidTransition) {
      throw new BadRequestException(`Invalid transition ${from} -> ${to}`);
    }
    const expected = Number(opts.expectedVersion ?? booking.statusVersion ?? 0);

    const patch: any = { ...(opts.patch || {}), status: to, statusVersion: expected + 1 };
    if (to === 'Completed') patch.completedAt = new Date();
    if (to === 'Cancelled' && !booking.cancellation) {
      patch.cancellation = await this.cancellationPatch(booking, opts);
    }
    if (to === 'Cancelled' && opts.cancellation) {
      patch.cancellation = opts.cancellation;
    }

    const merged = {
      ...(typeof booking.toObject === 'function' ? booking.toObject() : booking),
      ...(opts.patch || {}),
      status: to,
    };
    if (to === 'Ride Started' && booking.delivery?.mode === 'doorstep' && booking.delivery?.status !== 'delivered') {
      throw new BadRequestException('Doorstep vehicle must be delivered before the ride can start');
    }
    if (to === 'Completed' && booking.delivery?.mode === 'doorstep' && booking.delivery?.status !== 'collected') {
      throw new BadRequestException('Doorstep vehicle must be collected before completion');
    }
    if (to === 'Completed') {
      await this.assertCompletionGates(merged);
    }

    const updated: any = await this.bookings.findOneAndUpdate(
      { _id: booking._id, companyId: booking.companyId, ...this.versionFilter(expected) },
      { $set: patch },
      { new: true },
    );
    if (!updated) {
      throw new ConflictException({
        code: 'BOOKING_VERSION_CONFLICT',
        message: 'Booking changed while you were acting on it. Refresh and try again.',
      });
    }

    // Keep the allocation ledger's status in step so derived vehicle status
    // does not regress from On Trip to Assigned.
    await this.allocations.updateBookingStatus(updated.companyId, String(updated._id), to);

    if (TERMINAL_BOOKING_STATUSES.includes(to)) {
      await this.release(updated, opts.reason || to);
    }

    await this.auditLog.write({
      companyId: updated.companyId,
      branchId: updated.branchId,
      actorId: opts.actorId,
      action: 'booking.transition',
      entity: 'booking',
      entityId: String(updated._id),
      before: { status: from, statusVersion: expected },
      after: { status: to, statusVersion: expected + 1, reason: opts.reason, source: opts.source },
    });
    this.events.publish('booking.status_changed', updated.companyId, {
      bookingId: String(updated._id),
      bookingNumber: updated.bookingNumber,
      branchId: updated.branchId,
      driverId: updated.driverId,
      vehicleId: updated.vehicleId,
      customerId: updated.customerId,
      status: to,
      previousStatus: from,
      source: opts.source || 'unknown',
      summary: `Booking ${updated.bookingNumber} is now ${to}`,
    });
    if (to === 'Confirmed') {
      this.events.publish('booking.confirmed', updated.companyId, {
        bookingId: String(updated._id),
        bookingNumber: updated.bookingNumber,
        branchId: updated.branchId,
        vehicleId: updated.vehicleId,
        driverId: updated.driverId,
        customerId: updated.customerId,
        summary: `Booking ${updated.bookingNumber} confirmed`,
      });
    }
    if (to === 'Cancelled') {
      this.events.publish('booking.cancelled', updated.companyId, {
        bookingId: String(updated._id),
        bookingNumber: updated.bookingNumber,
        branchId: updated.branchId,
        customerId: updated.customerId,
        driverId: updated.driverId,
        reason: opts.reason,
        summary: `Booking ${updated.bookingNumber} cancelled`,
      });
    }
    if (to === 'No Show') {
      this.events.publish('booking.no_show', updated.companyId, {
        bookingId: String(updated._id),
        bookingNumber: updated.bookingNumber,
        branchId: updated.branchId,
        customerId: updated.customerId,
        driverId: updated.driverId,
        summary: `Booking ${updated.bookingNumber} marked No Show`,
      });
    }
    return updated;
  }

  /**
   * One release matrix for every terminal state. Idempotent: safe for the
   * reconciler to replay on old rows.
   */
  async release(booking: any, reason = 'terminal') {
    if (!booking?._id) return { released: false };
    await releaseBookingAvailabilitySlots(this.bookings.db, String(booking._id));
    await this.allocations.release('booking', String(booking._id));
    await this.releaseDriverIfIdle(booking);
    if (booking.vehicleId) {
      await this.allocations
        .refreshVehicleStatus(booking.companyId, String(booking.vehicleId))
        .catch(() => null);
    }
    await this.bookings.updateOne(
      { _id: booking._id, companyId: booking.companyId },
      { $set: { assetsReleasedAt: new Date() } },
    );
    if (
      ['Cancelled', 'No Show'].includes(String(booking.status)) &&
      booking.vehicleId &&
      booking.scheduledAt
    ) {
      const hours = Number(booking.estimatedHours || 4);
      await this.offerWaitlist(
        booking.companyId,
        String(booking.vehicleId),
        new Date(booking.scheduledAt),
        new Date(new Date(booking.scheduledAt).getTime() + hours * 3_600_000),
      ).catch(() => null);
    }
    this.events.publish('booking.assets_released', booking.companyId, {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      branchId: booking.branchId,
      vehicleId: booking.vehicleId,
      driverId: booking.driverId,
      reason,
      summary: `Assets released for ${booking.bookingNumber}`,
    });
    return { released: true };
  }

  async releaseDriverIfIdle(booking: any) {
    if (!booking?.driverId) return;
    const other = await this.bookings.countDocuments({
      companyId: booking.companyId,
      driverId: String(booking.driverId),
      _id: { $ne: booking._id },
      status: { $in: ACTIVE_BOOKING_STATUSES },
    });
    if (other > 0) return;
    await this.drivers.updateOne(
      {
        _id: booking.driverId,
        companyId: booking.companyId,
        status: { $in: ['Assigned', 'On Duty', 'On Trip'] },
      },
      { $set: { status: 'Available', availability: true } },
    );
  }

  private async offerWaitlist(
    companyId: string,
    vehicleId: string,
    fromAt: Date,
    toAt: Date,
  ) {
    const entry: any = await this.waitlist.findOneAndUpdate(
      {
        companyId,
        vehicleId,
        status: 'waiting',
        fromAt: { $lt: toAt },
        toAt: { $gt: fromAt },
      },
      { $set: { status: 'offered', offeredAt: new Date() } },
      { new: true, sort: { createdAt: 1 } },
    );
    if (!entry) return null;
    this.events.publish('booking.waitlist_offered', companyId, {
      waitlistId: String(entry._id),
      customerName: entry.customerName,
      vehicleId,
      fromAt,
      toAt,
      summary: `Waitlist customer ${entry.customerName} can be offered the freed vehicle`,
    });
    return entry;
  }

  /**
   * Move a booking to a new start time and re-key both the availability slots
   * and the allocation ledger. The old slot is only removed after the new one
   * is held, so a conflict cannot silently unreserve the asset.
   */
  async reschedule(input: any, newStartAt: Date, opts: TransitionOptions = {}) {
    const booking = await this.load(input);
    if (!['Draft', 'Pending', 'Confirmed', 'Driver Assigned'].includes(String(booking.status))) {
      throw new BadRequestException('This booking can no longer be rescheduled');
    }
    if (!(newStartAt instanceof Date) || Number.isNaN(newStartAt.getTime())) {
      throw new BadRequestException('A valid new start time is required');
    }
    if (newStartAt.getTime() <= Date.now()) {
      throw new BadRequestException('A future pickup date and time is required');
    }
    const expected = Number(opts.expectedVersion ?? booking.statusVersion ?? 0);
    const hours = Math.max(1, Number(booking.estimatedHours || 4));
    const endAt = new Date(newStartAt.getTime() + hours * 3_600_000);
    const previousStart = booking.scheduledAt ? new Date(booking.scheduledAt) : null;
    const sameStart = previousStart && previousStart.getTime() === newStartAt.getTime();
    const assets = [
      ...(booking.vehicleId ? [{ assetType: 'vehicle' as const, assetId: String(booking.vehicleId) }] : []),
      ...(booking.driverId ? [{ assetType: 'driver' as const, assetId: String(booking.driverId) }] : []),
    ];

    const reservation = sameStart
      ? { reservationId: null, count: 0 }
      : await reserveAvailabilitySlots(this.bookings.db, {
          companyId: booking.companyId,
          branchId: booking.branchId,
          startAt: newStartAt,
          endAt,
          assets,
        });

    try {
      const updated: any = await this.bookings.findOneAndUpdate(
        { _id: booking._id, companyId: booking.companyId, ...this.versionFilter(expected) },
        {
          $set: {
            scheduledAt: newStartAt,
            statusVersion: expected + 1,
            notes: opts.reason
              ? [booking.notes, `Reschedule: ${String(opts.reason).slice(0, 500)}`]
                  .filter(Boolean)
                  .join('\n')
                  .slice(0, 2000)
              : booking.notes,
          },
        },
        { new: true },
      );
      if (!updated) {
        throw new ConflictException('Booking changed while you were rescheduling it');
      }
      await markAvailabilitySlotsBooked(
        this.bookings.db,
        reservation.reservationId,
        String(booking._id),
      );
      // Delete only the old start rows; the new rows are now booked.
      await this.bookings.db.collection('availability_slots').deleteMany({
        bookingId: String(booking._id),
        startAt: { $ne: newStartAt },
      });
      if (booking.vehicleId) {
        await this.allocations.reserve({
          companyId: booking.companyId,
          branchId: booking.branchId,
          assetId: String(booking.vehicleId),
          source: 'booking',
          sourceId: String(booking._id),
          startAt: newStartAt,
          endAt,
          metadata: { bookingNumber: booking.bookingNumber, status: updated.status },
        });
      }
      await this.auditLog.write({
        companyId: booking.companyId,
        branchId: booking.branchId,
        actorId: opts.actorId,
        action: 'booking.rescheduled',
        entity: 'booking',
        entityId: String(booking._id),
        before: { scheduledAt: booking.scheduledAt, statusVersion: expected },
        after: { scheduledAt: newStartAt, statusVersion: expected + 1, reason: opts.reason },
      });
      this.events.publish('booking.rescheduled', booking.companyId, {
        bookingId: String(booking._id),
        bookingNumber: booking.bookingNumber,
        branchId: booking.branchId,
        scheduledAt: newStartAt,
        previousScheduledAt: booking.scheduledAt,
        summary: `Booking ${booking.bookingNumber} rescheduled`,
      });
      return updated;
    } catch (error) {
      // The new rows are still pending; releasing them restores the old window.
      await this.bookings.db.collection('availability_slots').deleteMany({
        reservationId: reservation.reservationId,
        status: 'pending',
      });
      throw error;
    }
  }

  /** Read-only availability check used by the customer reschedule preview. */
  async checkRescheduleAvailability(bookingId: string, newStartAt: Date) {
    const booking = await this.load(bookingId);
    if (!(newStartAt instanceof Date) || Number.isNaN(newStartAt.getTime())) {
      throw new BadRequestException('A valid new start time is required');
    }
    const hours = Math.max(1, Number(booking.estimatedHours || 4));
    const endAt = new Date(newStartAt.getTime() + hours * 3_600_000);
    const conflicts: any[] = [];
    if (booking.vehicleId) {
      const allocationConflicts = await this.allocations.conflicts(
        booking.companyId,
        String(booking.vehicleId),
        newStartAt,
        endAt,
        String(booking._id),
      );
      for (const row of allocationConflicts) {
        conflicts.push({
          resource: 'vehicle',
          resourceId: String(booking.vehicleId),
          source: row.source,
          sourceId: String(row.sourceId),
          startAt: row.startAt,
          endAt: row.endAt,
        });
      }
    }
    const assets = [
      ...(booking.vehicleId ? [{ assetType: 'vehicle', assetId: String(booking.vehicleId) }] : []),
      ...(booking.driverId ? [{ assetType: 'driver', assetId: String(booking.driverId) }] : []),
    ];
    for (const asset of assets) {
      const slot: any = await this.bookings.db.collection('availability_slots').findOne({
        companyId: booking.companyId,
        assetType: asset.assetType,
        assetId: asset.assetId,
        startAt: newStartAt,
        status: 'booked',
        bookingId: { $ne: String(booking._id) },
      });
      if (slot) {
        conflicts.push({
          resource: asset.assetType,
          resourceId: asset.assetId,
          reason: 'availability slot already held',
          bookingId: slot.bookingId,
        });
      }
    }
    return {
      available: conflicts.length === 0,
      startAt: newStartAt,
      endAt,
      conflicts,
    };
  }

  /** Expand the no-show sweep to every pre-ride state. */
  async markNoShows(
    graceMinutes = Number(process.env.NO_SHOW_GRACE_MINUTES || 120),
    companyId?: string,
  ): Promise<number> {
    const cutoff = new Date(Date.now() - Math.max(0, graceMinutes) * 60000);
    const rows: any[] = await this.bookings.find({
      ...(companyId ? { companyId } : {}),
      status: { $in: ['Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived'] },
      scheduledAt: { $lt: cutoff },
      // Guest checkouts are expired by the abandoned-payment sweep instead.
      publicBooking: { $ne: true },
    }).limit(300);
    let changed = 0;
    for (const booking of rows) {
      if (booking.pickupHandover?.status === 'approved' || booking.pickupHandover?.completedAt) continue;
      try {
        const patch: any = {};
        try {
          const config: any = await this.branchConfig.resolve(booking.companyId, booking.branchId);
          const effective = config?.effective ?? {};
          const percent = Math.max(0, Math.min(100, Number(effective.noShowPenaltyPercent ?? 0)));
          const fee = Math.max(0, Number(effective.noShowFeeINR ?? 0));
          const deposit = Math.max(0, Number(booking.depositAmount || 0));
          const penalty = Math.min(deposit, Math.round((deposit * percent) / 100 + fee));
          if (percent > 0 || fee > 0) {
            patch.noShowPenalty = {
              percent,
              feeINR: fee,
              penaltyAmountINR: penalty,
              depositAmountINR: deposit,
              appliedAt: new Date(),
              automatic: true,
            };
            if (booking.depositStatus === 'held' && penalty > 0) {
              patch.depositStatus = 'forfeited';
              patch.depositReleasedAt = new Date();
              patch.depositNotes = `No-show penalty: ₹${penalty}`;
            }
          }
        } catch {
          // Policy lookup must never block the sweep.
        }
        patch.cancellation = {
          ...(booking.cancellation || {}),
          reason: `Automatic no-show after ${graceMinutes} minutes`,
          cancelledAt: new Date(),
          automatic: true,
          source: 'no_show_sweep',
        };
        await this.transition(booking, 'No Show', {
          actorId: 'scheduler',
          actorRole: 'SYSTEM',
          reason: `Automatic no-show after ${graceMinutes} minutes`,
          source: 'no_show_sweep',
          patch,
        });
        changed += 1;
      } catch (error: any) {
        // A concurrent transition or a conflict must not abort the batch.
        this.logger.warn(`No-show sweep skipped ${booking.bookingNumber}: ${error?.message ?? error}`);
      }
    }
    return changed;
  }

  /** Cancel guest bookings whose payment window expired before any payment. */
  async sweepAbandonedBookings(ttlMinutes = 30, companyId?: string): Promise<number> {
    const cutoff = new Date(Date.now() - Math.max(5, ttlMinutes) * 60000);
    const rows: any[] = await this.bookings.find({
      ...(companyId ? { companyId } : {}),
      status: 'Pending',
      createdAt: { $lt: cutoff },
      $and: [
        { $or: [{ publicBooking: true }, { notes: 'Public self-service booking' }] },
        {
          $or: [
            { 'paymentSummary.paid': 0 },
            { 'paymentSummary.paid': null },
            { 'paymentSummary.paid': { $exists: false } },
          ],
        },
      ],
    }).limit(200);
    let changed = 0;
    for (const booking of rows) {
      const paid = await this.payments.countDocuments({
        companyId: booking.companyId,
        bookingId: String(booking._id),
        status: { $in: ['Paid', 'Partially Refunded'] },
      });
      if (paid > 0) continue;
      try {
        await this.transition(booking, 'Cancelled', {
          actorId: 'scheduler',
          actorRole: 'SYSTEM',
          reason: `Guest payment window expired after ${ttlMinutes} minutes`,
          source: 'abandoned_guest_sweep',
          cancellation: {
            reason: 'Guest payment window expired',
            cancelledAt: new Date(),
            by: 'system',
            source: 'abandoned_guest_sweep',
          },
        });
        changed += 1;
      } catch (error: any) {
        this.logger.warn(`Abandoned sweep skipped ${booking.bookingNumber}: ${error?.message ?? error}`);
      }
    }
    return changed;
  }

  /**
   * Self-healing pass:
   *  - release terminal bookings that never got a release timestamp
   *  - recreate missing vehicle allocations for active bookings
   *  - re-derive vehicle status from the allocation ledger
   *  - repair driver status for active / idle bookings
   */
  async reconcileCompany(companyId: string) {
    const result = {
      companyId,
      terminalReleased: 0,
      allocationsBackfilled: 0,
      slotsBackfilled: 0,
      vehiclesReconciled: 0,
      driversRepaired: 0,
    };

    const terminal: any[] = await this.bookings.find({
      companyId,
      status: { $in: TERMINAL_BOOKING_STATUSES },
      $or: [{ assetsReleasedAt: { $exists: false } }, { assetsReleasedAt: null }],
    }).limit(200);
    for (const booking of terminal) {
      await this.release(booking, 'reconciler');
      result.terminalReleased += 1;
    }

    const active: any[] = await this.bookings.find({
      companyId,
      status: { $in: ACTIVE_BOOKING_STATUSES },
      vehicleId: { $exists: true, $ne: null },
      scheduledAt: { $exists: true, $ne: null },
    }).limit(500);
    for (const booking of active) {
      const start = new Date(booking.scheduledAt);
      if (Number.isNaN(start.getTime())) continue;
      const end = new Date(start.getTime() + Math.max(1, Number(booking.estimatedHours || 4)) * 3_600_000);
      const existing = await this.allocationsModel.findOne({
        companyId,
        source: 'booking',
        sourceId: String(booking._id),
        assetId: String(booking.vehicleId),
        status: 'active',
      }).lean();
      if (!existing) {
        await this.allocations.reserve({
          companyId,
          branchId: booking.branchId,
          assetId: String(booking.vehicleId),
          source: 'booking',
          sourceId: String(booking._id),
          startAt: start,
          endAt: end,
          metadata: { status: booking.status, reconciledAt: new Date().toISOString() },
        });
        result.allocationsBackfilled += 1;
      } else {
        await this.allocationsModel.updateOne(
          { _id: existing._id },
          { $set: { 'metadata.status': booking.status, startAt: start, endAt: end } },
        );
      }
    }

    const vehicles = await this.allocations.reconcile(companyId);
    result.vehiclesReconciled = vehicles.vehiclesChecked;

    // Backfill missing booked availability slots for active assignments. The
    // seeded/imported records can predate slot creation; the ledger must still
    // answer "which booking owns this vehicle at this time?".
    for (const booking of active) {
      const hasSlot = (await listBookingAvailabilitySlots(this.bookings.db, String(booking._id))).some(
        (slot) => slot.assetType === 'vehicle' && String(slot.assetId) === String(booking.vehicleId),
      );
      if (hasSlot) continue;
      const start = new Date(booking.scheduledAt);
      if (Number.isNaN(start.getTime())) continue;
      const end = new Date(start.getTime() + Math.max(1, Number(booking.estimatedHours || 4)) * 3_600_000);
      try {
        const reservation = await reserveAvailabilitySlots(this.bookings.db, {
          companyId,
          branchId: booking.branchId,
          startAt: start,
          endAt: end,
          assets: [{ assetType: 'vehicle', assetId: String(booking.vehicleId) }],
        });
        await markAvailabilitySlotsBooked(
          this.bookings.db,
          reservation.reservationId,
          String(booking._id),
        );
        result.slotsBackfilled += 1;
      } catch (error: any) {
        this.logger.warn(
          `Slot backfill skipped ${booking.bookingNumber}: ${error?.message ?? error}`,
        );
      }
    }

    // Drivers on an active trip must not be left Available; idle assigned
    // drivers must not stay Assigned forever. Preserve intentional Off Duty,
    // On Leave and Inactive states when there is no active assignment.
    const drivers: any[] = await this.drivers.find({
      companyId,
      status: { $ne: 'deleted' },
    }).lean();
    for (const driver of drivers) {
      const activeTrip = await this.bookings.findOne({
        companyId,
        driverId: String(driver._id),
        status: { $in: ['Ride Started', 'Ride In Progress'] },
      }).select('_id').lean();
      if (activeTrip) {
        if (driver.status !== 'On Duty') {
          await this.drivers.updateOne(
            { _id: driver._id },
            { $set: { status: 'On Duty', availability: false } },
          );
          result.driversRepaired += 1;
        }
        continue;
      }
      const assigned = await this.bookings.findOne({
        companyId,
        driverId: String(driver._id),
        status: { $in: ['Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived'] },
      }).select('_id').lean();
      if (!assigned && ['Off Duty', 'On Leave', 'Inactive'].includes(String(driver.status))) {
        continue;
      }
      const next = assigned ? 'Assigned' : 'Available';
      if (next !== driver.status) {
        await this.drivers.updateOne(
          { _id: driver._id },
          { $set: { status: next, availability: next === 'Available' } },
        );
        result.driversRepaired += 1;
      }
    }

    return result;
  }

  async reconcileAll(): Promise<{ companies: number; results: any[] }> {
    const companyIds: string[] = await this.bookings.db.collection('tenants').distinct('companyId');
    const results = [];
    for (const companyId of companyIds.filter(Boolean)) {
      results.push(await this.reconcileCompany(companyId));
    }
    return { companies: results.length, results };
  }
}
