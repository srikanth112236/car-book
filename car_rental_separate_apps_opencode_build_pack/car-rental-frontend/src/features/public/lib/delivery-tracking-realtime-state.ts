import type {
  DeliveryRealtimeEnvelope,
  DeliveryTrackingLocation,
  DeliveryTrackingProofStage,
  DeliveryTrackingReceipt,
  DeliveryTrackingResult,
  DeliveryTrackingRider,
  DeliveryTrackingTimelineEntry,
} from '../types/delivery';

/**
 * Pure realtime patch reducer for the customer tracking page.
 *
 * Sequenced backend envelopes may carry a compact `tracking` patch
 * (status, safe rider snapshot, proof, receipt, rating/cancellation/dispute)
 * either nested under `data.tracking` or as top-level `data` fields. This
 * reducer validates every field before applying it, ignores raw phone/address
 * fields entirely, and appends a timeline entry only when the status actually
 * changes — so `tracking:updated` patches (rate/dispute/reassign) never
 * duplicate timeline entries.
 */

export interface AppliedTrackingEnvelope {
  tracking: DeliveryTrackingResult;
  timeline: DeliveryTrackingTimelineEntry[];
  patch: Partial<DeliveryTrackingResult>;
  statusChanged: boolean;
  hasRiderInPatch: boolean;
}

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function finiteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function isValidIso(value: string): boolean {
  return Boolean(value) && Number.isFinite(new Date(value).getTime());
}

export function riderFromTrackingData(data: Record<string, any>): DeliveryTrackingRider | null {
  const source = isRecord(data.tracking) && isRecord(data.tracking.rider)
    ? data.tracking.rider
    : isRecord(data.rider)
      ? data.rider
      : null;
  if (!source) return null;
  const name = cleanString(source.name);
  const vehicleClass = cleanString(source.vehicleClass);
  if (!name || !['2W', '3W'].includes(vehicleClass)) return null;
  const rating = finiteNumber(source.rating);
  const vehicleNumberMasked = cleanString(source.vehicleNumberMasked);
  const phoneMasked = cleanString(source.phoneMasked);
  return {
    name,
    vehicleClass,
    ...(rating !== undefined && rating >= 0 && rating <= 5 ? { rating } : {}),
    ...(vehicleNumberMasked ? { vehicleNumberMasked } : {}),
    ...(phoneMasked ? { phoneMasked } : {}),
  };
}

function proofStageFrom(
  value: unknown,
  stage: 'pickup' | 'drop',
): DeliveryTrackingProofStage | null {
  if (!isRecord(value)) return null;
  const status = cleanString(value.status) === 'verified' ? 'verified' : 'pending';
  const photoCount = finiteNumber(value.photoCount);
  const arrivalDistanceM = finiteNumber(value.arrivalDistanceM);
  const capturedAt = cleanString(value.capturedAt);
  return {
    stage,
    status,
    otpVerified: value.otpVerified === true,
    ...(photoCount !== undefined && photoCount >= 0 ? { photoCount: Math.trunc(photoCount) } : {}),
    ...(value.hasSignature === true ? { hasSignature: true } : {}),
    ...(capturedAt && isValidIso(capturedAt) ? { capturedAt } : {}),
    ...(value.arrivalVerified === true ? { arrivalVerified: true } : {}),
    ...(arrivalDistanceM !== undefined && arrivalDistanceM >= 0 ? { arrivalDistanceM } : {}),
  };
}

function receiptFrom(value: unknown): DeliveryTrackingReceipt | null {
  if (!isRecord(value)) return null;
  const jobNumber = cleanString(value.jobNumber);
  const total = finiteNumber(value.total);
  if (!jobNumber || total === undefined) return null;
  const deliveredAt = cleanString(value.deliveredAt);
  const paymentDisclosure = cleanString(value.paymentDisclosure);
  return {
    jobNumber,
    total,
    currency: cleanString(value.currency) || 'INR',
    paymentMode: cleanString(value.paymentMode) || 'prepaid',
    paymentStatus: cleanString(value.paymentStatus) || 'pending',
    ...(deliveredAt && isValidIso(deliveredAt) ? { deliveredAt } : {}),
    ...(paymentDisclosure ? { paymentDisclosure } : {}),
  };
}

function cancellationFrom(value: unknown): DeliveryTrackingResult['cancellation'] | null {
  if (!isRecord(value)) return null;
  const out: Record<string, any> = {};
  for (const key of ['cancelledAt', 'cancelledBy', 'reason', 'note', 'stage', 'paymentStatus', 'refundExecution', 'refundDisclosure'] as const) {
    const text = cleanString(value[key]);
    if (text) out[key] = text;
  }
  for (const key of ['totalAmount', 'cancellationFee', 'refundableAmount'] as const) {
    const numeric = finiteNumber(value[key]);
    if (numeric !== undefined) out[key] = numeric;
  }
  return Object.keys(out).length ? (out as DeliveryTrackingResult['cancellation']) : null;
}

function disputeFrom(value: unknown): DeliveryTrackingResult['dispute'] | null {
  if (!isRecord(value)) return null;
  const out: Record<string, any> = {};
  for (const key of ['disputeId', 'activeDisputeId', 'status', 'reason', 'openedAt'] as const) {
    const text = cleanString(value[key]);
    if (text) out[key] = text;
  }
  return Object.keys(out).length ? out : null;
}

function locationFromData(
  data: Record<string, any>,
  fallbackUpdatedAt: string,
): DeliveryTrackingLocation | null {
  const lat = finiteNumber(data.lat);
  const lng = finiteNumber(data.lng);
  if (lat === undefined || lng === undefined || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }
  const heading = finiteNumber(data.heading);
  const accuracyM = finiteNumber(data.accuracyM ?? data.accuracy);
  const updatedAt =
    typeof data.ts === 'string' && data.ts ? data.ts : fallbackUpdatedAt;
  return {
    lat,
    lng,
    ...(heading !== undefined ? { heading } : {}),
    ...(accuracyM !== undefined ? { accuracyM } : {}),
    updatedAt,
    stale: false,
  };
}

/** Extract the validated tracking patch carried by a realtime envelope. */
export function trackingPatchFromEnvelope(
  envelope: DeliveryRealtimeEnvelope,
): Partial<DeliveryTrackingResult> {
  const data = isRecord(envelope.data) ? (envelope.data as Record<string, any>) : {};
  const source: Record<string, any> = isRecord(data.tracking) ? data.tracking : data;
  const patch: Partial<DeliveryTrackingResult> = {};

  const status =
    isRecord(data.tracking)
      ? cleanString(source.status)
      : envelope.type === 'job:state_changed' || envelope.type === 'tracking:updated'
        ? cleanString(data.nextState) || cleanString(data.status) || cleanString(source.status)
        : '';
  if (status) patch.status = status;

  const rider = riderFromTrackingData(data);
  if (rider) patch.rider = rider;

  const etaSec = finiteNumber(source.etaSec ?? data.etaSec);
  if (etaSec !== undefined && etaSec >= 0) patch.etaSec = etaSec;

  const rating = finiteNumber(source.rating ?? data.rating);
  if (rating !== undefined && rating >= 1 && rating <= 5) patch.rating = rating;
  const ratedAt = cleanString(source.ratedAt ?? data.ratedAt);
  if (ratedAt && isValidIso(ratedAt)) patch.ratedAt = ratedAt;

  const cancellation = cancellationFrom(source.cancellation ?? data.cancellation);
  if (cancellation) patch.cancellation = cancellation;
  const dispute = disputeFrom(source.dispute ?? data.dispute);
  if (dispute) patch.dispute = dispute;

  const proofOfPickup = proofStageFrom(source.proofOfPickup ?? data.proofOfPickup, 'pickup');
  if (proofOfPickup) patch.proofOfPickup = proofOfPickup;
  const proofOfDrop = proofStageFrom(source.proofOfDrop ?? data.proofOfDrop, 'drop');
  if (proofOfDrop) patch.proofOfDrop = proofOfDrop;

  const receipt = receiptFrom(source.receipt ?? data.receipt);
  if (receipt) patch.receipt = receipt;

  if (typeof source.otpRequired === 'boolean') patch.otpRequired = source.otpRequired;
  else if (typeof data.otpRequired === 'boolean') patch.otpRequired = data.otpRequired;

  if (envelope.type === 'rider:location_update') {
    const location = locationFromData(data, envelope.ts);
    if (location) patch.riderLocation = location;
  }

  return patch;
}

function appendTimelineEntry(
  previous: DeliveryTrackingTimelineEntry[],
  entry: DeliveryTrackingTimelineEntry,
): DeliveryTrackingTimelineEntry[] {
  const last = previous[previous.length - 1];
  if (last && last.status === entry.status && last.at === entry.at) return previous;
  return [...previous, entry].slice(-40);
}

/** Apply one sequenced envelope to tracking state (pure, immutable). */
export function applyTrackingEnvelope(
  previousTracking: DeliveryTrackingResult,
  previousTimeline: DeliveryTrackingTimelineEntry[],
  envelope: DeliveryRealtimeEnvelope,
): AppliedTrackingEnvelope {
  const patch = trackingPatchFromEnvelope(envelope);
  const data = isRecord(envelope.data) ? (envelope.data as Record<string, any>) : {};
  const statusChanged = Boolean(patch.status && patch.status !== previousTracking.status);
  const tracking: DeliveryTrackingResult = { ...previousTracking, ...patch };
  let timeline = previousTimeline;
  if (envelope.type === 'job:state_changed' && patch.status && statusChanged) {
    timeline = appendTimelineEntry(previousTimeline, {
      status: patch.status,
      at: envelope.ts,
      ...(typeof data.note === 'string' && data.note.trim() ? { note: String(data.note) } : {}),
    });
  }
  return {
    tracking,
    timeline,
    patch,
    statusChanged,
    hasRiderInPatch: Boolean(patch.rider),
  };
}
