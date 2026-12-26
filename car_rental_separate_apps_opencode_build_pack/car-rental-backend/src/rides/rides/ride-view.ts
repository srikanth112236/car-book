/**
 * Local Rides response view mappers (Phase 2.3).
 * Convert persisted ride/offer/assignment documents into the locked API DTO
 * shapes (all money integer paise, ISO timestamps, no internal secrets).
 */

import {
  RIDE_PERSONAL_QR_WARNING,
  resolveRideLockedFareDisplayPaise,
} from '../finance/ride-payment.rules';
import {
  buildRideFareLineItems,
  buildRideWaitingMeter,
} from '../pricing/ride-trip-charges.rules';
import { buildKwiqdoFareBreakdown } from '../pricing/ride-fare-breakdown.rules';

const FARE_MONEY_FIELDS = [
  'baseFarePaise',
  'distanceFarePaise',
  'timeFarePaise',
  'nightFarePaise',
  'waitingFarePaise',
  'pickupCompensationPaise',
  'extraStopFarePaise',
  'fareSubtotalPaise',
  'platformFeePaise',
  'platformFeeChargePaise',
  'taxPaise',
  'passThroughPaise',
  'totalChargePaise',
] as const;

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function normalizeFare(raw: any): Record<string, any> {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out: Record<string, any> = {};
  for (const field of FARE_MONEY_FIELDS) {
    const num = Number(src[field]);
    out[field] = Number.isFinite(num) && num >= 0 ? Math.trunc(num) : 0;
  }
  out.currency = String(src.currency || 'INR');
  return out;
}

function point(raw: any): Record<string, any> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, any> = { ...raw };
  delete out.note;
  return out;
}

function normalizedWaitingMeter(raw: any): Record<string, any> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const int = (value: unknown) => Math.max(0, Math.trunc(Number(value) || 0));
  return {
    status: String(raw.status ?? 'unverified'),
    running: raw.running === true,
    arrivalVerified: raw.arrivalVerified === true,
    ...(iso(raw.arrivedAt) ? { arrivedAt: iso(raw.arrivedAt) } : {}),
    ...(iso(raw.endedAt) ? { endedAt: iso(raw.endedAt) } : {}),
    ...(iso(raw.computedAt) ? { computedAt: iso(raw.computedAt) } : {}),
    ...(iso(raw.graceEndsAt) ? { graceEndsAt: iso(raw.graceEndsAt) } : {}),
    ...(iso(raw.timerStartedAt) ? { timerStartedAt: iso(raw.timerStartedAt) } : {}),
    ...(iso(raw.stoppedAt) ? { stoppedAt: iso(raw.stoppedAt) } : {}),
    waitedSeconds: int(raw.waitedSeconds),
    waitedMinutes: int(raw.waitedMinutes),
    freeMinutes: int(raw.freeMinutes),
    billableMinutes: int(raw.billableMinutes),
    perMinutePaise: int(raw.perMinutePaise),
    billablePaise: int(raw.billablePaise),
    source: String(raw.source ?? 'geofence_verified_arrival'),
    ...(raw.reason ? { reason: String(raw.reason) } : {}),
    ...(raw.evidence && typeof raw.evidence === 'object' ? { evidence: { ...raw.evidence } } : {}),
  };
}

function driverFromAssignment(assignment: any, ride: any): Record<string, any> | undefined {
  if (!assignment || !assignment.riderId) return undefined;
  const rider = assignment.rider ?? assignment.driver;
  if (!rider || typeof rider !== 'object') return undefined;
  const displayName = String(rider.displayName ?? rider.name ?? '').trim();
  const vehicleNumber = String(rider.vehicleNumber ?? '').trim();
  if (!displayName || !vehicleNumber) return undefined;
  return {
    riderId: String(assignment.riderId),
    displayName,
    vehicleClass: String(rider.vehicleClass ?? ride?.vehicleClass ?? ''),
    vehicleNumber,
    ...(rider.vehicleModel ? { vehicleModel: String(rider.vehicleModel) } : {}),
    ...(Number.isFinite(Number(rider.rating)) ? { rating: Number(rider.rating) } : {}),
    ...(rider.photoUrl ? { photoUrl: String(rider.photoUrl) } : {}),
    identityVerified: rider.identityVerified === true,
  };
}

function normalizedPickupCompensation(raw: any): Record<string, any> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const amount = (value: unknown) => {
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : 0;
  };
  const km = (value: unknown) => {
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : 0;
  };
  return {
    verified: raw.verified === true,
    capturedAt: iso(raw.capturedAt) ?? '',
    pickupRoadKm: km(raw.pickupRoadKm),
    freePickupKm: km(raw.freePickupKm),
    chargeableKm: km(raw.chargeableKm),
    perKmPaise: amount(raw.perKmPaise),
    compensationPaise: amount(raw.compensationPaise),
    currency: 'INR',
    source: String(raw.source ?? 'unverified'),
    approximate: raw.approximate === true,
    zoneFallbackAllowed: raw.zoneFallbackAllowed === true,
    ...(raw.reason ? { reason: String(raw.reason) } : {}),
    ...(raw.basis ? { basis: String(raw.basis) } : {}),
    ...(raw.provider ? { provider: String(raw.provider) } : {}),
    ...(Number.isFinite(Number(raw.straightLineKm)) ? { straightLineKm: km(raw.straightLineKm) } : {}),
    ...(raw.baseline && typeof raw.baseline === 'object'
      ? {
          baseline: {
            lat: Number(raw.baseline.lat),
            lng: Number(raw.baseline.lng),
            ...(iso(raw.baseline.capturedAt) ? { capturedAt: iso(raw.baseline.capturedAt) } : {}),
            ...(Number.isFinite(Number(raw.baseline.accuracyM))
              ? { accuracyM: Number(raw.baseline.accuracyM) }
              : {}),
          },
        }
      : {}),
    ...(raw.pickup && typeof raw.pickup === 'object'
      ? { pickup: { lat: Number(raw.pickup.lat), lng: Number(raw.pickup.lng) } }
      : {}),
  };
}

function normalizedFareFinalization(raw: any): Record<string, any> | undefined {
  if (!raw || typeof raw !== 'object' || !Object.keys(raw).length) return undefined;
  return {
    version: Number(raw.version ?? 1),
    applied: raw.applied === true,
    locked: raw.locked === true,
    ...(iso(raw.finalizedAt) ? { finalizedAt: iso(raw.finalizedAt) } : {}),
    ...(raw.reason ? { reason: String(raw.reason) } : {}),
    waitingChargePaise: Math.max(0, Math.trunc(Number(raw.waitingChargePaise) || 0)),
    pickupCompensationPaise: Math.max(0, Math.trunc(Number(raw.pickupCompensationPaise) || 0)),
    ...(Number.isFinite(Number(raw.previousTotalChargePaise))
      ? { previousTotalChargePaise: Math.max(0, Math.trunc(Number(raw.previousTotalChargePaise))) }
      : {}),
    ...(Number.isFinite(Number(raw.newTotalChargePaise))
      ? { newTotalChargePaise: Math.max(0, Math.trunc(Number(raw.newTotalChargePaise))) }
      : {}),
  };
}

/** Map a persisted Ride document to RideDto. */
export function toRideDto(rawRide: any, options: { now?: Date } = {}): Record<string, any> {
  const ride = plain(rawRide) ?? {};
  const assignment = ride.assignment && typeof ride.assignment === 'object' ? ride.assignment : {};
  const driver = driverFromAssignment(assignment, ride);
  const pickup = point(ride.pickup);
  const drop = point(ride.drop);
  const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const waiting = normalizedWaitingMeter(buildRideWaitingMeter(ride, now));
  const pickupCompensation = normalizedPickupCompensation(ride.pickupCompensation);
  const fareFinalization = normalizedFareFinalization(ride.fareFinalization);
  const fareSnapshot = ride.fareSnapshot && typeof ride.fareSnapshot === 'object' ? ride.fareSnapshot : {};
  const lineItems =
    Array.isArray(fareSnapshot.lineItems) && fareSnapshot.lineItems.length
      ? fareSnapshot.lineItems.map((item: any) => ({ ...item }))
      : buildRideFareLineItems(fareSnapshot, {
          applied: ride.appliedSnapshot,
          waiting: waiting ?? ride.waiting,
          pickup: pickupCompensation,
        });
  const dto: Record<string, any> = {
    rideId: String(ride.rideId ?? ''),
    ...(ride.companyId ? { companyId: String(ride.companyId) } : {}),
    status: String(ride.status ?? 'searching_driver'),
    vehicleClass: String(ride.vehicleClass ?? ''),
    ...(ride.zoneId ? { zoneId: String(ride.zoneId) } : {}),
    ...(ride.quoteId ? { quoteId: String(ride.quoteId) } : {}),
    ...(pickup ? { pickup } : {}),
    ...(drop ? { drop } : {}),
    ...(Array.isArray(ride.stops) && ride.stops.length
      ? {
          stops: ride.stops.map((s: any) => ({ ...s })),
          currentStopIndex: Math.max(0, Math.trunc(Number(ride.currentStopIndex) || 0)),
          stopEvents: Array.isArray(ride.stopEvents) ? ride.stopEvents.map((e: any) => ({ ...e })) : [],
        }
      : {}),
    ...(ride.scheduledAt
      ? {
          scheduledAt: new Date(String(ride.scheduledAt)).toISOString(),
          ...(ride.scheduling && typeof ride.scheduling === 'object'
            ? { scheduling: { ...ride.scheduling } }
            : {}),
        }
      : {}),
    ...(ride.rideType === 'rental'
      ? {
          rideType: 'rental',
          ...(ride.rentalPackageCode ? { rentalPackageCode: String(ride.rentalPackageCode) } : {}),
          ...(ride.rentalSnapshot && typeof ride.rentalSnapshot === 'object'
            ? { rentalSnapshot: { ...ride.rentalSnapshot } }
            : {}),
          ...(ride.handoverMode ? { handoverMode: String(ride.handoverMode) } : {}),
          ...(ride.odometer && typeof ride.odometer === 'object'
            ? { odometer: { ...ride.odometer } }
            : {}),
          ...(ride.rentalTimer && typeof ride.rentalTimer === 'object'
            ? { rentalTimer: { ...ride.rentalTimer } }
            : {}),
        }
      : {}),
    fare: normalizeFare(ride.fareSnapshot),
    ...(ride.fareBreakdown && typeof ride.fareBreakdown === 'object'
      ? {
          fareBreakdown: {
            ...ride.fareBreakdown,
            ...(ride.fareBreakdown.split === undefined &&
            ride.splitSnapshot &&
            typeof ride.splitSnapshot === 'object'
              ? { split: { ...ride.splitSnapshot } }
              : {}),
          },
        }
      : Object.keys(fareSnapshot).length
        ? {
            fareBreakdown: buildKwiqdoFareBreakdown({
              fare: fareSnapshot,
              vehicleClass: ride.vehicleClass,
              distanceKm: ride.distanceKm,
              durationMin: ride.durationMin,
              applied: ride.appliedSnapshot,
              rateCard: ride.rateCardSnapshot,
              passActive: ride.passActive === true || ride.passApplied === true,
              platformFeeWaived: ride.platformFeeWaived === true,
              discountAppliedPaise: ride.discountAppliedPaise,
              discountRuleLabel: ride.discountRuleLabel,
              discountMonthlyCapPaise: ride.discountMonthlyCapPaise,
              discountMonthlyUsedPaise: ride.discountMonthlyUsedPaise,
              discountMonthlyRemainingPaise: ride.discountMonthlyRemainingPaise,
              paymentMode: ride.paymentMode,
              totalChargePaise: fareSnapshot.totalChargePaise,
            }),
          }
        : {}),
    lineItems,
    ...(waiting ? { waiting } : {}),
    ...(pickupCompensation ? { pickupCompensation } : {}),
    ...(fareFinalization ? { fareFinalization } : {}),
    ...(() => {
      const lockedFarePaise = resolveRideLockedFareDisplayPaise(ride);
      const cashbackAppliedPaise = Math.max(
        0,
        Math.trunc(Number(ride.cashbackAppliedPaise) || 0),
      );
      const discountAppliedPaise = Math.max(
        0,
        Math.trunc(Number(ride.discountAppliedPaise) || 0),
      );
      return {
        ...(lockedFarePaise !== undefined ? { lockedFarePaise } : {}),
        ...(lockedFarePaise !== undefined
          ? { fareBeforeDiscountPaise: lockedFarePaise }
          : {}),
        ...(lockedFarePaise !== undefined
          ? {
              totalPayablePaise: Math.max(
                0,
                lockedFarePaise - cashbackAppliedPaise - discountAppliedPaise,
              ),
            }
          : {}),
        ...(cashbackAppliedPaise > 0 ? { cashbackAppliedPaise } : {}),
        ...(discountAppliedPaise > 0 ? { discountAppliedPaise } : {}),
        ...(ride.discountRuleLabel ? { discountRuleLabel: String(ride.discountRuleLabel) } : {}),
        ...(ride.discountMonthlyCapPaise !== undefined
          ? { discountMonthlyCapPaise: Number(ride.discountMonthlyCapPaise) }
          : {}),
        ...(ride.discountMonthlyUsedPaise !== undefined
          ? { discountMonthlyUsedPaise: Number(ride.discountMonthlyUsedPaise) }
          : {}),
        ...(ride.discountMonthlyRemainingPaise !== undefined
          ? { discountMonthlyRemainingPaise: Number(ride.discountMonthlyRemainingPaise) }
          : {}),
        ...(Array.isArray(ride.savingsLines) && ride.savingsLines.length
          ? { savingsLines: ride.savingsLines.map((line: any) => ({ ...line })) }
          : {}),
        ...(typeof ride.passActive === 'boolean' ? { passActive: ride.passActive } : {}),
        personalQrWarning: RIDE_PERSONAL_QR_WARNING,
      };
    })(),
    ...(ride.combinedId ||
    (ride.combined && typeof ride.combined === 'object' && Object.keys(ride.combined).length)
      ? {
          combined: {
            ...(ride.combined && typeof ride.combined === 'object' ? ride.combined : {}),
            ...(ride.combinedId ? { combinedId: String(ride.combinedId) } : {}),
          },
        }
      : {}),
    ...(ride.paymentMode ? { paymentMode: String(ride.paymentMode) } : {}),
    ...(ride.paymentStatus ? { paymentStatus: String(ride.paymentStatus) } : {}),
    ...(ride.bookingPaymentMode
      ? { bookingPaymentMode: String(ride.bookingPaymentMode) }
      : {}),
    ...((ride.splitSnapshot && typeof ride.splitSnapshot === 'object') ||
    (ride.fareBreakdown && typeof ride.fareBreakdown === 'object' && ride.fareBreakdown.split)
      ? {
          split: {
            ...((ride.splitSnapshot && typeof ride.splitSnapshot === 'object'
              ? ride.splitSnapshot
              : ride.fareBreakdown.split) as Record<string, any>),
          },
        }
      : {}),
    ...(ride.payment?.splitId || ride.payment?.confirmedBySplit === true
      ? { splitFare: true }
      : {}),
    ...(ride.payment?.phase || ride.payment?.paymentStage
      ? { paymentStage: String(ride.payment.phase ?? ride.payment.paymentStage) }
      : ride.payment?.prepaid === true
        ? { paymentStage: 'prepaid' }
        : {}),
    ...(ride.payment?.qr && typeof ride.payment.qr === 'object'
      ? (() => {
          const qr = { ...ride.payment.qr };
          const qrStatus =
            String(ride.paymentStatus || '').toLowerCase() === 'paid'
              ? 'paid'
              : qr.status || 'active';
          return {
            ...(qrStatus ? { qrStatus } : {}),
            qr: { ...qr, ...(qrStatus ? { status: qrStatus } : {}) },
          };
        })()
      : {}),
    ...(driver ? { driver } : {}),
    ...(Number.isFinite(Number(ride.distanceKm)) ? { distanceKm: Number(ride.distanceKm) } : {}),
    ...(Number.isFinite(Number(ride.durationMin)) ? { durationMin: Number(ride.durationMin) } : {}),
    ...(Number.isFinite(Number(ride.dispatch?.etaMin)) ? { etaMin: Number(ride.dispatch.etaMin) } : {}),
    ...(ride.approximate !== undefined ? { approximate: ride.approximate === true } : {}),
    ...(ride.poolEnabled === true ? { poolEnabled: true } : {}),
    ...(ride.poolParentRideId ? { poolParentRideId: String(ride.poolParentRideId) } : {}),
    ...(ride.poolConsent && typeof ride.poolConsent === 'object'
      ? { poolConsent: { ...ride.poolConsent } }
      : {}),
    ...(Array.isArray(ride.poolCoRiders) && ride.poolCoRiders.length
      ? { poolCoRiders: ride.poolCoRiders.map((c: any) => ({ ...c })) }
      : {}),
  };
  const createdAt = iso(ride.createdAt);
  const assignedAt = iso(ride.assignedAt);
  const arrivedPickupAt = iso(ride.arrivedPickupAt);
  const startedAt = iso(ride.startedAt);
  const arrivedDropAt = iso(ride.arrivedDropAt);
  const completedAt = iso(ride.completedAt);
  const cancelledAt = iso(ride.cancelledAt);
  const ratedAt = iso(ride.ratedAt);
  if (createdAt) dto.createdAt = createdAt;
  if (assignedAt) dto.assignedAt = assignedAt;
  if (arrivedPickupAt) dto.arrivedPickupAt = arrivedPickupAt;
  if (startedAt) dto.startedAt = startedAt;
  if (arrivedDropAt) dto.arrivedDropAt = arrivedDropAt;
  if (completedAt) dto.completedAt = completedAt;
  if (cancelledAt) dto.cancelledAt = cancelledAt;
  const rating = Number(ride.rating);
  if (Number.isInteger(rating) && rating >= 1 && rating <= 5) dto.rating = rating;
  if (ratedAt) dto.ratedAt = ratedAt;
  if (ride.ratingComment) dto.ratingComment = String(ride.ratingComment);
  if (Array.isArray(ride.ratingTags) && ride.ratingTags.length) dto.ratingTags = [...ride.ratingTags].map(String);
  return dto;
}

/** Map a persisted RideOffer document to RideOfferDto. */
export function toRideOfferDto(rawOffer: any): Record<string, any> {
  const offer = plain(rawOffer) ?? {};
  const snapshot = offer.offerSnapshot && typeof offer.offerSnapshot === 'object' ? offer.offerSnapshot : {};
  const expiresAt = iso(offer.expiresAt) ?? new Date(0).toISOString();
  const grossFareRaw = Number(snapshot.grossFarePaise ?? snapshot.fareSubtotalPaise);
  const grossFarePaise = Number.isFinite(grossFareRaw) ? Math.max(0, Math.trunc(grossFareRaw)) : undefined;
  const netEarningsRaw = Number(snapshot.netEarningsPaise);
  const netEarningsPaise = Number.isFinite(netEarningsRaw)
    ? Math.max(0, Math.trunc(netEarningsRaw))
    : 0;
  const commissionRaw = Number(
    snapshot.commissionPaise ??
      snapshot.slabPreview?.commissionPaise ??
      (grossFarePaise !== undefined ? Math.max(0, grossFarePaise - netEarningsPaise) : NaN),
  );
  const commissionBpsRaw = Number(snapshot.commissionBps ?? snapshot.slabPreview?.rateBps);
  const dto: Record<string, any> = {
    offerId: String(offer.offerId ?? ''),
    rideId: String(offer.rideId ?? ''),
    vehicleClass: String(snapshot.vehicleClass ?? offer.vehicleClass ?? 'BIKE'),
    expiresAt,
    ...(snapshot.pickupAreaLabel ? { pickupAreaLabel: String(snapshot.pickupAreaLabel) } : {}),
    ...(snapshot.dropAreaLabel ? { dropAreaLabel: String(snapshot.dropAreaLabel) } : {}),
    ...(Number.isFinite(Number(snapshot.pickupDistanceKm))
      ? { pickupDistanceKm: Number(snapshot.pickupDistanceKm) }
      : {}),
    ...(Number.isFinite(Number(snapshot.roadKm)) ? { roadKm: Number(snapshot.roadKm) } : {}),
    ...(Number.isFinite(Number(snapshot.tripDistanceKm ?? snapshot.roadKm))
      ? { tripDistanceKm: Number(snapshot.tripDistanceKm ?? snapshot.roadKm) }
      : {}),
    ...(Number.isFinite(Number(snapshot.estimatedDurationMin))
      ? { estimatedDurationMin: Number(snapshot.estimatedDurationMin) }
      : {}),
    paymentMode: String(snapshot.paymentMode ?? 'online'),
    ...(Number.isFinite(Number(snapshot.fareSubtotalPaise))
      ? { fareSubtotalPaise: Number(snapshot.fareSubtotalPaise) }
      : {}),
    ...(grossFarePaise !== undefined ? { grossFarePaise } : {}),
    ...(Number.isFinite(Number(snapshot.pickupCompensationPaise))
      ? { pickupCompensationPaise: Number(snapshot.pickupCompensationPaise) }
      : {}),
    ...(Number.isFinite(commissionBpsRaw)
      ? { commissionBps: Math.max(0, Math.trunc(commissionBpsRaw)) }
      : {}),
    ...(Number.isFinite(commissionRaw)
      ? { commissionPaise: Math.max(0, Math.trunc(commissionRaw)) }
      : {}),
    netEarningsPaise,
    ...(snapshot.slabPreview && typeof snapshot.slabPreview === 'object'
      ? { slabPreview: snapshot.slabPreview }
      : {}),
    approximate: snapshot.approximate === true,
    ...(snapshot.rideType === 'rental'
      ? {
          rideType: 'rental',
          ...(snapshot.rentalSnapshot && typeof snapshot.rentalSnapshot === 'object'
            ? { rentalSnapshot: { ...snapshot.rentalSnapshot } }
            : {}),
        }
      : {}),
    ...(snapshot.combined && typeof snapshot.combined === 'object'
      ? { combined: { ...snapshot.combined } }
      : {}),
  };
  return dto;
}

/** Map a persisted RideAssignment + lease to RideAssignmentDto. */
export function toRideAssignmentDto(
  rawAssignment: any,
  ride?: any,
  leaseOverride?: { leaseToken?: string; leaseExpiresAt?: Date | string },
): Record<string, any> {
  const assignment = plain(rawAssignment) ?? {};
  const leaseToken = String(
    leaseOverride?.leaseToken ?? assignment.leaseToken ?? '',
  );
  const leaseExpires = iso(leaseOverride?.leaseExpiresAt ?? assignment.leaseExpiresAt) ?? new Date(0).toISOString();
  return {
    assignmentId: String(assignment.assignmentId ?? ''),
    rideId: String(assignment.rideId ?? ''),
    leaseToken,
    leaseExpiresAt: leaseExpires,
    ...(ride ? { ride: toRideDto(ride) } : {}),
  };
}

export function toRideActionAck(input: {
  rideId?: string;
  status?: string;
  message?: string;
}): Record<string, any> {
  return {
    ok: true,
    ...(input.rideId ? { rideId: String(input.rideId) } : {}),
    ...(input.status ? { status: String(input.status) } : {}),
    ...(input.message ? { message: String(input.message) } : {}),
  };
}

export function toRideCancellationResultDto(input: {
  ride: any;
  cancelledBy: string;
  feePaise: number;
  refundDuePaise: number;
  driverCompensationPaise?: number;
  policySnapshot?: Record<string, any>;
  chargeBreakdown?: Record<string, any>;
  evidenceSnapshot?: Record<string, any>;
  refund?: Record<string, any>;
  driverPenalty?: Record<string, any>;
}): Record<string, any> {
  return {
    ride: toRideDto(input.ride),
    cancelledBy: input.cancelledBy,
    feePaise: Math.max(0, Math.trunc(Number(input.feePaise) || 0)),
    refundDuePaise: Math.max(0, Math.trunc(Number(input.refundDuePaise) || 0)),
    ...(input.driverCompensationPaise !== undefined
      ? { driverCompensationPaise: Math.max(0, Math.trunc(Number(input.driverCompensationPaise) || 0)) }
      : {}),
    ...(input.policySnapshot ? { policySnapshot: input.policySnapshot } : {}),
    ...(input.chargeBreakdown ? { chargeBreakdown: input.chargeBreakdown } : {}),
    ...(input.evidenceSnapshot ? { evidenceSnapshot: input.evidenceSnapshot } : {}),
    ...(input.refund ? { refund: input.refund } : {}),
    ...(input.driverPenalty ? { driverPenalty: input.driverPenalty } : {}),
  };
}
