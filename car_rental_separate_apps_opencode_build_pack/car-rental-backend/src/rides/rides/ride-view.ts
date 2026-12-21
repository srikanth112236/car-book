/**
 * Local Rides response view mappers (Phase 2.3).
 * Convert persisted ride/offer/assignment documents into the locked API DTO
 * shapes (all money integer paise, ISO timestamps, no internal secrets).
 */

import {
  RIDE_PERSONAL_QR_WARNING,
  resolveRideLockedFareDisplayPaise,
} from '../finance/ride-payment.rules';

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
  };
}

/** Map a persisted Ride document to RideDto. */
export function toRideDto(rawRide: any): Record<string, any> {
  const ride = plain(rawRide) ?? {};
  const assignment = ride.assignment && typeof ride.assignment === 'object' ? ride.assignment : {};
  const driver = driverFromAssignment(assignment, ride);
  const pickup = point(ride.pickup);
  const drop = point(ride.drop);
  const dto: Record<string, any> = {
    rideId: String(ride.rideId ?? ''),
    ...(ride.companyId ? { companyId: String(ride.companyId) } : {}),
    status: String(ride.status ?? 'searching_driver'),
    vehicleClass: String(ride.vehicleClass ?? ''),
    ...(ride.zoneId ? { zoneId: String(ride.zoneId) } : {}),
    ...(ride.quoteId ? { quoteId: String(ride.quoteId) } : {}),
    ...(pickup ? { pickup } : {}),
    ...(drop ? { drop } : {}),
    fare: normalizeFare(ride.fareSnapshot),
    ...(() => {
      const lockedFarePaise = resolveRideLockedFareDisplayPaise(ride);
      return {
        ...(lockedFarePaise !== undefined ? { lockedFarePaise } : {}),
        personalQrWarning: RIDE_PERSONAL_QR_WARNING,
      };
    })(),
    ...(ride.paymentMode ? { paymentMode: String(ride.paymentMode) } : {}),
    ...(ride.paymentStatus ? { paymentStatus: String(ride.paymentStatus) } : {}),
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
  };
  const createdAt = iso(ride.createdAt);
  const assignedAt = iso(ride.assignedAt);
  const arrivedPickupAt = iso(ride.arrivedPickupAt);
  const startedAt = iso(ride.startedAt);
  const arrivedDropAt = iso(ride.arrivedDropAt);
  const completedAt = iso(ride.completedAt);
  const cancelledAt = iso(ride.cancelledAt);
  if (createdAt) dto.createdAt = createdAt;
  if (assignedAt) dto.assignedAt = assignedAt;
  if (arrivedPickupAt) dto.arrivedPickupAt = arrivedPickupAt;
  if (startedAt) dto.startedAt = startedAt;
  if (arrivedDropAt) dto.arrivedDropAt = arrivedDropAt;
  if (completedAt) dto.completedAt = completedAt;
  if (cancelledAt) dto.cancelledAt = cancelledAt;
  return dto;
}

/** Map a persisted RideOffer document to RideOfferDto. */
export function toRideOfferDto(rawOffer: any): Record<string, any> {
  const offer = plain(rawOffer) ?? {};
  const snapshot = offer.offerSnapshot && typeof offer.offerSnapshot === 'object' ? offer.offerSnapshot : {};
  const expiresAt = iso(offer.expiresAt) ?? new Date(0).toISOString();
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
    ...(Number.isFinite(Number(snapshot.estimatedDurationMin))
      ? { estimatedDurationMin: Number(snapshot.estimatedDurationMin) }
      : {}),
    paymentMode: String(snapshot.paymentMode ?? 'online'),
    ...(Number.isFinite(Number(snapshot.fareSubtotalPaise))
      ? { fareSubtotalPaise: Number(snapshot.fareSubtotalPaise) }
      : {}),
    ...(Number.isFinite(Number(snapshot.pickupCompensationPaise))
      ? { pickupCompensationPaise: Number(snapshot.pickupCompensationPaise) }
      : {}),
    netEarningsPaise: Number.isFinite(Number(snapshot.netEarningsPaise))
      ? Math.max(0, Math.trunc(Number(snapshot.netEarningsPaise)))
      : 0,
    ...(snapshot.slabPreview && typeof snapshot.slabPreview === 'object'
      ? { slabPreview: snapshot.slabPreview }
      : {}),
    approximate: snapshot.approximate === true,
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
