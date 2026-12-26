import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DeliveryJob, type DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import { Ride, type RideDocument } from '../../rides/rides/schemas/ride.schema';
import {
  DEFAULT_COMMISSION_SLAB_MODE,
  DEFAULT_COMMISSION_SLABS,
  normalizeCommissionSlabs,
  resolveCommissionRate,
  type CommissionSlabMode,
  type CommissionSlabTier,
} from './commission-slabs.rules';
import {
  DEFAULT_PARCEL_MIN_VALUE_PAISE,
} from './reward-eligibility.rules';
import {
  resolveRewardPeriodBounds,
  rewardPeriodKey,
} from './reward-periods.rules';
import { CommissionSlabConfig, type CommissionSlabConfigDocument } from './schemas/commission-slab-config.schema';
import { FreeDayActivation, type FreeDayActivationDocument } from './schemas/free-day-activation.schema';
import { FreeDayCredit, type FreeDayCreditDocument } from './schemas/free-day-credit.schema';
import { RewardProgram, type RewardProgramDocument } from './schemas/reward-program.schema';
import {
  isRewardsV3QualifyingParcelJob,
  isRewardsV3QualifyingRide,
} from './reward-v3.rules';
import {
  kwiqdoCommissionSlabsForVehicle,
  resolveKwiqdoVehicleCategory,
  type KwiqdoVehicleCategory,
} from '../../rides/pricing/ride-kwiqdo.rules';

export interface ResolvedCommissionSnapshot {
  companyId: string;
  riderId: string;
  istDate: string;
  tripNumber: number;
  rateBps: number;
  baseRateBps: number;
  slabNumber: number;
  slab: CommissionSlabTier;
  mode: CommissionSlabMode;
  freeDayActive: boolean;
  overrideReason?: string;
  activationId?: string;
  configId?: string;
  configVersion?: number;
  effectiveFrom?: string;
  /** Present when resolved from tuned Kwiqdo vehicle-specific slabs. */
  vehicleCategory?: KwiqdoVehicleCategory;
}

export interface CommissionSlabTable {
  mode: CommissionSlabMode;
  slabs: CommissionSlabTier[];
  source: 'config' | 'default';
  configId?: string;
  configVersion?: number;
  effectiveFrom?: string;
  vehicleCategory?: KwiqdoVehicleCategory;
}

export interface CommissionTripCount {
  total: number;
  rides: number;
  qualifyingJobs: number;
  parcelMinValuePaise: number;
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function finiteNonNegative(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

/** Delivery pricing snapshots are stored in rupees; convert to integer paise. */
export function deliveryJobParcelValuePaise(job: any): number {
  const pricing =
    job?.pricingSnapshot && typeof job.pricingSnapshot === 'object' ? job.pricingSnapshot : {};
  const value =
    finiteNonNegative(pricing.total) ??
    finiteNonNegative(pricing.subtotal) ??
    finiteNonNegative(pricing.fare) ??
    0;
  return Math.round(value * 100);
}

/**
 * Runtime commission slab resolver + free-day override (Phase 2).
 *
 * Single source of truth used by ride financials, offer previews, finance
 * summary, delivery job earnings and the captain commission API. Reads the
 * active versioned slab config for the company, falls back to locked defaults,
 * counts qualifying trips for the IST day (completed rides + delivered jobs
 * whose parcel value >= the program threshold) and applies an active
 * commission-free-day activation.
 */
@Injectable()
export class CommissionSlabService {
  constructor(
    @InjectModel(CommissionSlabConfig.name)
    private readonly slabConfigs: Model<CommissionSlabConfigDocument>,
    @InjectModel(RewardProgram.name)
    private readonly programs: Model<RewardProgramDocument>,
    @InjectModel(FreeDayActivation.name)
    private readonly activations: Model<FreeDayActivationDocument>,
    @InjectModel(FreeDayCredit.name)
    private readonly credits: Model<FreeDayCreditDocument>,
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @InjectModel(DeliveryJob.name) private readonly deliveryJobs: Model<DeliveryJobDocument>,
  ) {}

  async getActiveSlabConfig(companyIdInput: string, now: Date = new Date()): Promise<any | null> {
    const companyId = String(companyIdInput ?? '').trim();
    if (!companyId) return null;
    const rows: any[] = await this.slabConfigs
      .find({ companyId, active: true })
      .sort({ version: -1 })
      .lean();
    const list = Array.isArray(rows) ? rows : [];
    const effective = list.find((row) => {
      const from = row?.effectiveFrom ? new Date(row.effectiveFrom).getTime() : 0;
      const to = row?.effectiveTo ? new Date(row.effectiveTo).getTime() : Infinity;
      return from <= now.getTime() && to > now.getTime();
    });
    return effective ?? list[0] ?? null;
  }

  async getSlabTable(
    companyIdInput: string,
    now: Date = new Date(),
    vehicleClass?: unknown,
  ): Promise<CommissionSlabTable> {
    const companyId = String(companyIdInput ?? '').trim();
    const config = await this.getActiveSlabConfig(companyId, now);
    const vehicleCategory =
      vehicleClass !== undefined && vehicleClass !== null && String(vehicleClass).trim() !== ''
        ? resolveKwiqdoVehicleCategory(vehicleClass)
        : null;
    if (config) {
      let slabs: CommissionSlabTier[] = [...DEFAULT_COMMISSION_SLABS];
      try {
        if (Array.isArray(config.slabs) && config.slabs.length > 0) {
          slabs = normalizeCommissionSlabs(config.slabs);
        }
      } catch {
        slabs = [...DEFAULT_COMMISSION_SLABS];
      }
      // A seeded legacy flat default config is superseded for rides by the
      // tuned Kwiqdo vehicle-specific slabs; custom admin slab configs still
      // apply verbatim.
      const isLegacyFlatDefault =
        slabs.length === DEFAULT_COMMISSION_SLABS.length &&
        slabs.every(
          (slab, index) =>
            slab.fromRide === DEFAULT_COMMISSION_SLABS[index].fromRide &&
            slab.toRide === DEFAULT_COMMISSION_SLABS[index].toRide &&
            slab.rateBps === DEFAULT_COMMISSION_SLABS[index].rateBps,
        );
      if (vehicleCategory && isLegacyFlatDefault) {
        return {
          mode: DEFAULT_COMMISSION_SLAB_MODE,
          slabs: kwiqdoCommissionSlabsForVehicle(vehicleCategory).map((slab) => ({
            fromRide: slab.fromRide,
            toRide: slab.toRide,
            rateBps: slab.rateBps,
          })),
          source: 'default',
          vehicleCategory,
        };
      }
      const mode = (String(config.mode ?? DEFAULT_COMMISSION_SLAB_MODE) as CommissionSlabMode);
      return {
        mode:
          mode === 'whole_day_retroactive' || mode === 'marginal_per_ride'
            ? mode
            : DEFAULT_COMMISSION_SLAB_MODE,
        slabs,
        source: 'config',
        ...(config.configId ? { configId: String(config.configId) } : {}),
        ...(config.version !== undefined ? { configVersion: Number(config.version) } : {}),
        ...(config.effectiveFrom
          ? { effectiveFrom: new Date(config.effectiveFrom).toISOString() }
          : {}),
        ...(vehicleCategory ? { vehicleCategory } : {}),
      };
    }
    if (vehicleCategory) {
      // Tuned Kwiqdo vehicle-specific daily marginal slabs.
      return {
        mode: DEFAULT_COMMISSION_SLAB_MODE,
        slabs: kwiqdoCommissionSlabsForVehicle(vehicleCategory).map((slab) => ({
          fromRide: slab.fromRide,
          toRide: slab.toRide,
          rateBps: slab.rateBps,
        })),
        source: 'default',
        vehicleCategory,
      };
    }
    return {
      mode: DEFAULT_COMMISSION_SLAB_MODE,
      slabs: DEFAULT_COMMISSION_SLABS.map((slab) => ({ ...slab })),
      source: 'default',
    };
  }

  private async parcelMinValuePaise(companyId: string): Promise<number> {
    const program: any = await this.programs
      .findOne({ companyId, active: true })
      .sort({ createdAt: -1 })
      .lean();
    const value = Number(program?.parcelMinValuePaise);
    return Number.isFinite(value) && value >= 0
      ? Math.floor(value)
      : DEFAULT_PARCEL_MIN_VALUE_PAISE;
  }

  async getActiveFreeDayActivation(
    companyIdInput: string,
    riderIdInput: string,
    now: Date = new Date(),
  ): Promise<any | null> {
    const companyId = String(companyIdInput ?? '').trim();
    const riderId = String(riderIdInput ?? '').trim();
    if (!companyId || !riderId) return null;
    const istDate = rewardPeriodKey('day', now);
    const row: any = await this.activations
      .findOne({ companyId, riderId, istDate, status: 'active' })
      .lean();
    return plain(row) ?? null;
  }

  /** Count completed rides + delivered qualifying parcel jobs for the IST day. */
  async countQualifyingTripsToday(input: {
    companyId: string;
    riderId: string;
    now?: Date;
    excludeRideId?: string;
    excludeJobId?: string;
  }): Promise<CommissionTripCount> {
    const companyId = String(input?.companyId ?? '').trim();
    const riderId = String(input?.riderId ?? '').trim();
    const now = input?.now instanceof Date && Number.isFinite(input.now.getTime())
      ? input.now
      : new Date();
    const bounds = resolveRewardPeriodBounds('day', now);
    const parcelMinValuePaise = await this.parcelMinValuePaise(companyId);
    if (!companyId || !riderId) {
      return { total: 0, rides: 0, qualifyingJobs: 0, parcelMinValuePaise };
    }
    const rideRows: any[] = await this.rides
      .find({
        companyId,
        'assignment.riderId': riderId,
        status: 'completed',
        completedAt: { $gte: bounds.start, $lt: bounds.end },
      })
      .lean();
    const rides = (Array.isArray(rideRows) ? rideRows : []).filter(
      (row) =>
        (!input.excludeRideId || String(row?.rideId) !== String(input.excludeRideId)) &&
        isRewardsV3QualifyingRide(row),
    ).length;

    const jobRows: any[] = await this.deliveryJobs
      .find({
        companyId,
        'assignment.riderId': riderId,
        status: 'delivered',
        $or: [
          { deliveredAt: { $gte: bounds.start, $lt: bounds.end } },
          {
            deliveredAt: { $exists: false },
            updatedAt: { $gte: bounds.start, $lt: bounds.end },
          },
        ],
      })
      .lean();
    const qualifyingJobs = (Array.isArray(jobRows) ? jobRows : []).filter((row) => {
      if (input.excludeJobId && String(row?.jobId) === String(input.excludeJobId)) return false;
      return (
        deliveryJobParcelValuePaise(row) >= parcelMinValuePaise &&
        isRewardsV3QualifyingParcelJob(row, parcelMinValuePaise)
      );
    }).length;
    return {
      total: rides + qualifyingJobs,
      rides,
      qualifyingJobs,
      parcelMinValuePaise,
    };
  }

  async resolveForTrip(input: {
    companyId: string;
    riderId: string;
    tripNumber: number;
    now?: Date;
    /** Optional vehicle class/category for tuned vehicle-specific slabs. */
    vehicleClass?: unknown;
  }): Promise<ResolvedCommissionSnapshot> {
    const companyId = String(input?.companyId ?? '').trim();
    const riderId = String(input?.riderId ?? '').trim();
    const now = input?.now instanceof Date && Number.isFinite(input.now.getTime())
      ? input.now
      : new Date();
    const tripNumber = Math.max(1, Math.floor(Number(input?.tripNumber) || 1));
    const istDate = rewardPeriodKey('day', now);
    const activation = await this.getActiveFreeDayActivation(companyId, riderId, now);
    const table = await this.getSlabTable(companyId, now, input?.vehicleClass);
    const freeDayActive = Boolean(activation);
    const resolution = resolveCommissionRate({
      slabs: table.slabs,
      mode: table.mode,
      tripNumber,
      freeDayActive,
    });
    const baseResolution = resolveCommissionRate({
      slabs: table.slabs,
      mode: table.mode,
      tripNumber,
      freeDayActive: false,
    });
    const slab = resolution.slab ?? baseResolution.slab ?? table.slabs[0];
    const slabIndex = resolution.slabIndex ?? baseResolution.slabIndex ?? 0;
    return {
      companyId,
      riderId,
      istDate,
      tripNumber,
      rateBps: resolution.rateBps,
      baseRateBps: baseResolution.rateBps,
      slabNumber: slabIndex + 1,
      slab: { ...slab },
      mode: table.mode,
      freeDayActive,
      ...(resolution.overrideReason ? { overrideReason: resolution.overrideReason } : {}),
      ...(activation?.activationId ? { activationId: String(activation.activationId) } : {}),
      ...(table.configId ? { configId: table.configId } : {}),
      ...(table.configVersion !== undefined ? { configVersion: table.configVersion } : {}),
      ...(table.effectiveFrom ? { effectiveFrom: table.effectiveFrom } : {}),
      ...(table.vehicleCategory ? { vehicleCategory: table.vehicleCategory } : {}),
    };
  }

  async resolveNextTrip(input: {
    companyId: string;
    riderId: string;
    now?: Date;
    excludeRideId?: string;
    excludeJobId?: string;
    vehicleClass?: unknown;
  }): Promise<ResolvedCommissionSnapshot> {
    const now = input?.now instanceof Date && Number.isFinite(input.now.getTime())
      ? input.now
      : new Date();
    const counts = await this.countQualifyingTripsToday({
      companyId: input.companyId,
      riderId: input.riderId,
      now,
      ...(input.excludeRideId ? { excludeRideId: input.excludeRideId } : {}),
      ...(input.excludeJobId ? { excludeJobId: input.excludeJobId } : {}),
    });
    return this.resolveForTrip({
      companyId: input.companyId,
      riderId: input.riderId,
      tripNumber: counts.total + 1,
      now,
      ...(input.vehicleClass !== undefined ? { vehicleClass: input.vehicleClass } : {}),
    });
  }

  /**
   * Resolve slab commission for a delivered parcel job. Non-qualifying parcels
   * (booking value below the program threshold) return null so the existing
   * delivery pricing-rule payout stays unchanged.
   */
  async resolveForDeliveryJob(input: {
    companyId: string;
    riderId: string;
    job: any;
    now?: Date;
  }): Promise<ResolvedCommissionSnapshot | null> {
    const companyId = String(input?.companyId ?? '').trim();
    const riderId = String(input?.riderId ?? '').trim();
    const now = input?.now instanceof Date && Number.isFinite(input.now.getTime())
      ? input.now
      : new Date();
    const parcelMinValuePaise = await this.parcelMinValuePaise(companyId);
    const parcelValuePaise = deliveryJobParcelValuePaise(input?.job);
    if (parcelValuePaise < parcelMinValuePaise) return null;
    return this.resolveNextTrip({
      companyId,
      riderId,
      now,
      ...(input?.job?.jobId ? { excludeJobId: String(input.job.jobId) } : {}),
    });
  }

  /** Snapshot for the captain commission card / API. */
  async getCurrentCommission(
    actor: DeliveryRiderPrincipal,
    nowInput: Date = new Date(),
    vehicleClass?: unknown,
  ): Promise<Record<string, any>> {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    const now = nowInput instanceof Date && Number.isFinite(nowInput.getTime())
      ? nowInput
      : new Date();
    let resolvedVehicleClass = vehicleClass;
    if (
      (resolvedVehicleClass === undefined ||
        resolvedVehicleClass === null ||
        String(resolvedVehicleClass).trim() === '') &&
      this.rides &&
      typeof this.rides.findOne === 'function'
    ) {
      try {
        const lastRide: any = await this.rides
          .findOne({
            companyId,
            'assignment.riderId': riderId,
            vehicleClass: { $exists: true, $ne: null },
          })
          .sort({ completedAt: -1 })
          .lean();
        if (lastRide?.vehicleClass) resolvedVehicleClass = String(lastRide.vehicleClass);
      } catch {
        /* vehicle-class lookup is best-effort */
      }
    }
    const istDate = rewardPeriodKey('day', now);
    const counts = await this.countQualifyingTripsToday({ companyId, riderId, now });
    const nextTripNumber = counts.total + 1;
    const resolved = await this.resolveForTrip({
      companyId,
      riderId,
      tripNumber: nextTripNumber,
      now,
      ...(resolvedVehicleClass !== undefined ? { vehicleClass: resolvedVehicleClass } : {}),
    });
    const table = await this.getSlabTable(companyId, now, resolvedVehicleClass);
    const availableCredits = await this.credits.countDocuments({
      companyId,
      riderId,
      status: 'available',
    });
    const currentIndex = Math.max(0, resolved.slabNumber - 1);
    const nextSlab = table.slabs[currentIndex + 1] ?? null;
    return {
      companyId,
      riderId,
      istDate,
      todayCount: counts.total,
      todayRideCount: counts.rides,
      todayQualifyingJobCount: counts.qualifyingJobs,
      nextTripNumber,
      rateBps: resolved.rateBps,
      baseRateBps: resolved.baseRateBps,
      slabNumber: resolved.slabNumber,
      slab: { ...resolved.slab },
      mode: resolved.mode,
      ...(resolved.configVersion !== undefined ? { configVersion: resolved.configVersion } : {}),
      freeDayActive: resolved.freeDayActive,
      ...(resolved.vehicleCategory ? { vehicleCategory: resolved.vehicleCategory } : {}),
      ...(resolvedVehicleClass ? { vehicleClass: String(resolvedVehicleClass) } : {}),
      ...(resolved.overrideReason ? { overrideReason: resolved.overrideReason } : {}),
      ...(resolved.activationId ? { activationId: resolved.activationId } : {}),
      freeDayCreditsAvailable: Number(availableCredits) || 0,
      slabs: table.slabs.map((tier, index) => ({
        slab: index + 1,
        fromRide: tier.fromRide,
        toRide: tier.toRide,
        rateBps: tier.rateBps,
        ratePercent: tier.rateBps / 100,
        current: index + 1 === resolved.slabNumber,
      })),
      ...(nextSlab
        ? {
            nextSlabFromRide: nextSlab.fromRide,
            ridesToNextSlab: Math.max(0, nextSlab.fromRide - nextTripNumber),
          }
        : {}),
      generatedAt: now.toISOString(),
    };
  }
}
