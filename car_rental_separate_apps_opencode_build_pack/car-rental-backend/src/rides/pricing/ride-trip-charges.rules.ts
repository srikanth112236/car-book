import {
  computeCommissionBasePaise,
  computeCustomerChargePaise,
} from '../contracts/ride-money.rules';
import {
  evaluateRideWaitingCharge,
  type RideWaitingChargeResult,
} from '../trip/ride-trip.rules';
import { roundHalfUpPaise } from './ride-fare.rules';
import {
  resolveVerifiedRidePickupCompensation,
  type ResolvedRidePickupCompensation,
} from './ride-pickup-compensation.rules';

/**
 * Local Rides waiting meter + trip charge finalization (Phase 6.4).
 *
 * The waiting meter starts only from geofence-verified pickup arrival evidence
 * and stops when the pickup OTP starts the trip. Finalization folds the
 * verified waiting charge and verified dead-mile pickup compensation into the
 * locked fare snapshot as explicit line items and recomputes subtotal, tax,
 * platform fee charge and total. Unverified evidence always contributes 0.
 * Prepaid fares locked before trip finalization are never modified.
 */

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function nonNegativeInt(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 0 ? num : undefined;
}

function nonNegativeNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

function cleanString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  return text ? text.slice(0, 200) : undefined;
}

function pickupArrivalSummary(ride: Record<string, any>): Record<string, any> {
  const pickupArrival = ride?.arrival?.pickup;
  if (!pickupArrival || typeof pickupArrival !== 'object') {
    return { verified: false, present: false };
  }
  const arrivedAt = asDate(ride?.arrivedPickupAt ?? pickupArrival.startedAt);
  return {
    verified: pickupArrival.verified === true,
    present: true,
    ...(arrivedAt ? { arrivedAt: arrivedAt.toISOString() } : {}),
    ...(Number.isFinite(Number(pickupArrival.distanceM)) ? { distanceM: Number(pickupArrival.distanceM) } : {}),
    ...(Number.isFinite(Number(pickupArrival.radiusM)) ? { radiusM: Number(pickupArrival.radiusM) } : {}),
    ...(Number.isFinite(Number(pickupArrival.maxAccuracyM))
      ? { maxAccuracyM: Number(pickupArrival.maxAccuracyM) }
      : {}),
    ...(Number.isFinite(Number(pickupArrival.serverDistanceM))
      ? { serverDistanceM: Number(pickupArrival.serverDistanceM) }
      : {}),
    ...(pickupArrival.otpVerifiedAt ? { otpVerifiedAt: String(pickupArrival.otpVerifiedAt) } : {}),
  };
}

function unverifiedWaitingSnapshot(ride: Record<string, any>, reason: string): Record<string, any> {
  const frozen = ride?.waiting && typeof ride.waiting === 'object' ? ride.waiting : null;
  return {
    status: 'unverified',
    arrivalVerified: false,
    running: false,
    arrivedAt: null,
    endedAt: null,
    computedAt: new Date().toISOString(),
    waitedSeconds: 0,
    waitedMinutes: 0,
    freeMinutes: nonNegativeInt(frozen?.freeMinutes ?? frozen?.waitingFreeMinutes) ?? 0,
    billableMinutes: 0,
    perMinutePaise: nonNegativeInt(frozen?.perMinutePaise ?? frozen?.waitingPerMinPaise) ?? 0,
    billablePaise: 0,
    graceEndsAt: null,
    reason,
    evidence: pickupArrivalSummary(ride),
    source: 'geofence_verified_arrival',
  };
}

function waitingResultSnapshot(
  ride: Record<string, any>,
  waiting: RideWaitingChargeResult,
  status: 'running' | 'stopped',
): Record<string, any> {
  return {
    status,
    arrivalVerified: true,
    running: status === 'running',
    arrivedAt: waiting.arrivedAt,
    endedAt: waiting.endedAt,
    computedAt: waiting.computedAt,
    waitedSeconds: waiting.waitedSeconds,
    waitedMinutes: waiting.waitedMinutes,
    freeMinutes: waiting.freeMinutes,
    billableMinutes: waiting.billableMinutes,
    perMinutePaise: waiting.perMinutePaise,
    billablePaise: waiting.billablePaise,
    graceEndsAt: waiting.graceEndsAt,
    evidence: pickupArrivalSummary(ride),
    source: 'geofence_verified_arrival',
  };
}

/**
 * Authoritative stopped waiting evaluation at pickup OTP verification time.
 * Only verified geofence arrival evidence can produce a non-zero charge.
 */
export function evaluateRideStoppedWaitingCharge(
  ride: Record<string, any>,
  now: Date,
): { waiting: RideWaitingChargeResult | null; snapshot: Record<string, any> } {
  const pickupArrival = ride?.arrival?.pickup;
  const arrivalVerified = pickupArrival?.verified === true;
  const arrivedAt = asDate(ride?.arrivedPickupAt ?? pickupArrival?.startedAt);
  if (!arrivalVerified || !arrivedAt) {
    return { waiting: null, snapshot: unverifiedWaitingSnapshot(ride, 'ARRIVAL_NOT_VERIFIED') };
  }
  try {
    const waiting = evaluateRideWaitingCharge({
      arrivedAt,
      endedAt: now,
      arrivalVerified: true,
      rateCard: ride?.rateCardSnapshot ?? ride?.rateCard ?? null,
      now,
    });
    return { waiting, snapshot: waitingResultSnapshot(ride, waiting, 'stopped') };
  } catch {
    return { waiting: null, snapshot: unverifiedWaitingSnapshot(ride, 'WAITING_EVIDENCE_INVALID') };
  }
}

/**
 * Build the live waiting meter view for a ride. Running only while the ride is
 * in `arrived_pickup` with verified arrival evidence; otherwise returns the
 * frozen stopped snapshot or an explicit unverified zero snapshot.
 */
export function buildRideWaitingMeter(
  ride: Record<string, any>,
  now: Date = new Date(),
): Record<string, any> | null {
  const hasWaitingContext =
    Boolean(ride?.waiting && typeof ride.waiting === 'object' && Object.keys(ride.waiting).length) ||
    Boolean(ride?.arrivedPickupAt) ||
    Boolean(ride?.arrival?.pickup);
  if (!hasWaitingContext) return null;
  const pickupArrival = ride?.arrival?.pickup;
  const arrivalVerified = pickupArrival?.verified === true;
  const arrivedAt = asDate(ride?.arrivedPickupAt ?? pickupArrival?.startedAt);
  if (!arrivalVerified || !arrivedAt) {
    const base = unverifiedWaitingSnapshot(ride, 'ARRIVAL_NOT_VERIFIED');
    return { ...base, computedAt: now.toISOString() };
  }
  const stored = ride?.waiting && typeof ride.waiting === 'object' ? ride.waiting : null;
  const running = String(ride?.status ?? '') === 'arrived_pickup' && !ride?.startedAt;
  if (running) {
    try {
      const live = evaluateRideWaitingCharge({
        arrivedAt,
        arrivalVerified: true,
        rateCard: ride?.rateCardSnapshot ?? ride?.rateCard ?? null,
        now,
      });
      return {
        ...waitingResultSnapshot(ride, live, 'running'),
        timerStartedAt: arrivedAt.toISOString(),
      };
    } catch {
      return { ...unverifiedWaitingSnapshot(ride, 'WAITING_EVIDENCE_INVALID'), computedAt: now.toISOString() };
    }
  }
  if (stored && stored.arrivalVerified === true && (stored.status === 'stopped' || stored.running === false)) {
    const snapshot = waitingResultSnapshot(
      ride,
      {
        arrivalVerified: true,
        arrivedAt: stored.arrivedAt ?? arrivedAt.toISOString(),
        computedAt: stored.computedAt ?? now.toISOString(),
        endedAt: stored.endedAt ?? stored.stoppedAt ?? null,
        running: false,
        waitedSeconds: Math.max(0, Math.trunc(Number(stored.waitedSeconds) || 0)),
        waitedMinutes: Math.max(0, Math.trunc(Number(stored.waitedMinutes) || 0)),
        freeMinutes: Math.max(0, Math.trunc(Number(stored.freeMinutes ?? stored.waitingFreeMinutes) || 0)),
        billableMinutes: Math.max(0, Math.trunc(Number(stored.billableMinutes) || 0)),
        perMinutePaise: Math.max(0, Math.trunc(Number(stored.perMinutePaise ?? stored.waitingPerMinPaise) || 0)),
        billablePaise: Math.max(0, Math.trunc(Number(stored.billablePaise) || 0)),
        graceEndsAt: stored.graceEndsAt ?? null,
      },
      'stopped',
    );
    return {
      ...snapshot,
      ...(stored.timerStartedAt ? { timerStartedAt: String(stored.timerStartedAt) } : { timerStartedAt: arrivedAt.toISOString() }),
      ...(stored.stoppedAt || stored.endedAt
        ? { stoppedAt: String(stored.stoppedAt ?? stored.endedAt) }
        : {}),
    };
  }
  const endedAt =
    asDate(ride?.startedAt) ??
    asDate(ride?.cancelledAt) ??
    asDate(ride?.completedAt) ??
    asDate(ride?.disputedAt) ??
    now;
  try {
    const stopped = evaluateRideWaitingCharge({
      arrivedAt,
      endedAt,
      arrivalVerified: true,
      rateCard: ride?.rateCardSnapshot ?? ride?.rateCard ?? null,
      now,
    });
    return {
      ...waitingResultSnapshot(ride, stopped, 'stopped'),
      timerStartedAt: arrivedAt.toISOString(),
      stoppedAt: endedAt.toISOString(),
    };
  } catch {
    return { ...unverifiedWaitingSnapshot(ride, 'WAITING_EVIDENCE_INVALID'), computedAt: now.toISOString() };
  }
}

export interface RideFareLineItem {
  code: string;
  label: string;
  kind: 'fare' | 'fee' | 'tax' | 'pass_through';
  amountPaise: number;
  quantity?: number;
  unitPaise?: number;
  verified?: boolean;
  basis?: string;
  reason?: string;
  note?: string;
  waived?: boolean;
  listPaise?: number;
}

/** Build transparent, additive-safe fare line items from a fare snapshot. */
export function buildRideFareLineItems(
  fareSnapshot: Record<string, any> | null | undefined,
  options: {
    applied?: Record<string, any> | null;
    waiting?: Record<string, any> | null;
    pickup?: ResolvedRidePickupCompensation | Record<string, any> | null;
  } = {},
): RideFareLineItem[] {
  const fare = fareSnapshot && typeof fareSnapshot === 'object' ? fareSnapshot : {};
  const applied = options.applied && typeof options.applied === 'object' ? options.applied : {};
  const waiting = options.waiting && typeof options.waiting === 'object' ? options.waiting : {};
  const pickup: any = options.pickup && typeof options.pickup === 'object' ? options.pickup : {};
  const amount = (value: unknown) => nonNegativeInt(value) ?? 0;
  const waitingQty =
    nonNegativeNumber(applied.waitingBillableMinutes) ??
    nonNegativeNumber(waiting.billableMinutes);
  const waitingUnit =
    nonNegativeInt(waiting.perMinutePaise) ??
    nonNegativeInt(waiting.waitingPerMinPaise);
  const pickupQty =
    nonNegativeNumber(pickup.chargeableKm) ??
    nonNegativeNumber(applied.pickupChargeableKm);
  const pickupUnit =
    nonNegativeInt(pickup.perKmPaise) ??
    nonNegativeInt(fare.pickupPerKmPaise);
  const distanceQty = nonNegativeNumber(applied.chargeableKm);
  const durationQty = nonNegativeNumber(applied.durationMin);
  const lines: RideFareLineItem[] = [
    {
      code: 'base_fare',
      label: 'Base fare',
      kind: 'fare',
      amountPaise: amount(fare.baseFarePaise),
      ...(numberNote(applied.includedKm) ? { note: `Includes up to ${applied.includedKm} km` } : {}),
    },
    {
      code: 'distance_fare',
      label: 'Distance fare',
      kind: 'fare',
      amountPaise: amount(fare.distanceFarePaise),
      ...(distanceQty !== undefined ? { quantity: distanceQty } : {}),
    },
    {
      code: 'time_fare',
      label: 'Time fare',
      kind: 'fare',
      amountPaise: amount(fare.timeFarePaise),
      ...(durationQty !== undefined ? { quantity: durationQty } : {}),
    },
    {
      code: 'night_fare',
      label: 'Night premium',
      kind: 'fare',
      amountPaise: amount(fare.nightFarePaise),
      ...(applied.nightApplied === true ? { note: `Multiplier ${Number(applied.nightMultiplierBps ?? 10000) / 10000}x` } : {}),
    },
    {
      code: 'waiting_charge',
      label: 'Waiting charge',
      kind: 'fare',
      amountPaise: amount(fare.waitingFarePaise),
      ...(waitingQty !== undefined ? { quantity: waitingQty } : {}),
      ...(waitingUnit !== undefined ? { unitPaise: waitingUnit } : {}),
      verified: waiting.arrivalVerified === true,
      basis: waiting.arrivalVerified === true ? 'geofence_verified_arrival' : 'not_verified',
      ...(waiting.freeMinutes !== undefined ? { note: `Free grace ${Number(waiting.freeMinutes)} min` } : {}),
      ...(waiting.reason ? { reason: String(waiting.reason) } : {}),
    },
    {
      code: 'pickup_compensation',
      label: 'Pickup dead-mile compensation',
      kind: 'fare',
      amountPaise: amount(fare.pickupCompensationPaise),
      ...(pickupQty !== undefined ? { quantity: pickupQty } : {}),
      ...(pickupUnit !== undefined ? { unitPaise: pickupUnit } : {}),
      verified: pickup.verified === true,
      basis: pickup.verified === true ? (pickup.approximate === true ? 'routed_approximate_pickup_distance' : 'routed_pickup_distance') : 'not_verified',
      ...(pickup.freePickupKm !== undefined ? { note: `Free pickup ${Number(pickup.freePickupKm)} km` } : {}),
      ...(pickup.reason ? { reason: String(pickup.reason) } : {}),
    },
    {
      code: 'extra_stop_fare',
      label: 'Extra stop fare',
      kind: 'fare',
      amountPaise: amount(fare.extraStopFarePaise),
    },
    {
      code: 'platform_fee',
      label: 'Platform fee',
      kind: 'fee',
      amountPaise: amount(fare.platformFeeChargePaise),
      waived: amount(fare.platformFeeChargePaise) === 0 && amount(fare.platformFeePaise) > 0,
      listPaise: amount(fare.platformFeePaise),
    },
    {
      code: 'tax',
      label: 'Tax',
      kind: 'tax',
      amountPaise: amount(fare.taxPaise),
    },
    {
      code: 'tolls_parking',
      label: 'Tolls and parking (pass-through)',
      kind: 'pass_through',
      amountPaise: amount(fare.passThroughPaise),
    },
  ];
  return lines;
}

function numberNote(value: unknown): boolean {
  return value !== undefined && value !== null && Number.isFinite(Number(value));
}

function existingFareSnapshotForLineItems(ride: Record<string, any>): Record<string, any> {
  return ride?.fareSnapshot && typeof ride.fareSnapshot === 'object'
    ? { ...ride.fareSnapshot }
    : ride?.fare && typeof ride.fare === 'object'
      ? { ...ride.fare }
      : {};
}

/**
 * Finalize trip charges at pickup OTP verification. Returns the patch fields
 * to persist atomically with the `arrived_pickup -> in_progress` transition.
 */
export function finalizeRideTripCharges(input: {
  ride: Record<string, any>;
  now?: Date;
}): {
  applied: boolean;
  locked?: boolean;
  reason: string;
  waiting: RideWaitingChargeResult | null;
  waitingSnapshot: Record<string, any>;
  pickup: ResolvedRidePickupCompensation;
  fareFinalization: Record<string, any>;
  fareSnapshot?: Record<string, any>;
  appliedSnapshot?: Record<string, any>;
  commissionBasePaise?: number;
  amountDuePaise?: number;
  payment?: Record<string, any>;
} {
  const ride = input?.ride && typeof input.ride === 'object' ? input.ride : {};
  const now =
    input?.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const nowIso = now.toISOString();
  const stoppedWaiting = evaluateRideStoppedWaitingCharge(ride, now);
  const waitingSnapshot = stoppedWaiting.snapshot;
  const pickupSnapshotBase = ride.pickupCompensation
    ? { ...ride.pickupCompensation }
    : ride.assignment?.pickupCompensation
      ? { ...ride.assignment.pickupCompensation }
      : null;
  const pickup = resolveVerifiedRidePickupCompensation({ ride });
  const existingFinalization =
    ride.fareFinalization && typeof ride.fareFinalization === 'object'
      ? ride.fareFinalization
      : null;
  if (existingFinalization?.applied === true) {
    return {
      applied: false,
      reason: 'TRIP_CHARGES_ALREADY_FINALIZED',
      waiting: stoppedWaiting.waiting,
      waitingSnapshot,
      pickup,
      fareFinalization: { ...existingFinalization },
    };
  }

  const oldFare = existingFareSnapshotForLineItems(ride);
  const oldApplied =
    ride.appliedSnapshot && typeof ride.appliedSnapshot === 'object' ? { ...ride.appliedSnapshot } : {};
  const baseFinalization = (
    reason: string,
    extra: Record<string, any> = {},
  ): Record<string, any> => ({
    version: 1,
    applied: false,
    locked: extra.locked === true,
    finalizedAt: nowIso,
    reason,
    waitingChargePaise: 0,
    pickupCompensationPaise: 0,
    waitingEvidence: waitingSnapshot,
    pickupCompensationEvidence: pickup.evidence,
    ...(pickupSnapshotBase ? { storedPickupCompensationEvidence: pickupSnapshotBase } : {}),
    ...extra,
  });

  const prepaidLocked =
    ride.paymentStatus === 'paid' ||
    ride.payment?.prepaid === true ||
    ride.payment?.phase === 'prepaid' ||
    ride.payment?.paymentStage === 'prepaid' ||
    ride.payment?.order?.phase === 'prepaid' ||
    ride.payment?.order?.paymentStage === 'prepaid';
  if (prepaidLocked) {
    const lineItems = buildRideFareLineItems(oldFare, {
      applied: oldApplied,
      waiting: waitingSnapshot,
      pickup,
    });
    return {
      applied: false,
      locked: true,
      reason: 'PREPAID_FARE_LOCKED',
      waiting: stoppedWaiting.waiting,
      waitingSnapshot,
      pickup,
      fareFinalization: baseFinalization('PREPAID_FARE_LOCKED', {
        locked: true,
        lineItems,
      }),
    };
  }

  const oldSubtotal = nonNegativeInt(oldFare.fareSubtotalPaise);
  const oldTotal = nonNegativeInt(oldFare.totalChargePaise);
  if (oldSubtotal === undefined || oldTotal === undefined) {
    return {
      applied: false,
      reason: 'FARE_SNAPSHOT_INVALID',
      waiting: stoppedWaiting.waiting,
      waitingSnapshot,
      pickup,
      fareFinalization: baseFinalization('FARE_SNAPSHOT_INVALID'),
    };
  }

  const oldWaiting = nonNegativeInt(oldFare.waitingFarePaise) ?? 0;
  const oldPickup = nonNegativeInt(oldFare.pickupCompensationPaise) ?? 0;
  const fullBreakdown =
    oldFare.baseFarePaise !== undefined ||
    oldFare.distanceFarePaise !== undefined ||
    oldFare.timeFarePaise !== undefined ||
    oldFare.nightFarePaise !== undefined;
  let baseFarePaise: number;
  let distanceFarePaise: number;
  let timeFarePaise: number;
  let nightFarePaise: number;
  let extraStopFarePaise: number;
  let preTripSubtotalPaise: number;
  if (fullBreakdown) {
    baseFarePaise = nonNegativeInt(oldFare.baseFarePaise) ?? 0;
    distanceFarePaise = nonNegativeInt(oldFare.distanceFarePaise) ?? 0;
    timeFarePaise = nonNegativeInt(oldFare.timeFarePaise) ?? 0;
    nightFarePaise = nonNegativeInt(oldFare.nightFarePaise) ?? 0;
    extraStopFarePaise = nonNegativeInt(oldFare.extraStopFarePaise) ?? 0;
    if (
      [oldFare.baseFarePaise, oldFare.distanceFarePaise, oldFare.timeFarePaise, oldFare.nightFarePaise, oldFare.extraStopFarePaise].some(
        (value) => value !== undefined && value !== null && nonNegativeInt(value) === undefined,
      )
    ) {
      return {
        applied: false,
        reason: 'FARE_SNAPSHOT_INVALID',
        waiting: stoppedWaiting.waiting,
        waitingSnapshot,
        pickup,
        fareFinalization: baseFinalization('FARE_SNAPSHOT_INVALID'),
      };
    }
    preTripSubtotalPaise = computeCommissionBasePaise({
      baseFarePaise,
      distanceFarePaise,
      timeFarePaise,
      nightFarePaise,
      waitingFarePaise: 0,
      pickupCompensationPaise: 0,
      extraStopFarePaise,
    });
  } else {
    baseFarePaise = 0;
    distanceFarePaise = nonNegativeInt(oldFare.distanceFarePaise) ?? 0;
    timeFarePaise = nonNegativeInt(oldFare.timeFarePaise) ?? 0;
    nightFarePaise = nonNegativeInt(oldFare.nightFarePaise) ?? 0;
    extraStopFarePaise = nonNegativeInt(oldFare.extraStopFarePaise) ?? 0;
    const knownOthers =
      distanceFarePaise + timeFarePaise + nightFarePaise + extraStopFarePaise;
    preTripSubtotalPaise = oldSubtotal - oldWaiting - oldPickup;
    if (preTripSubtotalPaise < knownOthers) {
      return {
        applied: false,
        reason: 'FARE_SNAPSHOT_INVALID',
        waiting: stoppedWaiting.waiting,
        waitingSnapshot,
        pickup,
        fareFinalization: baseFinalization('FARE_SNAPSHOT_INVALID'),
      };
    }
    baseFarePaise = preTripSubtotalPaise - knownOthers;
  }

  const newWaitingPaise = Math.max(0, Math.trunc(Number(waitingSnapshot.billablePaise) || 0));
  const newPickupPaise = Math.max(0, Math.trunc(Number(pickup.compensationPaise) || 0));
  const newSubtotalPaise = preTripSubtotalPaise + newWaitingPaise + newPickupPaise;

  const rateCard =
    ride.rateCardSnapshot && typeof ride.rateCardSnapshot === 'object'
      ? ride.rateCardSnapshot
      : ride.rateCard && typeof ride.rateCard === 'object'
        ? ride.rateCard
        : {};
  const taxPctRaw = nonNegativeNumber(rateCard.taxPct) ?? nonNegativeNumber(oldApplied.taxPct) ?? 0;
  const taxPct = taxPctRaw <= 100 ? taxPctRaw : 0;
  const oldTaxPaise = nonNegativeInt(oldFare.taxPaise);
  const taxPaise =
    newSubtotalPaise === oldSubtotal && oldTaxPaise !== undefined
      ? oldTaxPaise
      : roundHalfUpPaise((newSubtotalPaise * taxPct) / 100);
  const platformFeeChargePaiseRaw = nonNegativeInt(oldFare.platformFeeChargePaise);
  const platformFeePaise =
    nonNegativeInt(oldFare.platformFeePaise) ??
    nonNegativeInt(rateCard.platformFeePaise) ??
    platformFeeChargePaiseRaw ??
    0;
  const platformFeeWaived =
    platformFeeChargePaiseRaw !== undefined
      ? platformFeeChargePaiseRaw === 0 && platformFeePaise > 0
      : ride.platformFeeWaived === true;
  const platformFeeChargePaise = platformFeeWaived
    ? 0
    : platformFeeChargePaiseRaw ?? platformFeePaise;
  const passThroughPaise = nonNegativeInt(oldFare.passThroughPaise) ?? 0;
  const charge = computeCustomerChargePaise({
    fareSubtotalPaise: newSubtotalPaise,
    platformFeePaise,
    platformFeeWaived,
    taxPaise,
    passThroughPaise,
  });

  const appliedUpdated: Record<string, any> = {
    ...oldApplied,
    waitingMinutes: Math.max(0, Math.trunc(Number(waitingSnapshot.waitedMinutes) || 0)),
    waitingFreeMinutes: Math.max(0, Math.trunc(Number(waitingSnapshot.freeMinutes) || 0)),
    waitingBillableMinutes: Math.max(0, Math.trunc(Number(waitingSnapshot.billableMinutes) || 0)),
    pickupRoadKm: pickup.verified ? pickup.pickupRoadKm : 0,
    freePickupKm: pickup.freePickupKm,
    pickupChargeableKm: pickup.verified ? pickup.chargeableKm : 0,
    platformFeeWaived,
    taxPct,
  };

  const fareForLines: Record<string, any> = {
    ...oldFare,
    baseFarePaise,
    distanceFarePaise,
    timeFarePaise,
    nightFarePaise,
    waitingFarePaise: newWaitingPaise,
    pickupCompensationPaise: newPickupPaise,
    extraStopFarePaise,
    fareSubtotalPaise: newSubtotalPaise,
    platformFeePaise,
    platformFeeChargePaise,
    taxPaise,
    passThroughPaise,
    totalChargePaise: charge.totalChargePaise,
    currency: 'INR',
  };
  const lineItems = buildRideFareLineItems(fareForLines, {
    applied: appliedUpdated,
    waiting: waitingSnapshot,
    pickup,
  });
  const newFare: Record<string, any> = {
    ...fareForLines,
    lineItems,
    lineItemsVersion: 1,
    chargesFinalizedAt: nowIso,
  };
  const fareFinalization: Record<string, any> = {
    version: 1,
    applied: true,
    locked: false,
    finalizedAt: nowIso,
    reason: 'TRIP_CHARGES_FINALIZED',
    waitingChargePaise: newWaitingPaise,
    pickupCompensationPaise: newPickupPaise,
    previousWaitingFarePaise: oldWaiting,
    previousPickupCompensationPaise: oldPickup,
    previousSubtotalPaise: oldSubtotal,
    previousTotalChargePaise: oldTotal,
    newSubtotalPaise,
    newTotalChargePaise: charge.totalChargePaise,
    waitingEvidence: waitingSnapshot,
    pickupCompensationEvidence: pickup.evidence,
    ...(pickupSnapshotBase ? { storedPickupCompensationEvidence: pickupSnapshotBase } : {}),
    lineItems,
  };

  const payment =
    ride.payment &&
    typeof ride.payment === 'object' &&
    String(ride.payment.status ?? '').toLowerCase() === 'pending' &&
    ride.payment.prepaid !== true &&
    ride.payment.phase !== 'prepaid' &&
    !ride.payment.order
      ? { ...ride.payment, amountDuePaise: charge.totalChargePaise }
      : undefined;

  return {
    applied: true,
    reason: 'TRIP_CHARGES_FINALIZED',
    waiting: stoppedWaiting.waiting,
    waitingSnapshot,
    pickup,
    fareFinalization,
    fareSnapshot: newFare,
    appliedSnapshot: appliedUpdated,
    commissionBasePaise: newSubtotalPaise,
    amountDuePaise: charge.totalChargePaise,
    ...(payment ? { payment } : {}),
  };
}
