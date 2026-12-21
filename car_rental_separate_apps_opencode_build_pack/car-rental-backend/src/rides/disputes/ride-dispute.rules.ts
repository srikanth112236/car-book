import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'crypto';
import { buildRideFareLineItems } from '../pricing/ride-trip-charges.rules';
import { extractRideGeoPoint } from '../trip/ride-trip.rules';

/**
 * Pure Local Rides dispute resolution rules (Phase 3.5).
 *
 * Actions map to locked ride transitions:
 * - reject: disputed -> completed (no money movement)
 * - adjust: disputed -> completed (signed rider ledger adjustment)
 * - refund: disputed -> refunded (reversal ledger entries; full or pro-rata partial)
 * - close:  disputed -> closed (no money movement)
 */

export interface RideDisputeResolutionEvaluation {
  action: 'reject' | 'refund' | 'adjust' | 'close';
  disputeStatus: 'resolved' | 'rejected';
  nextRideStatus: 'completed' | 'refunded' | 'closed';
  refundPaise: number;
  adjustmentPaise: number;
  reverseLedgerEntries: boolean;
  postAdjustment: boolean;
  resolution: string;
}

export function normalizeRideDisputeEvidenceRefs(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const raw of input) {
    const text = String(raw ?? '').trim();
    if (!text) continue;
    if (text.length > 200) {
      throw new BadRequestException('evidenceRefs entries must be 200 characters or fewer');
    }
    if (!out.includes(text)) out.push(text);
  }
  if (out.length > 10) throw new BadRequestException('evidenceRefs supports at most 10 references');
  return out;
}

export const RIDE_DISPUTE_EVIDENCE_SNAPSHOT_VERSION = 1;
export const RIDE_DISPUTE_EVIDENCE_SNAPSHOT_MAX_CHARS = 64_000;

const SENSITIVE_SNAPSHOT_KEY_RE =
  /(hash|token|secret|password|deviceid|device_id|authorization|bankaccount|upiid|accountnumber|rawpayload)/i;

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const object = value as Record<string, unknown>;
  const keys = Object.keys(object).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(object[key])}`).join(',')}}`;
}

function snapshotString(value: unknown, maxLength = 240): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
  }
  const text = String(value).trim();
  if (!text) return undefined;
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function snapshotDate(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function snapshotNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  if (!Number.isFinite(num)) return undefined;
  return Math.round(num * 100) / 100;
}

function snapshotCoord(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  if (!Number.isFinite(num)) return undefined;
  return Math.round(num * 1_000_000) / 1_000_000;
}

function snapshotPoint(value: unknown, includeLabel = true): Record<string, any> | undefined {
  const point = extractRideGeoPoint(value as any);
  if (!point) return undefined;
  const raw = value as Record<string, any>;
  return {
    lat: point.lat,
    lng: point.lng,
    ...(includeLabel && raw?.pincode ? { pincode: String(raw.pincode).slice(0, 12) } : {}),
    ...(includeLabel && raw?.addressLabel ? { addressLabel: String(raw.addressLabel).slice(0, 200) } : {}),
  };
}

function sanitizeSnapshotValue(value: unknown, depth = 0): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (value instanceof Date) return snapshotDate(value);
  if (typeof value === 'string') return value.length > 300 ? value.slice(0, 300) : value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean') return value;
  if (depth >= 5) return undefined;
  if (Array.isArray(value)) {
    return value
      .slice(0, 30)
      .map((entry) => sanitizeSnapshotValue(entry, depth + 1))
      .filter((entry) => entry !== undefined);
  }
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    let count = 0;
    for (const [key, raw] of Object.entries(value as Record<string, any>)) {
      if (count >= 80) break;
      if (SENSITIVE_SNAPSHOT_KEY_RE.test(key)) continue;
      const sanitized = sanitizeSnapshotValue(raw, depth + 1);
      if (sanitized === undefined) continue;
      out[key] = sanitized;
      count += 1;
    }
    return out;
  }
  return undefined;
}

function sanitizeArrivalEvidence(raw: unknown): Record<string, any> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, any>;
  const request = src.request && typeof src.request === 'object' ? src.request : null;
  return {
    ...(src.stage ? { stage: String(src.stage) } : {}),
    verified: src.verified === true,
    ...(snapshotDate(src.startedAt) ? { startedAt: snapshotDate(src.startedAt) } : {}),
    ...(snapshotNumber(src.distanceM) !== undefined ? { distanceM: snapshotNumber(src.distanceM) } : {}),
    ...(snapshotNumber(src.radiusM) !== undefined ? { radiusM: snapshotNumber(src.radiusM) } : {}),
    ...(snapshotNumber(src.maxAccuracyM) !== undefined ? { maxAccuracyM: snapshotNumber(src.maxAccuracyM) } : {}),
    ...(snapshotNumber(src.serverDistanceM) !== undefined ? { serverDistanceM: snapshotNumber(src.serverDistanceM) } : {}),
    ...(snapshotDate(src.serverLocationAt) ? { serverLocationAt: snapshotDate(src.serverLocationAt) } : {}),
    ...(snapshotDate(src.otpVerifiedAt) ? { otpVerifiedAt: snapshotDate(src.otpVerifiedAt) } : {}),
    ...(request
      ? {
          request: {
            ...(snapshotCoord(request.lat) !== undefined ? { lat: snapshotCoord(request.lat) } : {}),
            ...(snapshotCoord(request.lng) !== undefined ? { lng: snapshotCoord(request.lng) } : {}),
            ...(snapshotNumber(request.accuracyM) !== undefined ? { accuracyM: snapshotNumber(request.accuracyM) } : {}),
            ...(snapshotDate(request.capturedAt) ? { capturedAt: snapshotDate(request.capturedAt) } : {}),
          },
        }
      : {}),
  };
}

function sanitizeFareSnapshot(ride: Record<string, any>): Record<string, any> {
  const fare =
    ride?.fareSnapshot && typeof ride.fareSnapshot === 'object'
      ? ride.fareSnapshot
      : ride?.fare && typeof ride.fare === 'object'
        ? ride.fare
        : {};
  const moneyFields = [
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
  ];
  const out: Record<string, any> = { currency: String(fare.currency ?? 'INR') };
  for (const field of moneyFields) {
    const num = Number(fare[field] ?? 0);
    out[field] = Number.isFinite(num) && num >= 0 ? Math.trunc(num) : 0;
  }
  const applied =
    ride?.appliedSnapshot && typeof ride.appliedSnapshot === 'object' ? ride.appliedSnapshot : {};
  const rawLineItems = Array.isArray(fare.lineItems)
    ? fare.lineItems
    : buildRideFareLineItems(fare, {
        applied,
        waiting: ride?.waiting,
        pickup: ride?.pickupCompensation,
      });
  out.lineItems = sanitizeSnapshotValue(rawLineItems.slice(0, 30));
  if (snapshotDate(fare.chargesFinalizedAt)) {
    out.chargesFinalizedAt = snapshotDate(fare.chargesFinalizedAt);
  }
  return out;
}

function sanitizePaymentSnapshot(ride: Record<string, any>): Record<string, any> {
  const payment = ride?.payment && typeof ride.payment === 'object' ? ride.payment : {};
  const fields = ['amountDuePaise', 'amountPaidPaise', 'refundAmountPaise'];
  const out: Record<string, any> = {
    ...(ride?.paymentMode ? { mode: String(ride.paymentMode) } : payment.mode ? { mode: String(payment.mode) } : {}),
    ...(ride?.paymentStatus || payment.status
      ? { status: String(ride?.paymentStatus ?? payment.status) }
      : {}),
  };
  for (const field of fields) {
    const value = Number(payment[field] ?? (field === 'amountDuePaise' ? ride?.amountDuePaise : field === 'amountPaidPaise' ? ride?.amountPaidPaise : undefined));
    if (Number.isFinite(value) && value >= 0) out[field] = Math.trunc(value);
  }
  for (const [key, raw] of [
    ['paidAt', payment.paidAt ?? ride?.paidAt],
    ['paymentReference', payment.paymentReference ?? ride?.paymentReference],
    ['phase', payment.phase ?? payment.paymentStage],
    ['provider', payment.provider],
    ['paymentId', payment.paymentId],
    ['refundStatus', payment.refundStatus],
  ] as Array<[string, unknown]>) {
    if (key === 'paidAt') {
      const value = snapshotDate(raw);
      if (value) out[key] = value;
    } else if (key === 'phase' || raw !== undefined && raw !== null && String(raw).trim()) {
      const value = snapshotString(raw, 120);
      if (value) out[key] = value;
    }
  }
  if (payment.prepaid === true) out.prepaid = true;
  if (payment.qr && typeof payment.qr === 'object') {
    out.qr = {
      ...(payment.qr.qrId ? { qrId: String(payment.qr.qrId) } : {}),
      ...(payment.qr.status ? { status: String(payment.qr.status) } : {}),
      ...(snapshotDate(payment.qr.paidAt) ? { paidAt: snapshotDate(payment.qr.paidAt) } : {}),
    };
  }
  return out;
}

/**
 * Build a bounded, sanitized, immutable evidence snapshot for a dispute. The
 * snapshot is built from persisted ride evidence only and explicitly excludes
 * OTP hashes, assignment lease tokens, device identifiers, rider contact
 * details and raw provider payloads. Hash covers the canonical snapshot.
 */
export function buildRideDisputeEvidenceSnapshot(
  ride: Record<string, any>,
  input: {
    disputeId: string;
    reasonCode: string;
    description: string;
    evidenceRefs?: string[];
    now?: Date;
  },
): { snapshot: Record<string, any>; hash: string } {
  const now = input?.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const rateCard =
    ride?.rateCardSnapshot && typeof ride.rateCardSnapshot === 'object'
      ? ride.rateCardSnapshot
      : ride?.rateCard && typeof ride.rateCard === 'object'
        ? ride.rateCard
        : {};
  const assignment = ride?.assignment && typeof ride.assignment === 'object' ? ride.assignment : {};
  const pickupCompensation =
    ride?.pickupCompensation && typeof ride.pickupCompensation === 'object'
      ? ride.pickupCompensation
      : assignment.pickupCompensation && typeof assignment.pickupCompensation === 'object'
        ? assignment.pickupCompensation
        : {};
  const waiting =
    ride?.waiting && typeof ride.waiting === 'object' ? ride.waiting : {};
  const raw = {
    snapshotVersion: RIDE_DISPUTE_EVIDENCE_SNAPSHOT_VERSION,
    capturedAt: now.toISOString(),
    dispute: {
      disputeId: String(input?.disputeId ?? ''),
      reasonCode: String(input?.reasonCode ?? ''),
      description: String(input?.description ?? '').slice(0, 1000),
      evidenceRefs: sanitizeSnapshotValue(
        (Array.isArray(input?.evidenceRefs) ? input.evidenceRefs : []).slice(0, 10),
      ),
    },
    ride: {
      rideId: String(ride?.rideId ?? ''),
      companyId: String(ride?.companyId ?? ''),
      status: String(ride?.status ?? ''),
      vehicleClass: String(ride?.vehicleClass ?? ''),
      zoneId: String(ride?.zoneId ?? ''),
      distanceKm: snapshotNumber(ride?.distanceKm),
      durationMin: snapshotNumber(ride?.durationMin),
      approximate: ride?.approximate === true,
      distanceSource: snapshotString(ride?.distanceSource, 80),
      createdAt: snapshotDate(ride?.createdAt),
      assignedAt: snapshotDate(ride?.assignedAt),
      arrivedPickupAt: snapshotDate(ride?.arrivedPickupAt),
      startedAt: snapshotDate(ride?.startedAt),
      arrivedDropAt: snapshotDate(ride?.arrivedDropAt),
      paymentPendingAt: snapshotDate(ride?.paymentPendingAt),
      completedAt: snapshotDate(ride?.completedAt),
      cancelledAt: snapshotDate(ride?.cancelledAt),
    },
    route: {
      pickup: snapshotPoint(ride?.pickup),
      drop: snapshotPoint(ride?.drop),
    },
    fare: sanitizeFareSnapshot(ride),
    fareFinalization:
      ride?.fareFinalization && typeof ride.fareFinalization === 'object'
        ? sanitizeSnapshotValue({
            version: ride.fareFinalization.version,
            applied: ride.fareFinalization.applied === true,
            locked: ride.fareFinalization.locked === true,
            finalizedAt: ride.fareFinalization.finalizedAt,
            reason: ride.fareFinalization.reason,
            waitingChargePaise: ride.fareFinalization.waitingChargePaise,
            pickupCompensationPaise: ride.fareFinalization.pickupCompensationPaise,
            previousTotalChargePaise: ride.fareFinalization.previousTotalChargePaise,
            newTotalChargePaise: ride.fareFinalization.newTotalChargePaise,
          })
        : undefined,
    rateCard: {
      rateCardId: snapshotString(rateCard.rateCardId, 120),
      version: snapshotNumber(rateCard.version),
      vehicleClass: snapshotString(rateCard.vehicleClass, 40),
      waitingFreeMinutes: snapshotNumber(rateCard.waitingFreeMinutes),
      waitingPerMinPaise: snapshotNumber(rateCard.waitingPerMinPaise),
      freePickupKm: snapshotNumber(rateCard.freePickupKm),
      pickupPerKmPaise: snapshotNumber(rateCard.pickupPerKmPaise),
      platformFeePaise: snapshotNumber(rateCard.platformFeePaise),
      taxPct: snapshotNumber(rateCard.taxPct),
      nightMultiplierBps: snapshotNumber(rateCard.nightMultiplierBps),
    },
    arrival: {
      pickup: sanitizeArrivalEvidence(ride?.arrival?.pickup),
      drop: sanitizeArrivalEvidence(ride?.arrival?.drop),
    },
    waiting: sanitizeSnapshotValue(waiting),
    pickupCompensation: sanitizeSnapshotValue(pickupCompensation),
    trip:
      ride?.trip && typeof ride.trip === 'object'
        ? {
            startedAt: snapshotDate(ride.trip.startedAt),
            endedAt: snapshotDate(ride.trip.endedAt),
            endedBy: snapshotString(ride.trip.endedBy, 80),
          }
        : undefined,
    assignment: {
      assignmentId: snapshotString(assignment.assignmentId, 120),
      riderId: snapshotString(assignment.riderId, 120),
      vehicleId: snapshotString(assignment.vehicleId, 120),
      status: snapshotString(assignment.status, 60),
      assignedAt: snapshotDate(assignment.assignedAt),
      acceptedAt: snapshotDate(assignment.acceptedAt),
      arrivedPickupAt: snapshotDate(assignment.arrivedPickupAt),
      startedAt: snapshotDate(assignment.startedAt),
      endedAt: snapshotDate(assignment.endedAt),
      pickupDistanceM: snapshotNumber(assignment.pickupDistanceM),
      pickupDistanceAt: snapshotDate(assignment.pickupDistanceAt),
    },
    payment: sanitizePaymentSnapshot(ride),
    refund:
      ride?.refund && typeof ride.refund === 'object'
        ? sanitizeSnapshotValue({
            refundId: ride.refund.refundId,
            amountPaise: ride.refund.amountPaise,
            status: ride.refund.status,
            paymentStatusAfter: ride.refund.paymentStatusAfter,
            partial: ride.refund.partial === true,
            processedAt: ride.refund.processedAt,
          })
        : undefined,
    cancellation:
      ride?.cancellation && typeof ride.cancellation === 'object'
        ? sanitizeSnapshotValue({
            cancelledBy: ride.cancellation.cancelledBy,
            reasonCode: ride.cancellation.reasonCode,
            feePaise: ride.cancellation.feePaise,
            refundDuePaise: ride.cancellation.refundDuePaise,
            waived: ride.cancellation.waived === true,
            waiverReason: ride.cancellation.waiverReason,
            waiting: ride.cancellation.waiting,
            pickupCharge: ride.cancellation.pickupCharge,
            chargeBreakdown: ride.cancellation.chargeBreakdown,
            cancelledAt: ride.cancellation.cancelledAt,
          })
        : undefined,
    redactions: [
      'otp_hashes',
      'assignment_lease_tokens',
      'device_ids',
      'rider_contact_details',
      'raw_provider_payloads',
    ],
  };
  const sanitized = sanitizeSnapshotValue(raw) as Record<string, any>;
  const serialized = stableStringify(sanitized);
  if (serialized.length > RIDE_DISPUTE_EVIDENCE_SNAPSHOT_MAX_CHARS) {
    throw new BadRequestException('Dispute evidence snapshot exceeds the bounded size limit');
  }
  const hash = createHash('sha256').update(serialized).digest('hex');
  return { snapshot: sanitized, hash };
}

/** Build the immutable resolution snapshot stored alongside the dispute. */
export function buildRideDisputeResolutionSnapshot(input: {
  disputeId: string;
  action: string;
  disputeStatus: string;
  nextRideStatus: string;
  rideStatusBefore: string;
  refundPaise?: number;
  adjustmentPaise?: number;
  reversalEntryIds?: string[];
  adjustmentEntryId?: string;
  resolution: string;
  totalChargePaise: number;
  evidenceSnapshotHash?: string;
  now?: Date;
}): Record<string, any> {
  const now = input?.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  return {
    snapshotVersion: RIDE_DISPUTE_EVIDENCE_SNAPSHOT_VERSION,
    capturedAt: now.toISOString(),
    disputeId: String(input?.disputeId ?? ''),
    action: String(input?.action ?? ''),
    disputeStatus: String(input?.disputeStatus ?? ''),
    nextRideStatus: String(input?.nextRideStatus ?? ''),
    rideStatusBefore: String(input?.rideStatusBefore ?? ''),
    refundPaise: Math.max(0, Math.trunc(Number(input?.refundPaise) || 0)),
    adjustmentPaise: Math.trunc(Number(input?.adjustmentPaise) || 0),
    reversalEntryIds: [...new Set((input?.reversalEntryIds ?? []).map(String))].slice(0, 50),
    ...(input?.adjustmentEntryId ? { adjustmentEntryId: String(input.adjustmentEntryId) } : {}),
    resolution: String(input?.resolution ?? '').slice(0, 500),
    totalChargePaise: Math.max(0, Math.trunc(Number(input?.totalChargePaise) || 0)),
    ...(input?.evidenceSnapshotHash
      ? { evidenceSnapshotHash: String(input.evidenceSnapshotHash) }
      : {}),
  };
}

export function evaluateRideDisputeResolution(input: {
  action: string;
  refundPaise?: number | null;
  adjustmentPaise?: number | null;
  totalChargePaise: number;
  note?: string | null;
}): RideDisputeResolutionEvaluation {
  const action = String(input?.action ?? '').trim().toLowerCase();
  if (!['reject', 'refund', 'adjust', 'close'].includes(action)) {
    throw new BadRequestException('action must be one of reject, refund, adjust, close');
  }
  const totalChargeRaw = Number(input.totalChargePaise);
  const totalChargePaise =
    Number.isSafeInteger(totalChargeRaw) && totalChargeRaw > 0 ? totalChargeRaw : 0;
  const note = input.note !== undefined && input.note !== null ? String(input.note).trim() : '';
  if (note.length > 500) throw new BadRequestException('note must be 500 characters or fewer');

  if (action === 'reject' || action === 'close') {
    if (input.refundPaise !== undefined && input.refundPaise !== null && Number(input.refundPaise) !== 0) {
      throw new BadRequestException('reject/close actions cannot include a refund amount');
    }
    if (input.adjustmentPaise !== undefined && input.adjustmentPaise !== null && Number(input.adjustmentPaise) !== 0) {
      throw new BadRequestException('reject/close actions cannot include an adjustment amount');
    }
    return {
      action: action as 'reject' | 'close',
      disputeStatus: action === 'reject' ? 'rejected' : 'resolved',
      nextRideStatus: action === 'reject' ? 'completed' : 'closed',
      refundPaise: 0,
      adjustmentPaise: 0,
      reverseLedgerEntries: false,
      postAdjustment: false,
      resolution: note || (action === 'reject' ? 'Dispute rejected' : 'Dispute closed'),
    };
  }

  if (action === 'refund') {
    if (input.adjustmentPaise !== undefined && input.adjustmentPaise !== null && Number(input.adjustmentPaise) !== 0) {
      throw new BadRequestException('refund action cannot include an adjustment amount');
    }
    if (totalChargePaise <= 0) {
      throw new UnprocessableEntityException({
        code: 'RIDE_REFUND_NOT_ALLOWED',
        message: 'Ride has no refundable charge',
      });
    }
    const explicit =
      input.refundPaise !== undefined && input.refundPaise !== null ? Number(input.refundPaise) : undefined;
    const refundPaise = explicit !== undefined ? explicit : totalChargePaise;
    if (!Number.isSafeInteger(refundPaise) || refundPaise <= 0 || refundPaise > totalChargePaise) {
      throw new UnprocessableEntityException({
        code: 'RIDE_REFUND_NOT_ALLOWED',
        message: `refundPaise must be an integer between 1 and the locked total charge ${totalChargePaise}`,
        totalChargePaise,
      });
    }
    return {
      action: 'refund',
      disputeStatus: 'resolved',
      nextRideStatus: 'refunded',
      refundPaise,
      adjustmentPaise: 0,
      reverseLedgerEntries: true,
      postAdjustment: false,
      resolution: note || 'Dispute refund approved',
    };
  }

  // adjust
  if (input.refundPaise !== undefined && input.refundPaise !== null && Number(input.refundPaise) !== 0) {
    throw new BadRequestException('adjust action cannot include a refund amount');
  }
  const adjustmentRaw = Number(input.adjustmentPaise);
  if (!Number.isSafeInteger(adjustmentRaw) || adjustmentRaw === 0) {
    throw new BadRequestException('adjust action requires a non-zero safe integer adjustmentPaise');
  }
  return {
    action: 'adjust',
    disputeStatus: 'resolved',
    nextRideStatus: 'completed',
    refundPaise: 0,
    adjustmentPaise: adjustmentRaw,
    reverseLedgerEntries: false,
    postAdjustment: true,
    resolution: note || 'Dispute adjusted',
  };
}
