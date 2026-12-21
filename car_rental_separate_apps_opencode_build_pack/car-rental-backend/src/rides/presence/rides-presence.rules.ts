import type {
  RideEligibilityCandidate,
  RideEligibilityDocumentInput,
} from '../dispatch/ride-eligibility';

/**
 * Local Rides Phase 8.1 presence hot-path rules (pure, deterministic).
 *
 * Redis layout:
 * - `rides:presence:rider:{company}:{rider}` -> JSON RidePresenceSnapshot (TTL)
 * - `rides:presence:geo:{company}` -> GEO sorted set of eligible rider positions
 * - `rides:presence:h3:{company}:{h3r9}` -> set of rider ids in that r9 cell
 * - `rides:presence:eligibility:{company}:{rider}` -> cached projection JSON
 *
 * Raw coordinates are only accepted from the existing server-validated
 * `/rider/location` ingestion path. This module never fabricates location,
 * availability or eligibility data.
 */
export const RIDE_PRESENCE_DEFAULTS = {
  persistIntervalMs: 10_000,
  minPersistIntervalMs: 1_000,
  maxPersistIntervalMs: 30_000,
  presenceTtlSec: 45,
  minPresenceTtlSec: 5,
  maxPresenceTtlSec: 300,
  projectionTtlSec: 120,
  minProjectionTtlSec: 10,
  maxProjectionTtlSec: 900,
} as const;

export const RIDE_PRESENCE_PROJECTION_VERSION = 1 as const;

export interface RidesPresencePolicy {
  /** Maximum age between database persistence samples for hot presence pings. */
  persistIntervalMs: number;
  /** TTL for rider presence + GEO/H3 membership keys. */
  presenceTtlSec: number;
  /** TTL for the cached static eligibility projection. */
  projectionTtlSec: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function envNumber(env: NodeJS.ProcessEnv | undefined, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveRidesPresencePolicy(
  env: NodeJS.ProcessEnv = process.env,
): RidesPresencePolicy {
  return {
    persistIntervalMs: clamp(
      envNumber(
        env,
        'RIDES_LOCATION_PERSIST_INTERVAL_MS',
        RIDE_PRESENCE_DEFAULTS.persistIntervalMs,
      ),
      RIDE_PRESENCE_DEFAULTS.minPersistIntervalMs,
      RIDE_PRESENCE_DEFAULTS.maxPersistIntervalMs,
    ),
    presenceTtlSec: clamp(
      envNumber(env, 'RIDES_PRESENCE_TTL_SEC', RIDE_PRESENCE_DEFAULTS.presenceTtlSec),
      RIDE_PRESENCE_DEFAULTS.minPresenceTtlSec,
      RIDE_PRESENCE_DEFAULTS.maxPresenceTtlSec,
    ),
    projectionTtlSec: clamp(
      envNumber(
        env,
        'RIDES_ELIGIBILITY_PROJECTION_TTL_SEC',
        RIDE_PRESENCE_DEFAULTS.projectionTtlSec,
      ),
      RIDE_PRESENCE_DEFAULTS.minProjectionTtlSec,
      RIDE_PRESENCE_DEFAULTS.maxProjectionTtlSec,
    ),
  };
}

function keyPart(value: unknown): string {
  return encodeURIComponent(String(value ?? '').trim());
}

export const RIDES_PRESENCE_KEYS = {
  prefix: 'rides:presence',
  rider(companyId: string, riderId: string): string {
    return `rides:presence:rider:${keyPart(companyId)}:${keyPart(riderId)}`;
  },
  geo(companyId: string): string {
    return `rides:presence:geo:${keyPart(companyId)}`;
  },
  h3(companyId: string, h3r9: string): string {
    return `rides:presence:h3:${keyPart(companyId)}:${keyPart(h3r9)}`;
  },
  eligibility(companyId: string, riderId: string): string {
    return `rides:presence:eligibility:${keyPart(companyId)}:${keyPart(riderId)}`;
  },
} as const;

export interface RidePresenceSnapshot {
  companyId: string;
  riderId: string;
  riderExists: boolean;
  status: string;
  acceptingJobs: boolean;
  version?: number;
  since?: string;
  lastHeartbeatAt?: string;
  lastLocationAt?: string;
  lat?: number;
  lng?: number;
  accuracyM?: number;
  h3r8?: string;
  h3r9?: string;
  heading?: number;
  speedKph?: number;
  batteryPct?: number;
  platform?: string;
  seq?: number;
  stale: boolean;
  mockLocationFlagged: boolean;
  activeJobId?: string;
  activeAssignmentId?: string;
  lastDeviceId?: string;
  autoOfflineFromStatus?: string;
  sosActiveUntil?: string;
  sosEventId?: string;
  sosZoneIds?: string[];
  smoothedLocation?: Record<string, any>;
  persistedAt?: string;
  updatedAt?: string;
}

export interface RideEligibilityProjection {
  version: typeof RIDE_PRESENCE_PROJECTION_VERSION;
  companyId: string;
  riderId: string;
  cachedAt: string;
  activeVehicleId: string | null;
  candidate: {
    rider: Record<string, any>;
    vehicle: Record<string, any> | null;
    documents?: Array<Record<string, any>>;
    subscription: Record<string, any> | null;
    earningsModel: string;
    commissionModeActive: boolean;
    compliance: Record<string, any>;
  };
}

export interface RidePresenceCandidate {
  presence: RidePresenceSnapshot;
  projection: RideEligibilityProjection | null;
  distanceKm: number | null;
}

function cleanString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  return text || undefined;
}

function finiteNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function isoString(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function validCoords(lat: unknown, lng: unknown): boolean {
  const nLat = Number(lat);
  const nLng = Number(lng);
  return (
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    nLat >= -90 &&
    nLat <= 90 &&
    nLng >= -180 &&
    nLng <= 180
  );
}

/** Convert an availability DB row (or partial update) into a Redis presence snapshot. */
export function availabilityRowToPresenceSnapshot(
  companyId: string,
  riderId: string,
  row: Record<string, any> | null | undefined,
  options: {
    persistedAt?: Date | string | null;
    riderExists?: boolean;
    existing?: RidePresenceSnapshot | null;
  } = {},
): RidePresenceSnapshot {
  const src = row && typeof row === 'object' ? row : {};
  const existing = options.existing ?? null;
  const lat = finiteNumber(src.lat);
  const lng = finiteNumber(src.lng);
  const sosZoneIds = Array.isArray(src.sosZoneIds)
    ? src.sosZoneIds.map((entry: any) => cleanString(entry)).filter(Boolean).slice(0, 20)
    : existing?.sosZoneIds;
  const smoothedLocation =
    src.smoothedLocation && typeof src.smoothedLocation === 'object'
      ? { ...src.smoothedLocation }
      : existing?.smoothedLocation;
  return {
    companyId,
    riderId,
    riderExists: options.riderExists ?? existing?.riderExists ?? true,
    status: String(src.status ?? existing?.status ?? 'OFFLINE').toUpperCase(),
    acceptingJobs: src.acceptingJobs === true,
    ...(finiteNumber(src.version) !== undefined
      ? { version: finiteNumber(src.version) }
      : existing?.version !== undefined
        ? { version: existing.version }
        : {}),
    ...(cleanString(isoString(src.since)) ?? existing?.since
      ? { since: cleanString(isoString(src.since)) ?? existing?.since }
      : {}),
    ...(cleanString(isoString(src.lastHeartbeatAt)) ?? existing?.lastHeartbeatAt
      ? {
          lastHeartbeatAt:
            cleanString(isoString(src.lastHeartbeatAt)) ?? existing?.lastHeartbeatAt,
        }
      : {}),
    ...(cleanString(isoString(src.lastLocationAt)) ?? existing?.lastLocationAt
      ? {
          lastLocationAt:
            cleanString(isoString(src.lastLocationAt)) ?? existing?.lastLocationAt,
        }
      : {}),
    ...(lat !== undefined ? { lat } : existing?.lat !== undefined ? { lat: existing.lat } : {}),
    ...(lng !== undefined ? { lng } : existing?.lng !== undefined ? { lng: existing.lng } : {}),
    ...(finiteNumber(src.accuracyM) !== undefined
      ? { accuracyM: finiteNumber(src.accuracyM) }
      : existing?.accuracyM !== undefined
        ? { accuracyM: existing.accuracyM }
        : {}),
    ...(cleanString(src.h3r8) ?? existing?.h3r8 ? { h3r8: cleanString(src.h3r8) ?? existing?.h3r8 } : {}),
    ...(cleanString(src.h3r9) ?? existing?.h3r9 ? { h3r9: cleanString(src.h3r9) ?? existing?.h3r9 } : {}),
    ...(finiteNumber(src.heading) !== undefined
      ? { heading: finiteNumber(src.heading) }
      : existing?.heading !== undefined
        ? { heading: existing.heading }
        : {}),
    ...(finiteNumber(src.speedKph) !== undefined
      ? { speedKph: finiteNumber(src.speedKph) }
      : existing?.speedKph !== undefined
        ? { speedKph: existing.speedKph }
        : {}),
    ...(finiteNumber(src.batteryPct) !== undefined
      ? { batteryPct: finiteNumber(src.batteryPct) }
      : existing?.batteryPct !== undefined
        ? { batteryPct: existing.batteryPct }
        : {}),
    ...(cleanString(src.platform) ?? existing?.platform
      ? { platform: cleanString(src.platform) ?? existing?.platform }
      : {}),
    ...(finiteNumber(src.lastSeq) !== undefined
      ? { seq: finiteNumber(src.lastSeq) }
      : finiteNumber(src.seq) !== undefined
        ? { seq: finiteNumber(src.seq) }
        : existing?.seq !== undefined
          ? { seq: existing.seq }
          : {}),
    stale: src.stale === true,
    mockLocationFlagged: src.mockLocationFlagged === true,
    ...(cleanString(src.activeJobId) ?? existing?.activeJobId
      ? { activeJobId: cleanString(src.activeJobId) ?? existing?.activeJobId }
      : {}),
    ...(cleanString(src.activeAssignmentId) ?? existing?.activeAssignmentId
      ? {
          activeAssignmentId:
            cleanString(src.activeAssignmentId) ?? existing?.activeAssignmentId,
        }
      : {}),
    ...(cleanString(src.lastDeviceId) ?? existing?.lastDeviceId
      ? { lastDeviceId: cleanString(src.lastDeviceId) ?? existing?.lastDeviceId }
      : {}),
    ...(cleanString(src.autoOfflineFromStatus) ?? existing?.autoOfflineFromStatus
      ? {
          autoOfflineFromStatus:
            cleanString(src.autoOfflineFromStatus) ?? existing?.autoOfflineFromStatus,
        }
      : {}),
    ...(cleanString(src.sosActiveUntil) ?? existing?.sosActiveUntil
      ? {
          sosActiveUntil:
            cleanString(src.sosActiveUntil) ?? existing?.sosActiveUntil,
        }
      : {}),
    ...(cleanString(src.sosEventId) ?? existing?.sosEventId
      ? { sosEventId: cleanString(src.sosEventId) ?? existing?.sosEventId }
      : {}),
    ...(sosZoneIds && sosZoneIds.length > 0 ? { sosZoneIds: sosZoneIds as string[] } : {}),
    ...(smoothedLocation ? { smoothedLocation } : {}),
    ...(cleanString(isoString(options.persistedAt)) ??
    cleanString(isoString(src.persistedAt)) ??
    cleanString(existing?.persistedAt)
      ? {
          persistedAt:
            cleanString(isoString(options.persistedAt)) ??
            cleanString(isoString(src.persistedAt)) ??
            cleanString(existing?.persistedAt),
        }
      : {}),
    ...(cleanString(isoString(src.updatedAt)) ?? existing?.updatedAt
      ? { updatedAt: cleanString(isoString(src.updatedAt)) ?? existing?.updatedAt }
      : {}),
  };
}

/** Normalize untrusted JSON read from Redis. Returns null when required ids are missing. */
export function normalizeRidePresenceSnapshot(raw: unknown): RidePresenceSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, any>;
  const companyId = cleanString(src.companyId);
  const riderId = cleanString(src.riderId);
  if (!companyId || !riderId) return null;
  const snapshot = availabilityRowToPresenceSnapshot(companyId, riderId, src, {
    riderExists: src.riderExists !== false,
  });
  // availabilityRowToPresenceSnapshot maps `seq` from `lastSeq`; preserve explicit seq
  // and keep flag booleans safe from malformed Redis data.
  if (finiteNumber(src.seq) !== undefined && snapshot.seq === undefined) {
    snapshot.seq = finiteNumber(src.seq);
  }
  snapshot.stale = src.stale === true;
  snapshot.mockLocationFlagged = src.mockLocationFlagged === true;
  snapshot.acceptingJobs = src.acceptingJobs === true;
  if (!validCoords(snapshot.lat, snapshot.lng)) {
    delete snapshot.lat;
    delete snapshot.lng;
  }
  return snapshot;
}

/** Convert a cached presence snapshot back into the availability-row shape used by ingest logic. */
export function presenceSnapshotToAvailabilityRow(snapshot: RidePresenceSnapshot): Record<string, any> {
  const lat = finiteNumber(snapshot.lat);
  const lng = finiteNumber(snapshot.lng);
  const date = (value?: string) => {
    if (!value) return undefined;
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed : undefined;
  };
  const hasCoords = validCoords(lat, lng);
  return {
    companyId: snapshot.companyId,
    riderId: snapshot.riderId,
    status: snapshot.status,
    acceptingJobs: snapshot.acceptingJobs,
    ...(snapshot.version !== undefined ? { version: snapshot.version } : {}),
    ...(snapshot.since ? { since: date(snapshot.since) } : {}),
    ...(snapshot.lastHeartbeatAt ? { lastHeartbeatAt: date(snapshot.lastHeartbeatAt) } : {}),
    ...(snapshot.lastLocationAt ? { lastLocationAt: date(snapshot.lastLocationAt) } : {}),
    ...(hasCoords
      ? {
          lat: Number(lat),
          lng: Number(lng),
          geo: { type: 'Point', coordinates: [Number(lng), Number(lat)] },
        }
      : {}),
    ...(snapshot.accuracyM !== undefined ? { accuracyM: snapshot.accuracyM } : {}),
    ...(snapshot.h3r8 ? { h3r8: snapshot.h3r8 } : {}),
    ...(snapshot.h3r9 ? { h3r9: snapshot.h3r9 } : {}),
    ...(snapshot.heading !== undefined ? { heading: snapshot.heading } : {}),
    ...(snapshot.speedKph !== undefined ? { speedKph: snapshot.speedKph } : {}),
    ...(snapshot.batteryPct !== undefined ? { batteryPct: snapshot.batteryPct } : {}),
    ...(snapshot.platform ? { platform: snapshot.platform } : {}),
    ...(snapshot.seq !== undefined ? { lastSeq: snapshot.seq } : {}),
    stale: snapshot.stale,
    mockLocationFlagged: snapshot.mockLocationFlagged,
    ...(snapshot.activeJobId ? { activeJobId: snapshot.activeJobId } : {}),
    ...(snapshot.activeAssignmentId ? { activeAssignmentId: snapshot.activeAssignmentId } : {}),
    ...(snapshot.lastDeviceId ? { lastDeviceId: snapshot.lastDeviceId } : {}),
    ...(snapshot.autoOfflineFromStatus
      ? { autoOfflineFromStatus: snapshot.autoOfflineFromStatus }
      : {}),
    ...(snapshot.sosActiveUntil ? { sosActiveUntil: date(snapshot.sosActiveUntil) } : {}),
    ...(snapshot.sosEventId ? { sosEventId: snapshot.sosEventId } : {}),
    ...(Array.isArray(snapshot.sosZoneIds) ? { sosZoneIds: [...snapshot.sosZoneIds] } : {}),
    ...(snapshot.smoothedLocation ? { smoothedLocation: { ...snapshot.smoothedLocation } } : {}),
    ...(snapshot.updatedAt ? { updatedAt: date(snapshot.updatedAt) } : {}),
  };
}

/**
 * Merge an availability patch into an existing presence snapshot.
 * `undefined` leaves a field untouched; `null` clears an optional field.
 */
export function mergeRidePresencePatch(
  existing: RidePresenceSnapshot | null | undefined,
  companyId: string,
  riderId: string,
  patch: Record<string, any>,
): RidePresenceSnapshot {
  const merged: Record<string, any> = existing ? { ...existing } : {};
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (key === 'remove' || value === undefined) continue;
    if (value === null) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  const normalized = normalizeRidePresenceSnapshot({ ...merged, companyId, riderId });
  if (normalized) return normalized;
  return availabilityRowToPresenceSnapshot(companyId, riderId, {}, { existing: existing ?? null });
}

/**
 * Deterministic time-sampled persistence decision. State transitions
 * (status/active-ride/spoof changes) pass `force: true` so they are not delayed
 * by sampling.
 */
export function shouldPersistRideLocationSample(input: {
  previousPersistedAt?: Date | string | null;
  now: Date;
  intervalMs: number;
  force?: boolean;
}): boolean {
  if (input.force === true) return true;
  const prevRaw = input.previousPersistedAt;
  if (!prevRaw) return true;
  const prev = prevRaw instanceof Date ? prevRaw : new Date(String(prevRaw));
  if (!Number.isFinite(prev.getTime())) return true;
  const interval = Math.max(0, Number.isFinite(input.intervalMs) ? input.intervalMs : 0);
  const ageMs = input.now.getTime() - prev.getTime();
  return ageMs < 0 || ageMs >= interval;
}

/** Build the static candidate subset cached as an eligibility projection. */
export function buildRideEligibilityProjectionFromRows(input: {
  companyId: string;
  riderId: string;
  rider: Record<string, any>;
  vehicleRows?: Array<Record<string, any>>;
  documentRows?: Array<Record<string, any>> | null;
  subscription?: Record<string, any> | null;
  complianceRow?: Record<string, any> | null;
  now?: Date;
}): RideEligibilityProjection {
  const { companyId, riderId, rider } = input;
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const vehicleRows = Array.isArray(input.vehicleRows) ? input.vehicleRows : [];
  const activeVehicle =
    vehicleRows.find((row) => String(row.vehicleId) === String(rider.activeVehicleId ?? '')) ??
    vehicleRows.find((row) => String(row.status ?? 'active') === 'active') ??
    vehicleRows[0] ??
    null;
  const vehicleClass = String(activeVehicle?.vehicleClass ?? '').trim().toUpperCase();
  const earningsModel = String(rider.rideEarningsModel ?? rider.earningsModel ?? 'commission')
    .trim()
    .toLowerCase();
  const complianceRow = input.complianceRow ?? null;
  const slabOverrideRaw = complianceRow?.slabOverrideRateBps;
  let slabOverrideBps: number | undefined;
  if (slabOverrideRaw !== undefined && slabOverrideRaw !== null && slabOverrideRaw !== '') {
    const parsed = Number(slabOverrideRaw);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 10000) {
      slabOverrideBps = Math.trunc(parsed);
    }
  }
  const documents = Array.isArray(input.documentRows)
    ? input.documentRows.map((doc) => ({
        documentId: doc.documentId,
        type: doc.type,
        status: doc.status,
        expiresAt: doc.expiresAt,
        vehicleId: doc.vehicleId,
        companyId: doc.companyId ?? companyId,
      }))
    : undefined;
  const subscription = input.subscription ?? null;
  return {
    version: RIDE_PRESENCE_PROJECTION_VERSION,
    companyId,
    riderId,
    cachedAt: now.toISOString(),
    activeVehicleId: activeVehicle?.vehicleId ? String(activeVehicle.vehicleId) : null,
    candidate: {
      rider: {
        riderId: String(rider.riderId ?? riderId),
        companyId: rider.companyId,
        status: rider.status,
        kycStatus: rider.kycStatus,
        documentsVerified: rider.documentsVerified === true,
        documentsExpireAt: rider.documentsExpireAt,
        suspended: rider.suspended === true,
        suspendedUntil: rider.suspendedUntil,
        suspensionReason: rider.suspensionReason,
        supportBlocked: rider.supportBlocked === true,
        cooldownUntil: rider.cooldownUntil,
        penaltyHoldUntil: rider.penaltyHoldUntil,
        rideEarningsModel: rider.rideEarningsModel,
        earningsModel: rider.earningsModel,
        commissionModeActive: rider.commissionModeActive !== false,
        rating: rider.rating,
        acceptanceRate: rider.acceptanceRate,
        completedJobs: rider.completedJobs,
        priorityDispatchWeight: rider.priorityDispatchWeight,
        lastJobCompletedAt: rider.lastJobCompletedAt,
        recentCancellations: rider.recentCancellations,
        activeWarnings: rider.activeWarnings,
      },
      vehicle: activeVehicle
        ? {
            vehicleId: activeVehicle.vehicleId,
            companyId: activeVehicle.companyId,
            active:
              activeVehicle.active !== false &&
              String(activeVehicle.status ?? 'active') === 'active',
            vehicleClass,
            seats: activeVehicle.seats,
            isAC: activeVehicle.isAC === true || activeVehicle.ac === true,
            documentsVerified: activeVehicle.documentsVerified === true,
          }
        : null,
      ...(documents !== undefined ? { documents } : {}),
      subscription: subscription
        ? {
            companyId: subscription.companyId,
            status: subscription.status,
            startsAt: subscription.startsAt,
            endsAt: subscription.endsAt,
            graceEndsAt: subscription.graceEndsAt,
            zoneIds: subscription.zoneIds,
            vehicleClasses: Array.isArray(subscription.vehicleClasses)
              ? subscription.vehicleClasses.map((entry: any) =>
                  String(entry || '').trim().toUpperCase(),
                )
              : [],
          }
        : null,
      earningsModel,
      commissionModeActive: rider.commissionModeActive !== false,
      compliance: {
        paymentPolicy: complianceRow?.paymentPolicy ?? 'standard',
        ...(complianceRow?.rollingPaymentPolicy
          ? { rollingPaymentPolicy: complianceRow.rollingPaymentPolicy }
          : {}),
        onlineOnlyOverride: complianceRow?.onlineOnlyOverride === true,
        ...(slabOverrideBps !== undefined ? { slabOverrideRateBps: slabOverrideBps } : {}),
        onlineSharePct: Number(complianceRow?.onlineSharePct ?? 0),
        rollingWindowRides: Number(complianceRow?.rollingWindowRides ?? 0),
        duesPaise: Number(complianceRow?.duesPaise ?? 0),
        blocked: complianceRow?.blocked === true,
        ...(complianceRow?.blockReason ? { blockReason: complianceRow.blockReason } : {}),
        ...(complianceRow?.cooldownUntil ? { cooldownUntil: complianceRow.cooldownUntil } : {}),
        ...(complianceRow?.cooldownReason ? { cooldownReason: complianceRow.cooldownReason } : {}),
        ...(complianceRow?.duesCaps ? { caps: complianceRow.duesCaps } : {}),
      },
    },
  };
}

/** Convert a cached projection + live presence into the pure eligibility candidate input. */
export function buildRideEligibilityCandidateFromPresence(
  presence: RidePresenceSnapshot,
  projection: RideEligibilityProjection,
  pickupDistanceKm: number | null,
): RideEligibilityCandidate {
  const lat = finiteNumber(presence.lat);
  const lng = finiteNumber(presence.lng);
  const hasCoords = validCoords(lat, lng);
  return {
    rider: { ...projection.candidate.rider },
    availability: {
      status: String(presence.status || 'OFFLINE').toUpperCase(),
      acceptingJobs: presence.acceptingJobs === true,
      lastHeartbeatAt: presence.lastHeartbeatAt,
      stale: presence.stale === true,
    },
    location: hasCoords
      ? {
          lat: Number(lat),
          lng: Number(lng),
          accuracyM: presence.accuracyM,
          capturedAt: presence.lastLocationAt ?? presence.lastHeartbeatAt,
          mocked: presence.mockLocationFlagged === true,
          spoofed: presence.mockLocationFlagged === true,
        }
      : null,
    vehicle: projection.candidate.vehicle ? { ...projection.candidate.vehicle } : null,
    ...(projection.candidate.documents
      ? {
          documents: projection.candidate.documents.map(
            (doc) => ({ ...doc }) as RideEligibilityDocumentInput,
          ),
        }
      : {}),
    subscription: projection.candidate.subscription
      ? { ...projection.candidate.subscription }
      : null,
    earningsModel: projection.candidate.earningsModel,
    commissionModeActive: projection.candidate.commissionModeActive,
    compliance: { ...projection.candidate.compliance },
    activeRideCount:
      presence.activeJobId || presence.activeAssignmentId || presence.status === 'BUSY' ? 1 : 0,
    distanceToPickupKm: pickupDistanceKm,
    etaToPickupMin: null,
  };
}
