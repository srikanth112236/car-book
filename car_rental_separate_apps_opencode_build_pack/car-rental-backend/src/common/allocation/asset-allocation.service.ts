import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AssetAllocation, AssetAllocationDocument } from './asset-allocation.schema';
import { Vehicle, VehicleDocument } from '../../fleet/schemas/vehicle.schema';

const ACTIVE_SUB_STATUSES = ['Active', 'PendingSwap', 'PendingConfirmation', 'PendingReturn'];
const ACTIVE_BOOKING_STATUSES = [
  'Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived',
  'Ride Started', 'Ride In Progress',
];

@Injectable()
export class AssetAllocationService {
  private readonly logger = new Logger(AssetAllocationService.name);

  constructor(
    @InjectModel(AssetAllocation.name) private readonly allocations: Model<AssetAllocationDocument>,
    @InjectModel(Vehicle.name) private readonly vehicles: Model<VehicleDocument>,
  ) {}

  async reserve(input: {
    companyId: string;
    branchId?: string;
    assetType?: string;
    assetId: string;
    source: string;
    sourceId: string;
    startAt: Date;
    endAt: Date;
    metadata?: Record<string, any>;
    session?: any;
  }) {
    if (!input.assetId || !input.startAt || !input.endAt || input.endAt <= input.startAt) return null;
    const allocation = await this.allocations.findOneAndUpdate(
      { companyId: input.companyId, source: input.source, sourceId: input.sourceId },
      {
        $set: {
          branchId: input.branchId,
          assetType: input.assetType || 'vehicle',
          assetId: String(input.assetId),
          startAt: input.startAt,
          endAt: input.endAt,
          status: 'active',
          metadata: input.metadata ?? {},
        },
        $setOnInsert: { companyId: input.companyId },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true, ...(input.session ? { session: input.session } : {}) },
    );
    await this.refreshVehicleStatus(input.companyId, String(input.assetId));
    return allocation;
  }

  async release(source: string, sourceId: string) {
    const rows = await this.allocations.find({ source, sourceId: String(sourceId), status: 'active' }).lean();
    await this.allocations.updateMany(
      { source, sourceId: String(sourceId), status: 'active' },
      { $set: { status: 'released', releasedAt: new Date() } },
    );
    const assets = new Map<string, string>();
    for (const row of rows) assets.set(String(row.assetId), String(row.companyId));
    for (const [assetId, companyId] of assets) await this.refreshVehicleStatus(companyId, assetId);
  }

  async releaseAsset(companyId: string, assetId: string, sourceId?: string) {
    const filter: any = { companyId, assetId: String(assetId), status: 'active' };
    if (sourceId) filter.sourceId = String(sourceId);
    await this.allocations.updateMany(
      filter,
      { $set: { status: 'released', releasedAt: new Date() } },
    );
    await this.refreshVehicleStatus(companyId, String(assetId));
  }

  /** Keep the allocation metadata in step with a booking status transition. */
  async updateBookingStatus(companyId: string, bookingId: string, status: string) {
    const row: any = await this.allocations.findOne({
      companyId,
      source: 'booking',
      sourceId: String(bookingId),
      status: 'active',
    }).select('assetId').lean();
    if (!row?.assetId) return;
    await this.allocations.updateMany(
      { companyId, source: 'booking', sourceId: String(bookingId), status: 'active' },
      { $set: { 'metadata.status': status } },
    );
    await this.refreshVehicleStatus(companyId, String(row.assetId));
  }

  async moveAssetBranch(companyId: string, assetId: string, branchId?: string) {
    await this.allocations.updateMany(
      { companyId, assetId: String(assetId), status: 'active' },
      { $set: { branchId } },
    );
  }

  private statusForActiveAllocations(rows: any[]): string | null {
    const now = Date.now();
    const current = rows.filter((row) => {
      const start = new Date(row.startAt).getTime();
      const end = new Date(row.endAt).getTime();
      return row.status === 'active' && start <= now && end > now;
    });
    if (current.some((row) => ['maintenance', 'breakdown'].includes(String(row.metadata?.type)) || row.source === 'maintenance')) {
      return 'Maintenance';
    }
    // An operator may start a trip before the scheduled window, or leave an
    // active assignment in place across the scheduled start. The booking
    // status is authoritative for the vehicle's operational state.
    const operationalBooking = rows.find(
      (row) =>
        row.status === 'active' &&
        row.source === 'booking' &&
        ['Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'].includes(
          String(row.metadata?.status || ''),
        ),
    );
    if (operationalBooking) {
      const bookingStatus = String(operationalBooking.metadata?.status || '');
      return ['Ride Started', 'Ride In Progress'].includes(bookingStatus) ? 'On Trip' : 'Assigned';
    }
    if (current.some((row) => row.source === 'booking')) {
      const bookingStatus = String(current.find((row) => row.source === 'booking')?.metadata?.status || '');
      return ['Ride Started', 'Ride In Progress'].includes(bookingStatus) ? 'On Trip' : 'Assigned';
    }
    if (current.some((row) => row.source === 'caas')) return 'Assigned';
    if (current.length > 0) return 'Reserved';
    if (rows.some((row) => row.status === 'active' && new Date(row.startAt).getTime() > now)) return 'Reserved';
    return 'Available';
  }

  /**
   * Derive vehicle status from the allocation ledger. Retired and Inactive
   * assets are never resurrected by a stale allocation.
   */
  async refreshVehicleStatus(companyId: string, assetId: string) {
    try {
      const vehicle: any = await this.vehicles.findOne({ _id: assetId, companyId });
      if (!vehicle || ['Retired', 'Inactive'].includes(String(vehicle.status))) return vehicle;
      const rows: any[] = await this.allocations.find({
        companyId,
        assetId: String(assetId),
        status: 'active',
      }).lean();
      const nextStatus = this.statusForActiveAllocations(rows);
      if (nextStatus && vehicle.status !== nextStatus) {
        vehicle.status = nextStatus;
        await vehicle.save();
      }
      return vehicle;
    } catch (err: any) {
      this.logger.warn(`allocations: vehicle status refresh failed for ${assetId}: ${err?.message}`);
      return null;
    }
  }

  async reconcile(companyId: string) {
    const vehicleIds = await this.allocations.distinct('assetId', { companyId });
    for (const id of vehicleIds) await this.refreshVehicleStatus(companyId, String(id));
    return { success: true, vehiclesChecked: vehicleIds.length };
  }

  async conflicts(companyId: string, vehicleId: string, startAt: Date, endAt: Date, excludeSourceId?: string) {
    const filter: any = {
      companyId,
      assetId: String(vehicleId),
      status: 'active',
      startAt: { $lt: endAt },
      endAt: { $gt: startAt },
    };
    if (excludeSourceId) filter.sourceId = { $ne: String(excludeSourceId) };
    return this.allocations.find(filter).sort({ startAt: 1 }).limit(20).lean();
  }

  list(companyId: string, q: any = {}) {
    const filter: any = { companyId };
    if (q.assetId) filter.assetId = String(q.assetId);
    if (q.status) filter.status = String(q.status);
    if (q.source) filter.source = String(q.source);
    return this.allocations.find(filter).sort({ startAt: -1 }).limit(Math.min(Number(q.limit) || 200, 500)).lean();
  }

  async backfill(companyId?: string) {
    const db = (this.allocations as any).db;
    const companyFilter = companyId ? { companyId } : {};
    let bookings = 0;
    let subscriptions = 0;
    let blocks = 0;
    let maintenance = 0;

    const bookingRows = await db.collection('bookings').find({
      ...companyFilter,
      vehicleId: { $exists: true, $ne: null },
      status: { $in: ACTIVE_BOOKING_STATUSES },
    }).project({ companyId: 1, branchId: 1, vehicleId: 1, scheduledAt: 1, estimatedHours: 1, status: 1 }).limit(10000).toArray();
    for (const row of bookingRows) {
      const start = row.scheduledAt ? new Date(row.scheduledAt) : null;
      if (!start || Number.isNaN(start.getTime())) continue;
      const end = new Date(start.getTime() + Math.max(1, Number(row.estimatedHours || 4)) * 3600_000);
      await this.reserve({
        companyId: String(row.companyId),
        branchId: row.branchId,
        assetId: String(row.vehicleId),
        source: 'booking',
        sourceId: String(row._id),
        startAt: start,
        endAt: end,
        metadata: { status: row.status, backfilledAt: new Date().toISOString() },
      });
      bookings += 1;
    }

    const subRows = await db.collection('customersubscriptions').find({
      ...companyFilter,
      currentVehicleId: { $exists: true, $ne: null },
      status: { $in: ACTIVE_SUB_STATUSES },
    }).project({ companyId: 1, branchId: 1, currentVehicleId: 1, currentPeriodStart: 1, currentPeriodEnd: 1, status: 1 }).limit(10000).toArray();
    for (const row of subRows) {
      const start = row.currentPeriodStart ? new Date(row.currentPeriodStart) : new Date();
      const end = row.currentPeriodEnd ? new Date(row.currentPeriodEnd) : new Date(start.getTime() + 30 * 86400000);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) continue;
      await this.reserve({
        companyId: String(row.companyId),
        branchId: row.branchId,
        assetId: String(row.currentVehicleId),
        source: 'caas',
        sourceId: String(row._id),
        startAt: start,
        endAt: end,
        metadata: { status: row.status, backfilledAt: new Date().toISOString() },
      });
      subscriptions += 1;
    }

    const blockRows = await db.collection('vehicleblocks').find({
      ...companyFilter,
      vehicleId: { $exists: true, $ne: null },
    }).project({ companyId: 1, branchId: 1, vehicleId: 1, startAt: 1, endAt: 1, type: 1, reason: 1 }).limit(10000).toArray();
    for (const row of blockRows) {
      const start = row.startAt ? new Date(row.startAt) : null;
      const end = row.endAt ? new Date(row.endAt) : null;
      if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) continue;
      await this.reserve({
        companyId: String(row.companyId),
        branchId: row.branchId,
        assetId: String(row.vehicleId),
        source: 'block',
        sourceId: String(row._id),
        startAt: start,
        endAt: end,
        metadata: { type: row.type, reason: row.reason, blockId: String(row._id), backfilledAt: new Date().toISOString() },
      });
      blocks += 1;
    }

    const maintenanceRows = await db.collection('maintenanceorders').find({
      ...companyFilter,
      vehicleId: { $exists: true, $ne: null },
      status: { $in: ['Open', 'In Progress'] },
      blockId: { $exists: false },
    }).project({ companyId: 1, branchId: 1, vehicleId: 1, downtimeStart: 1, downtimeEnd: 1, scheduledAt: 1, status: 1 }).limit(10000).toArray();
    for (const row of maintenanceRows) {
      const start = row.downtimeStart ? new Date(row.downtimeStart) : row.scheduledAt ? new Date(row.scheduledAt) : null;
      const end = row.downtimeEnd ? new Date(row.downtimeEnd) : start ? new Date(start.getTime() + 4 * 3600_000) : null;
      if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) continue;
      await this.reserve({
        companyId: String(row.companyId),
        branchId: row.branchId,
        assetId: String(row.vehicleId),
        source: 'maintenance',
        sourceId: String(row._id),
        startAt: start,
        endAt: end,
        metadata: { type: 'maintenance', status: row.status, backfilledAt: new Date().toISOString() },
      });
      maintenance += 1;
    }

    await this.reconcile(companyId || '').catch(() => null);
    return { success: true, bookings, subscriptions, blocks, maintenance, total: bookings + subscriptions + blocks + maintenance };
  }
}
