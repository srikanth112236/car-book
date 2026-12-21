import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { extractRideGeoPoint } from '../trip/ride-trip.rules';

/**
 * Local Rides SOS, rating/review and smooth-driver signal pure rules
 * (Phase 6.5).
 *
 * Safety location snapshots are honest: missing/stale/mocked locations are
 * labelled rather than fabricated. Smooth-driver signals are stored for future
 * analysis only — no penalty, rating or dispatch effect is applied.
 */

export const RIDE_SOS_STATUSES = ['open', 'acknowledged', 'resolved'] as const;
export type RideSosStatus = (typeof RIDE_SOS_STATUSES)[number];

export const RIDE_SOS_ACTIVE_STATUSES = [
  'searching_driver',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
] as const;

export const RIDE_SOS_ACTOR_ROLES = ['customer', 'rider', 'ops', 'system'] as const;
export type RideSosActorRole = (typeof RIDE_SOS_ACTOR_ROLES)[number];

export const RIDE_SOS_LOCATION_SHARE_DEFAULT_MIN = 30;
export const RIDE_SOS_LOCATION_SHARE_MIN_MIN = 5;
export const RIDE_SOS_LOCATION_SHARE_MAX_MIN = 120;
export const RIDE_SOS_LOCATION_STALE_SECONDS = 300;

export const RIDE_RATING_ELIGIBLE_STATUSES = ['completed', 'closed'] as const;
export const RIDE_RATING_TAG_MAX_COUNT = 10;
export const RIDE_RATING_TAG_MAX_LENGTH = 40;

export const RIDE_SMOOTH_SIGNAL_TYPES = [
  'harsh_brake',
  'harsh_acceleration',
  'sharp_turn',
  'speeding',
  'smooth',
] as const;
export type RideSmoothDriverSignalType = (typeof RIDE_SMOOTH_SIGNAL_TYPES)[number];
export const RIDE_SMOOTH_SIGNAL_MAX_PER_REQUEST = 50;
export const RIDE_SMOOTH_SIGNAL_MAX_STORED = 100;
export const RIDE_SMOOTH_SIGNAL_ACCEPT_STATUSES = [
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
  'completed',
] as const;
export const RIDE_SMOOTH_SIGNAL_DISCLOSURE =
  'Smooth-driver signals are stored for future analysis only; no driver penalty, rating or dispatch enforcement is applied.';

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed =
    value === undefined || value === null || String(value).trim() === ''
      ? NaN
      : Number.parseInt(String(value), 10);
  const raw = Number.isFinite(parsed) ? parsed : fallback;
  return Math.min(max, Math.max(min, raw));
}

function parseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function isFiniteInRange(value: unknown, min: number, max: number): boolean {
  const num = Number(value);
  return Number.isFinite(num) && num >= min && num <= max;
}

export function resolveRideSosLocationShareMinutes(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    env?.RIDES_SOS_LOCATION_SHARE_MINUTES,
    RIDE_SOS_LOCATION_SHARE_DEFAULT_MIN,
    RIDE_SOS_LOCATION_SHARE_MIN_MIN,
    RIDE_SOS_LOCATION_SHARE_MAX_MIN,
  );
}

export function isRideSosStatus(value: unknown): value is RideSosStatus {
  return (RIDE_SOS_STATUSES as readonly string[]).includes(clean(value).toLowerCase());
}

export function isRideSmoothDriverSignalType(value: unknown): value is RideSmoothDriverSignalType {
  return (RIDE_SMOOTH_SIGNAL_TYPES as readonly string[]).includes(clean(value).toLowerCase());
}

export interface NormalizedRideSosReportedLocation {
  lat: number;
  lng: number;
  accuracyM?: number;
  capturedAt?: string;
}

export function normalizeRideSosRequest(input: Record<string, any> | null | undefined): {
  reportedLocation?: NormalizedRideSosReportedLocation;
  note?: string;
} {
  const dto = input && typeof input === 'object' ? input : {};
  const rawLat = dto.lat;
  const rawLng = dto.lng;
  const hasLat = rawLat !== undefined && rawLat !== null && String(rawLat).trim() !== '';
  const hasLng = rawLng !== undefined && rawLng !== null && String(rawLng).trim() !== '';
  let reportedLocation: NormalizedRideSosReportedLocation | undefined;
  if (hasLat || hasLng) {
    const point = extractRideGeoPoint({ lat: rawLat, lng: rawLng });
    if (!point) {
      throw new BadRequestException('lat and lng must both be valid coordinates');
    }
    let accuracyM: number | undefined;
    if (dto.accuracyM !== undefined && dto.accuracyM !== null && String(dto.accuracyM).trim() !== '') {
      const accuracy = Number(dto.accuracyM);
      if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 5000) {
        throw new BadRequestException('accuracyM must be between 0 and 5000');
      }
      accuracyM = Math.round(accuracy * 10) / 10;
    }
    let capturedAt: string | undefined;
    if (dto.capturedAt !== undefined && dto.capturedAt !== null && String(dto.capturedAt).trim() !== '') {
      const captured = parseDate(dto.capturedAt);
      if (!captured) throw new BadRequestException('capturedAt must be a valid ISO date');
      capturedAt = captured.toISOString();
    }
    reportedLocation = {
      lat: point.lat,
      lng: point.lng,
      ...(accuracyM !== undefined ? { accuracyM } : {}),
      ...(capturedAt ? { capturedAt } : {}),
    };
  }
  let note: string | undefined;
  if (dto.note !== undefined && dto.note !== null) {
    const text = String(dto.note).trim();
    if (text.length > 500) throw new BadRequestException('note must be 500 characters or fewer');
    if (text) note = text;
  }
  return {
    ...(reportedLocation ? { reportedLocation } : {}),
    ...(note ? { note } : {}),
  };
}

export interface RideSosLocationPoint {
  lat: number;
  lng: number;
  accuracyM?: number;
  capturedAt?: string;
  source: string;
  stale?: boolean;
  mockLocationFlagged?: boolean;
}

export interface RideSosLocationSnapshot {
  capturedAt: string;
  available: boolean;
  source: 'reported' | 'server_availability' | 'none';
  primary: RideSosLocationPoint | null;
  reported: RideSosLocationPoint | null;
  server: RideSosLocationPoint | null;
  reason?: string;
}

/**
 * Build a bounded honest SOS location snapshot from optional device-reported
 * coordinates plus optional server availability evidence. Missing data is
 * labelled unavailable instead of invented.
 */
export function buildRideSosLocationSnapshot(input: {
  reported?: NormalizedRideSosReportedLocation | null;
  server?: {
    lat?: number | string | null;
    lng?: number | string | null;
    accuracyM?: number | string | null;
    capturedAt?: Date | string | null;
    stale?: boolean;
    mockLocationFlagged?: boolean;
    source?: string;
  } | null;
  now?: Date;
}): RideSosLocationSnapshot {
  const now = input?.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const nowIso = now.toISOString();
  let reported: RideSosLocationPoint | null = null;
  const reportedPoint = extractRideGeoPoint(input?.reported as any);
  if (reportedPoint) {
    const captured = parseDate(input?.reported?.capturedAt);
    const ageSec = captured ? (now.getTime() - captured.getTime()) / 1000 : null;
    const stale = ageSec !== null && (ageSec > RIDE_SOS_LOCATION_STALE_SECONDS || ageSec < -60);
    reported = {
      lat: reportedPoint.lat,
      lng: reportedPoint.lng,
      ...(input?.reported?.accuracyM !== undefined ? { accuracyM: input.reported.accuracyM } : {}),
      ...(captured ? { capturedAt: captured.toISOString() } : {}),
      source: 'device_gps',
      stale: Boolean(stale),
    };
  }
  let server: RideSosLocationPoint | null = null;
  const serverPoint = extractRideGeoPoint(input?.server as any);
  if (serverPoint) {
    const captured = parseDate(input?.server?.capturedAt);
    const ageSec = captured ? (now.getTime() - captured.getTime()) / 1000 : null;
    const stale =
      input?.server?.stale === true ||
      (ageSec !== null && (ageSec > RIDE_SOS_LOCATION_STALE_SECONDS || ageSec < -60));
    const accuracy = Number(input?.server?.accuracyM);
    server = {
      lat: serverPoint.lat,
      lng: serverPoint.lng,
      ...(Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 5000
        ? { accuracyM: Math.round(accuracy * 10) / 10 }
        : {}),
      ...(captured ? { capturedAt: captured.toISOString() } : {}),
      source: clean(input?.server?.source) || 'rider_availability',
      stale: Boolean(stale),
      mockLocationFlagged: input?.server?.mockLocationFlagged === true,
    };
  }
  const primary = reported ?? server ?? null;
  const source = reported ? 'reported' : server ? 'server_availability' : 'none';
  return {
    capturedAt: nowIso,
    available: Boolean(primary),
    source,
    primary,
    reported,
    server,
    ...(!primary ? { reason: 'LOCATION_UNAVAILABLE' } : {}),
  };
}

export function evaluateRideSosStatusUpdate(
  current: unknown,
  target: unknown,
): { ok: boolean; changed: boolean; reason?: string } {
  const from = clean(current).toLowerCase();
  const to = clean(target).toLowerCase();
  if (!isRideSosStatus(to) || to === 'open') {
    return { ok: false, changed: false, reason: 'SOS_STATUS_INVALID' };
  }
  if (!isRideSosStatus(from)) {
    return { ok: false, changed: false, reason: 'SOS_CURRENT_STATUS_INVALID' };
  }
  if (from === 'resolved') {
    return { ok: false, changed: false, reason: 'SOS_ALREADY_RESOLVED' };
  }
  if (from === to) {
    return { ok: true, changed: false };
  }
  if (from === 'open' && to === 'acknowledged') return { ok: true, changed: true };
  if (from === 'open' && to === 'resolved') return { ok: true, changed: true };
  if (from === 'acknowledged' && to === 'resolved') return { ok: true, changed: true };
  return { ok: false, changed: false, reason: 'SOS_INVALID_TRANSITION' };
}

export function normalizeRideRatingInput(input: Record<string, any> | null | undefined): {
  rating: number;
  comment?: string;
  tags: string[];
} {
  const dto = input && typeof input === 'object' ? input : {};
  const rating = Number(dto.rating);
  if (!Number.isSafeInteger(rating) || rating < 1 || rating > 5) {
    throw new BadRequestException('rating must be an integer between 1 and 5');
  }
  let comment: string | undefined;
  if (dto.comment !== undefined && dto.comment !== null) {
    const text = String(dto.comment).trim();
    if (text.length > 500) throw new BadRequestException('comment must be 500 characters or fewer');
    if (text) comment = text;
  }
  const tags: string[] = [];
  if (dto.tags !== undefined && dto.tags !== null) {
    if (!Array.isArray(dto.tags)) throw new BadRequestException('tags must be an array');
    if (dto.tags.length > RIDE_RATING_TAG_MAX_COUNT) {
      throw new BadRequestException(`tags supports at most ${RIDE_RATING_TAG_MAX_COUNT} entries`);
    }
    for (const raw of dto.tags) {
      const tag = String(raw ?? '').trim().toLowerCase();
      if (!tag) throw new BadRequestException('tags entries must not be empty');
      if (tag.length > RIDE_RATING_TAG_MAX_LENGTH) {
        throw new BadRequestException(`tags entries must be ${RIDE_RATING_TAG_MAX_LENGTH} characters or fewer`);
      }
      if (!tags.includes(tag)) tags.push(tag);
    }
  }
  return { rating, ...(comment ? { comment } : {}), tags };
}

export function applyRideRatingAggregate(
  current: { rating?: number | null; ratingCount?: number | null } | null | undefined,
  newRating: number,
): { rating: number; ratingCount: number } {
  if (!Number.isSafeInteger(newRating) || newRating < 1 || newRating > 5) {
    throw new BadRequestException('rating must be an integer between 1 and 5');
  }
  const priorCount = Math.max(0, Math.trunc(Number(current?.ratingCount) || 0));
  const priorRatingRaw = Number(current?.rating);
  const priorRating = Number.isFinite(priorRatingRaw) && priorRatingRaw >= 0 && priorRatingRaw <= 5
    ? priorRatingRaw
    : 0;
  const nextCount = priorCount + 1;
  const nextRating = Math.round(((priorRating * priorCount + newRating) / nextCount) * 100) / 100;
  return { rating: nextRating, ratingCount: nextCount };
}

export interface NormalizedRideSmoothDriverSignal {
  signalId: string;
  type: RideSmoothDriverSignalType;
  occurredAt: string;
  speedKmh?: number;
  magnitude?: number;
  source: 'rider_app';
  ingestedAt: string;
}

export function normalizeRideSmoothDriverSignals(
  input: Record<string, any> | null | undefined,
  options: { rideId: string; now?: Date },
): NormalizedRideSmoothDriverSignal[] {
  const now =
    options?.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const rideId = clean(options?.rideId);
  if (!rideId) throw new BadRequestException('rideId is required');
  const dto = input && typeof input === 'object' ? input : {};
  const rawSignals = dto.signals;
  if (!Array.isArray(rawSignals) || rawSignals.length === 0) {
    throw new BadRequestException('signals must be a non-empty array');
  }
  if (rawSignals.length > RIDE_SMOOTH_SIGNAL_MAX_PER_REQUEST) {
    throw new BadRequestException(`signals supports at most ${RIDE_SMOOTH_SIGNAL_MAX_PER_REQUEST} entries per request`);
  }
  const out: NormalizedRideSmoothDriverSignal[] = [];
  const seen = new Set<string>();
  for (const raw of rawSignals) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new BadRequestException('each signal must be an object');
    }
    const typeRaw = clean((raw as any).type).toLowerCase();
    if (!isRideSmoothDriverSignalType(typeRaw)) {
      throw new BadRequestException(`signal type must be one of ${RIDE_SMOOTH_SIGNAL_TYPES.join(', ')}`);
    }
    const occurred = parseDate((raw as any).occurredAt);
    if (!occurred) throw new BadRequestException('signal occurredAt must be a valid ISO date');
    if (occurred.getTime() > now.getTime() + 60_000) {
      throw new BadRequestException('signal occurredAt cannot be in the future');
    }
    let speedKmh: number | undefined;
    if ((raw as any).speedKmh !== undefined && (raw as any).speedKmh !== null && String((raw as any).speedKmh).trim() !== '') {
      if (!isFiniteInRange((raw as any).speedKmh, 0, 300)) {
        throw new BadRequestException('signal speedKmh must be between 0 and 300');
      }
      speedKmh = Math.round(Number((raw as any).speedKmh) * 10) / 10;
    }
    let magnitude: number | undefined;
    if ((raw as any).magnitude !== undefined && (raw as any).magnitude !== null && String((raw as any).magnitude).trim() !== '') {
      if (!isFiniteInRange((raw as any).magnitude, 0, 100)) {
        throw new BadRequestException('signal magnitude must be between 0 and 100');
      }
      magnitude = Math.round(Number((raw as any).magnitude) * 10) / 10;
    }
    const occurredAt = occurred.toISOString();
    const digest = createHash('sha256')
      .update(`${rideId}|${typeRaw}|${occurredAt}|${speedKmh ?? ''}|${magnitude ?? ''}`)
      .digest('hex')
      .slice(0, 20);
    const signalId = `rsig_${digest}`;
    if (seen.has(signalId)) continue;
    seen.add(signalId);
    out.push({
      signalId,
      type: typeRaw as RideSmoothDriverSignalType,
      occurredAt,
      ...(speedKmh !== undefined ? { speedKmh } : {}),
      ...(magnitude !== undefined ? { magnitude } : {}),
      source: 'rider_app',
      ingestedAt: now.toISOString(),
    });
  }
  return out;
}
