import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import {
  AssetAllocation,
  AssetAllocationDocument,
} from '../common/allocation/asset-allocation.schema';
import {
  BookingStateService,
  ACTIVE_BOOKING_STATUSES,
  TERMINAL_BOOKING_STATUSES,
} from '../bookings/booking-state.service';
import { RealtimeMetricsService } from '../common/metrics/realtime-metrics.service';
import { PilotReport, PilotReportDocument } from './schemas/pilot-report.schema';

const STUCK_GRACE_MS = 5 * 60_000;

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function safeArray(value: any[] | undefined, limit = 100) {
  return (value ?? []).slice(0, limit);
}

@Injectable()
export class PilotReconciliationService {
  private readonly logger = new Logger(PilotReconciliationService.name);

  constructor(
    @InjectModel(Booking.name) private readonly bookings: Model<BookingDocument>,
    @InjectModel(Vehicle.name) private readonly vehicles: Model<VehicleDocument>,
    @InjectModel(Driver.name) private readonly drivers: Model<DriverDocument>,
    @InjectModel(AssetAllocation.name)
    private readonly allocations: Model<AssetAllocationDocument>,
    @InjectModel(PilotReport.name)
    private readonly reports: Model<PilotReportDocument>,
    private readonly state: BookingStateService,
    private readonly realtimeMetrics: RealtimeMetricsService,
  ) {}

  private bookingWindow(booking: any) {
    const start = booking?.scheduledAt ? new Date(booking.scheduledAt).getTime() : NaN;
    if (!Number.isFinite(start)) return null;
    const hours = Math.max(1, Number(booking?.estimatedHours || 4));
    return { start, end: start + hours * 3_600_000 };
  }

  private findDoubleBookings(bookings: any[]) {
    const byVehicle = new Map<string, any[]>();
    for (const booking of bookings) {
      if (!booking.vehicleId) continue;
      const window = this.bookingWindow(booking);
      if (!window) continue;
      const key = String(booking.vehicleId);
      const rows = byVehicle.get(key) ?? [];
      rows.push({ booking, window });
      byVehicle.set(key, rows);
    }
    const collisions: any[] = [];
    for (const [vehicleId, rows] of byVehicle) {
      for (let i = 0; i < rows.length; i += 1) {
        for (let j = i + 1; j < rows.length; j += 1) {
          const a = rows[i];
          const b = rows[j];
          if (a.window.start < b.window.end && b.window.start < a.window.end) {
            collisions.push({
              vehicleId,
              a: { id: String(a.booking._id), number: a.booking.bookingNumber, status: a.booking.status },
              b: { id: String(b.booking._id), number: b.booking.bookingNumber, status: b.booking.status },
            });
          }
        }
      }
    }
    return collisions;
  }

  private slotKey(assetType: string, assetId: string, startAt: Date | string) {
    return `${assetType}:${assetId}:${new Date(startAt).toISOString()}`;
  }

  /**
   * Read-only consistency snapshot. No writes, so it is safe to call from the
   * pilot status endpoint.
   */
  async snapshot(companyId: string) {
    const now = Date.now();
    const [bookings, vehicles, drivers, allocations, slots] = await Promise.all([
      this.bookings.find({ companyId, status: { $in: ACTIVE_BOOKING_STATUSES } }).lean(),
      this.vehicles.find({ companyId }).select('registrationNumber status').lean(),
      this.drivers
        .find({ companyId, status: { $ne: 'deleted' } })
        .select('name status availability')
        .lean(),
      this.allocations
        .find({ companyId, source: 'booking', status: 'active' })
        .select('sourceId assetId startAt endAt metadata')
        .lean(),
      this.bookings.db
        .collection('availability_slots')
        .find({ companyId })
        .project({ assetType: 1, assetId: 1, startAt: 1, status: 1, bookingId: 1 })
        .toArray(),
    ]);

    const activeById = new Map(bookings.map((b: any) => [String(b._id), b]));
    const allocationByBooking = new Map<string, any>();
    for (const row of allocations as any[]) {
      allocationByBooking.set(String(row.sourceId), row);
    }

    const doubleBookings = this.findDoubleBookings(bookings as any[]);

    const slotKeys = new Map<string, number>();
    for (const slot of slots as any[]) {
      if (slot.status !== 'booked' || !slot.startAt) continue;
      const key = this.slotKey(slot.assetType, slot.assetId, slot.startAt);
      slotKeys.set(key, (slotKeys.get(key) ?? 0) + 1);
    }
    const doubleSlots = [...slotKeys.entries()]
      .filter(([, count]) => count > 1)
      .map(([key, count]) => ({ key, count }));

    const allocationMismatches: any[] = [];
    for (const booking of bookings as any[]) {
      if (!booking.vehicleId) continue;
      const row = allocationByBooking.get(String(booking._id));
      if (!row) {
        allocationMismatches.push({
          type: 'missing_allocation',
          bookingId: String(booking._id),
          bookingNumber: booking.bookingNumber,
          vehicleId: String(booking.vehicleId),
        });
      } else if (String(row.assetId) !== String(booking.vehicleId)) {
        allocationMismatches.push({
          type: 'wrong_vehicle_allocation',
          bookingId: String(booking._id),
          expected: String(booking.vehicleId),
          actual: String(row.assetId),
        });
      }
    }
    for (const row of allocations as any[]) {
      if (!activeById.has(String(row.sourceId))) {
        allocationMismatches.push({
          type: 'orphan_allocation',
          allocationId: String(row._id),
          bookingId: String(row.sourceId),
          assetId: String(row.assetId),
        });
      }
    }

    const bookingByVehicle = new Map<string, any[]>();
    for (const booking of bookings as any[]) {
      if (!booking.vehicleId) continue;
      const key = String(booking.vehicleId);
      bookingByVehicle.set(key, [...(bookingByVehicle.get(key) ?? []), booking]);
    }
    const vehicleMismatches: any[] = [];
    const stuckVehicles: any[] = [];
    for (const vehicle of vehicles as any[]) {
      const rows = bookingByVehicle.get(String(vehicle._id)) ?? [];
      const onTrip = rows.some((b) => ['Ride Started', 'Ride In Progress'].includes(String(b.status)));
      const allocation = (allocations as any[]).find((a) => String(a.assetId) === String(vehicle._id));
      const expected = onTrip
        ? 'On Trip'
        : rows.length
          ? 'Assigned'
          : allocation
            ? 'Reserved'
            : 'Available';
      if (['Retired', 'Inactive', 'Maintenance'].includes(String(vehicle.status))) continue;
      if (String(vehicle.status) !== expected) {
        vehicleMismatches.push({
          vehicleId: String(vehicle._id),
          registrationNumber: vehicle.registrationNumber,
          actual: vehicle.status,
          expected,
        });
      }
      if (
        ['Assigned', 'On Trip', 'Reserved'].includes(String(vehicle.status)) &&
        rows.length === 0 &&
        !allocation
      ) {
        stuckVehicles.push({
          vehicleId: String(vehicle._id),
          registrationNumber: vehicle.registrationNumber,
          status: vehicle.status,
        });
      }
    }

    const bookingByDriver = new Map<string, any[]>();
    for (const booking of bookings as any[]) {
      if (!booking.driverId) continue;
      const key = String(booking.driverId);
      bookingByDriver.set(key, [...(bookingByDriver.get(key) ?? []), booking]);
    }
    const driverMismatches: any[] = [];
    const stuckDrivers: any[] = [];
    for (const driver of drivers as any[]) {
      const rows = bookingByDriver.get(String(driver._id)) ?? [];
      const onTrip = rows.some((b) => ['Ride Started', 'Ride In Progress'].includes(String(b.status)));
      const resting = ['Off Duty', 'On Leave', 'Inactive'].includes(String(driver.status));
      const expected = onTrip ? 'On Duty' : rows.length ? 'Assigned' : resting ? String(driver.status) : 'Available';
      if (String(driver.status) !== expected) {
        driverMismatches.push({
          driverId: String(driver._id),
          name: driver.name,
          actual: driver.status,
          expected,
        });
      }
      if (
        ['Assigned', 'On Duty', 'On Trip'].includes(String(driver.status)) &&
        rows.length === 0
      ) {
        stuckDrivers.push({ driverId: String(driver._id), name: driver.name, status: driver.status });
      }
    }

    const slotMismatches: any[] = [];
    for (const booking of bookings as any[]) {
      if (!booking.vehicleId || !booking.scheduledAt) continue;
      const key = this.slotKey('vehicle', String(booking.vehicleId), booking.scheduledAt);
      if (!slotKeys.has(key)) {
        slotMismatches.push({
          type: 'missing_booked_slot',
          bookingId: String(booking._id),
          bookingNumber: booking.bookingNumber,
          assetType: 'vehicle',
          assetId: String(booking.vehicleId),
        });
      }
    }
    const activeBookingIds = new Set(bookings.map((b: any) => String(b._id)));
    const terminalWithSlots = new Set<string>();
    for (const slot of slots as any[]) {
      if (slot.status !== 'booked' || !slot.bookingId) continue;
      if (!activeBookingIds.has(String(slot.bookingId))) {
        terminalWithSlots.add(String(slot.bookingId));
      }
    }
    for (const bookingId of terminalWithSlots) {
      slotMismatches.push({ type: 'terminal_booking_slot', bookingId });
    }

    const terminalStuck = await this.bookings
      .find(
        {
          companyId,
          status: { $in: TERMINAL_BOOKING_STATUSES },
          $or: [{ assetsReleasedAt: { $exists: false } }, { assetsReleasedAt: null }],
        },
        { _id: 1, bookingNumber: 1, status: 1, updatedAt: 1, completedAt: 1, cancellation: 1 },
      )
      .limit(200)
      .lean();
    const stuckTerminal = (terminalStuck as any[]).filter((row) => {
      const stamp = row.completedAt || row.cancellation?.cancelledAt || row.updatedAt || now;
      return now - new Date(stamp).getTime() > STUCK_GRACE_MS;
    });

    return {
      checkedAt: new Date().toISOString(),
      companyId,
      counts: {
        activeBookings: bookings.length,
        vehicles: vehicles.length,
        drivers: drivers.length,
        activeAllocations: allocations.length,
        bookedSlots: slotKeys.size,
      },
      doubleBookings: safeArray(doubleBookings),
      doubleSlots: safeArray(doubleSlots),
      allocationMismatches: safeArray(allocationMismatches),
      vehicleMismatches: safeArray(vehicleMismatches),
      driverMismatches: safeArray(driverMismatches),
      slotMismatches: safeArray(slotMismatches),
      stuckVehicles: safeArray(stuckVehicles),
      stuckDrivers: safeArray(stuckDrivers),
      stuckTerminalBookings: safeArray(
        stuckTerminal.map((row) => ({
          bookingId: String(row._id),
          bookingNumber: row.bookingNumber,
          status: row.status,
        })),
      ),
    };
  }

  private latestPenTestEvidence() {
    try {
      const dir = process.env.PILOT_EVIDENCE_DIR || 'backups';
      if (!existsSync(dir)) return null;
      const files = readdirSync(dir)
        .filter((name) => /^pen-cross-tenant-.*\.json$/.test(name))
        .sort()
        .reverse();
      if (!files.length) return null;
      const file = join(dir, files[0]);
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      const checkedAt = parsed?.checkedAt ? new Date(parsed.checkedAt).getTime() : NaN;
      const maxAgeHours = Number(process.env.PILOT_PEN_MAX_AGE_HOURS || 24);
      const fresh = Number.isFinite(checkedAt) && Date.now() - checkedAt <= maxAgeHours * 3_600_000;
      return {
        file,
        checkedAt: parsed?.checkedAt,
        leaks: Number(parsed?.leaks ?? -1),
        passed: Boolean(parsed?.passed),
        fresh,
      };
    } catch {
      return null;
    }
  }

  async reconcile(companyId: string, actorId?: string) {
    const before = await this.snapshot(companyId);
    let healing: any;
    try {
      healing = await this.state.reconcileCompany(companyId);
    } catch (error: any) {
      this.logger.warn(`Pilot healing pass failed: ${error?.message ?? error}`);
      healing = { error: String(error?.message ?? error) };
    }
    const after = await this.snapshot(companyId);
    const realtime = this.realtimeMetrics.snapshot();
    const pen = this.latestPenTestEvidence();

    const eventDeliveryOk = realtime.enoughSamples
      ? realtime.p95Ms <= realtime.thresholdMs
      : true;
    const crossTenantOk = Boolean(pen?.fresh && pen?.passed && pen?.leaks === 0);

    const metrics = {
      doubleBookings: after.doubleBookings.length,
      doubleSlots: after.doubleSlots.length,
      allocationMismatches: after.allocationMismatches.length,
      vehicleStatusMismatches: after.vehicleMismatches.length,
      driverStatusMismatches: after.driverMismatches.length,
      slotMismatches: after.slotMismatches.length,
      stuckVehicles: after.stuckVehicles.length,
      stuckDrivers: after.stuckDrivers.length,
      stuckTerminalBookings: after.stuckTerminalBookings.length,
      stuckAssets:
        after.stuckVehicles.length +
        after.stuckDrivers.length +
        after.stuckTerminalBookings.length,
      eventDelivery: {
        samples: realtime.sampleSize,
        enoughSamples: realtime.enoughSamples,
        p95Ms: realtime.p95Ms,
        thresholdMs: realtime.thresholdMs,
        ok: eventDeliveryOk,
      },
      crossTenant: {
        evidenceAt: pen?.checkedAt ?? null,
        leaks: pen?.leaks ?? null,
        fresh: pen?.fresh ?? false,
        ok: crossTenantOk,
      },
    };

    const passed =
      metrics.doubleBookings === 0 &&
      metrics.stuckAssets === 0 &&
      eventDeliveryOk &&
      crossTenantOk;

    const report = await this.reports.findOneAndUpdate(
      { companyId, date: dayKey() },
      {
        $set: {
          passed,
          metrics,
          before,
          after,
          healing,
          evidence: {
            realtime,
            penTest: pen,
          },
          createdBy: actorId,
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    ).lean();

    this.logger.log(
      `Pilot reconciliation ${companyId} ${dayKey()}: ${passed ? 'PASS' : 'FAIL'} ` +
        `(double=${metrics.doubleBookings}, stuck=${metrics.stuckAssets}, ` +
        `p95=${metrics.eventDelivery.p95Ms}ms, leaks=${metrics.crossTenant.leaks})`,
    );
    return report;
  }

  async latest(companyId: string) {
    return this.reports.findOne({ companyId }).sort({ date: -1 }).lean();
  }

  async history(companyId: string, limit = 30) {
    return this.reports
      .find({ companyId })
      .sort({ date: -1 })
      .limit(Math.min(Math.max(Number(limit) || 30, 1), 90))
      .lean();
  }
}
