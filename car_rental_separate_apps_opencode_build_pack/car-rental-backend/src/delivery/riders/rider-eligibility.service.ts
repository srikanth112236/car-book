import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DeliveryAssignment, DeliveryAssignmentDocument } from '../dispatch/schemas/delivery-assignment.schema';
import {
  evaluateRiderEligibility,
  vehicleClassMatchesJob,
  type EligibilityJobContext,
  type RiderEligibilityInput,
  type RiderEligibilityOptions,
  type RiderEligibilityResult,
} from './rider-eligibility';
import { Rider, RiderDocument } from './schemas/rider.schema';
import {
  RiderAvailability,
  RiderAvailabilityDocument,
} from './schemas/rider-availability.schema';
import { RiderVehicle, RiderVehicleDocument } from './schemas/rider-vehicle.schema';
import {
  RiderDocumentRecord,
  RiderDocumentRecordDocument,
} from './schemas/rider-document.schema';
import {
  RiderSubscription,
  RiderSubscriptionDocument,
} from './schemas/rider-subscription.schema';

export interface RiderEligibilityMetrics {
  chainDistanceToDropKm?: number | null;
  chainEtaToDropMin?: number | null;
  distanceToPickupKm?: number | null;
  etaToPickupMin?: number | null;
}

function parseMs(value: any): number {
  if (value === undefined || value === null || value === '') return 0;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.getTime() : 0;
}

export function pickBestSubscription(rows: any[]): any | undefined {
  if (!Array.isArray(rows) || rows.length === 0) return undefined;
  const priority: Record<string, number> = {
    active: 6,
    renewal_due: 5,
    grace: 4,
    cancelled_at_period_end: 3,
    scheduled: 2,
    past_due: 1,
    expired: 0,
    admin_suspended: 0,
  };
  return [...rows].sort((a, b) => {
    const pa = priority[String(a?.status || '')] ?? -1;
    const pb = priority[String(b?.status || '')] ?? -1;
    if (pa !== pb) return pb - pa;
    return parseMs(b?.endsAt) - parseMs(a?.endsAt);
  })[0];
}

export function pickVehicle(rows: any[], rider: any, job: EligibilityJobContext): any | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  if (rider?.activeVehicleId) {
    const pinned = rows.find((row) => String(row?.vehicleId) === String(rider.activeVehicleId));
    if (pinned) return pinned;
    // activeVehicleId points at a missing/deleted row -> fail closed (missing vehicle).
    return null;
  }
  return (
    rows.find((row) => row?.status === 'active' && vehicleClassMatchesJob(row?.vehicleClass, job.vehicleClass)) ??
    rows.find((row) => row?.status === 'active') ??
    rows.find((row) => vehicleClassMatchesJob(row?.vehicleClass, job.vehicleClass)) ??
    rows[0] ??
    null
  );
}
// Note: both helpers are exported for the matching score engine (Chunk 3.3).

/**
 * Hard eligibility gate service (Chunk 3.2).
 *
 * Loads the rider's eligibility snapshot from MongoDB (rider, availability,
 * active assignments, vehicles, documents, subscriptions) and evaluates the
 * pure Section 7.1 matrix (`evaluateRiderEligibility`). Every failing
 * condition blocks the offer; `assertRiderEligibleForOffer` throws a clean
 * `409 RIDER_NOT_ELIGIBLE` with all reason codes for dispatch callers.
 */
@Injectable()
export class RiderEligibilityGateService {
  constructor(
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    @InjectModel(RiderAvailability.name)
    private readonly availabilities: Model<RiderAvailabilityDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignments: Model<DeliveryAssignmentDocument>,
    @InjectModel(RiderVehicle.name) private readonly vehicles: Model<RiderVehicleDocument>,
    @InjectModel(RiderDocumentRecord.name)
    private readonly documents: Model<RiderDocumentRecordDocument>,
    @InjectModel(RiderSubscription.name)
    private readonly subscriptions: Model<RiderSubscriptionDocument>,
  ) {}

  /** Pure evaluation without database I/O. */
  evaluate(
    candidate: RiderEligibilityInput,
    job: EligibilityJobContext,
    options: RiderEligibilityOptions = {},
  ): RiderEligibilityResult {
    return evaluateRiderEligibility(candidate, job, options);
  }

  /**
   * Load eligibility data for `riderId` (tenant-scoped to `job.companyId`) and
   * run the full hard-gate matrix. Missing rider returns `RIDER_NOT_FOUND`
   * rather than throwing; `assertRiderEligibleForOffer` converts failures to 409.
   */
  async checkRiderForOffer(
    riderId: string,
    job: EligibilityJobContext,
    options: RiderEligibilityOptions = {},
    metrics: RiderEligibilityMetrics = {},
  ): Promise<RiderEligibilityResult> {
    const id = String(riderId || '').trim();
    if (!id) throw new BadRequestException('riderId is required');
    if (!job || typeof job !== 'object') throw new BadRequestException('job context is required');
    const companyId = String(job.companyId || '').trim();
    if (!companyId) throw new BadRequestException('job.companyId is required');
    if (!String(job.vehicleClass || '').trim()) {
      throw new BadRequestException('job.vehicleClass is required');
    }
    const now = options.now instanceof Date ? options.now : new Date();
    const evalOptions: RiderEligibilityOptions = { ...options, now };

    const filter = { riderId: id, companyId };
    const [rider, availability, vehicleRows, documentRows, subscriptionRows, activeAssignments] =
      await Promise.all([
        this.riders.findOne(filter).lean(),
        this.availabilities.findOne(filter).lean(),
        this.vehicles.find(filter).lean(),
        this.documents.find(filter).lean(),
        this.subscriptions.find(filter).lean(),
        this.assignments.find({ ...filter, isActive: true }).lean(),
      ]);

    if (!rider) {
      return evaluateRiderEligibility({ rider: null }, job, evalOptions);
    }
    const vehicle = pickVehicle(Array.isArray(vehicleRows) ? vehicleRows : [], rider, job);
    const subscription = pickBestSubscription(Array.isArray(subscriptionRows) ? subscriptionRows : []);
    const candidate: RiderEligibilityInput = {
      rider,
      availability: availability ?? null,
      vehicle: vehicle ?? null,
      documents: Array.isArray(documentRows) ? documentRows : [],
      // When no subscription row exists, pass undefined so the evaluator falls
      // back to the rider's denormalised subscription snapshot fields.
      subscription: subscription ?? undefined,
      activeAssignments: Array.isArray(activeAssignments) ? activeAssignments : [],
      ...(metrics.chainDistanceToDropKm !== undefined
        ? { chainDistanceToDropKm: metrics.chainDistanceToDropKm }
        : {}),
      ...(metrics.chainEtaToDropMin !== undefined ? { chainEtaToDropMin: metrics.chainEtaToDropMin } : {}),
      ...(metrics.distanceToPickupKm !== undefined ? { distanceToPickupKm: metrics.distanceToPickupKm } : {}),
      ...(metrics.etaToPickupMin !== undefined ? { etaToPickupMin: metrics.etaToPickupMin } : {}),
    };
    return evaluateRiderEligibility(candidate, job, evalOptions);
  }

  /** Throws 409 `RIDER_NOT_ELIGIBLE` when the rider fails any hard-gate check. */
  async assertRiderEligibleForOffer(
    riderId: string,
    job: EligibilityJobContext,
    options: RiderEligibilityOptions = {},
    metrics: RiderEligibilityMetrics = {},
  ): Promise<RiderEligibilityResult> {
    const result = await this.checkRiderForOffer(riderId, job, options, metrics);
    if (!result.eligible) {
      throw new ConflictException({
        code: 'RIDER_NOT_ELIGIBLE',
        message: `Rider ${result.riderId ?? riderId} is not eligible for this offer: ${result.reasonCodes.join(', ')}`,
        riderId: result.riderId ?? riderId,
        ...(result.jobId ? { jobId: result.jobId } : {}),
        reasonCodes: result.reasonCodes,
        blockingReasons: result.blockingReasons,
        checks: result.checks,
      });
    }
    return result;
  }
}
