import { resolveHeartbeatMaxAgeSeconds, resolveLocationMaxAccuracyM } from '../riders/rider-eligibility';

/**
 * Admin live ops board pure rules (Chunk 7.1).
 *
 * Deterministic tenant-scoped projection of rider presence, pending delivery
 * jobs, SLA timers and stale-GPS alerts, plus a zone demand heatmap. No I/O;
 * `DeliveryDispatchOpsService.opsLive` supplies the tenant data. PII is
 * limited to display name and masked phone; full addresses/contact numbers
 * and lease tokens are never emitted.
 */

export const OPS_ACTIVE_RIDER_STATUSES = ['ONLINE', 'IDLE', 'BUSY', 'PAUSED'] as const;
export const OPS_PENDING_JOB_STATUSES = [
  'booked',
  'searching_rider',
  'no_rider_found',
  'rider_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'picked_up',
  'in_transit',
  'arrived_drop',
  'rto_in_progress',
  'disputed',
] as const;

export const OPS_STALE_GPS_REASONS = [
  'HEARTBEAT_MISSING',
  'HEARTBEAT_STALE',
  'LOCATION_MISSING',
  'LOCATION_STALE',
  'LOCATION_SPOOFED',
  'LOCATION_INACCURATE',
] as const;
export type OpsStaleGpsReason = (typeof OPS_STALE_GPS_REASONS)[number];

export const OPS_DISPATCH_SLA_DEFAULT_MINUTES = 5;
export const OPS_DISPATCH_SLA_MIN_MINUTES = 1;
export const OPS_DISPATCH_SLA_MAX_MINUTES = 60;
export const OPS_PICKUP_SLA_DEFAULT_MINUTES = 30;
export const OPS_PICKUP_SLA_MIN_MINUTES = 5;
export const OPS_PICKUP_SLA_MAX_MINUTES = 240;
export const OPS_DELIVERY_SLA_DEFAULT_MINUTES = 60;
export const OPS_DELIVERY_SLA_MIN_MINUTES = 10;
export const OPS_DELIVERY_SLA_MAX_MINUTES = 480;

export const OPS_ACTIVE_JOB_TIMELINE_STATUSES = new Set([
  'picked_up',
  'in_transit',
  'arrived_drop',
  'rto_in_progress',
  'disputed',
]);

export interface OpsLivePolicy {
  staleAfterSec: number;
  maxLocationAccuracyM: number;
  dispatchSlaMinutes: number;
  pickupSlaMinutes: number;
  deliverySlaMinutes: number;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function envInt(env: NodeJS.ProcessEnv | undefined, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveOpsDispatchSlaMinutes(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    envInt(env, 'DELIVERY_OPS_DISPATCH_SLA_MINUTES', OPS_DISPATCH_SLA_DEFAULT_MINUTES),
    OPS_DISPATCH_SLA_MIN_MINUTES,
    OPS_DISPATCH_SLA_MAX_MINUTES,
  );
}

export function resolveOpsPickupSlaMinutes(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    envInt(env, 'DELIVERY_OPS_PICKUP_SLA_MINUTES', OPS_PICKUP_SLA_DEFAULT_MINUTES),
    OPS_PICKUP_SLA_MIN_MINUTES,
    OPS_PICKUP_SLA_MAX_MINUTES,
  );
}

export function resolveOpsDeliverySlaMinutes(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    envInt(env, 'DELIVERY_OPS_DELIVERY_SLA_MINUTES', OPS_DELIVERY_SLA_DEFAULT_MINUTES),
    OPS_DELIVERY_SLA_MIN_MINUTES,
    OPS_DELIVERY_SLA_MAX_MINUTES,
  );
}

/** Reuses the dispatch eligibility heartbeat freshness threshold (default 45s). */
export function resolveOpsLivePolicy(env: NodeJS.ProcessEnv = process.env): OpsLivePolicy {
  return {
    staleAfterSec: resolveHeartbeatMaxAgeSeconds(env),
    maxLocationAccuracyM: resolveLocationMaxAccuracyM(env),
    dispatchSlaMinutes: resolveOpsDispatchSlaMinutes(env),
    pickupSlaMinutes: resolveOpsPickupSlaMinutes(env),
    deliverySlaMinutes: resolveOpsDeliverySlaMinutes(env),
  };
}

export function maskOpsPhone(phone: unknown): string | undefined {
  const raw = String(phone ?? '').replace(/\D/g, '');
  if (raw.length < 4) return undefined;
  if (raw.length === 10) return `${raw.slice(0, 2)}******${raw.slice(-2)}`;
  if (raw.length > 10) {
    const last10 = raw.slice(-10);
    return `${last10.slice(0, 2)}******${last10.slice(-2)}`;
  }
  return `${raw.slice(0, 1)}***${raw.slice(-1)}`;
}

function parseDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function iso(value: unknown): string | undefined {
  const date = parseDate(value);
  return date ? date.toISOString() : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function jobTimeline(job: any): any[] {
  return Array.isArray(job?.timeline) ? job.timeline : [];
}

function jobLastTimelineAt(job: any): Date | null {
  const timeline = jobTimeline(job);
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const at = parseDate(timeline[i]?.at);
    if (at) return at;
  }
  return null;
}

function jobStatusSince(job: any): Date | null {
  const status = String(job?.status ?? '');
  const timeline = jobTimeline(job);
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    if (String(timeline[i]?.status ?? '') === status) {
      const at = parseDate(timeline[i]?.at);
      if (at) return at;
    }
  }
  return jobLastTimelineAt(job);
}

function jobPickupProgressAt(job: any): Date | null {
  const timeline = jobTimeline(job);
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    if (String(timeline[i]?.status ?? '') === 'picked_up') {
      const at = parseDate(timeline[i]?.at);
      if (at) return at;
    }
  }
  return null;
}

export interface OpsJobSla {
  stage: 'dispatch' | 'pickup' | 'delivery';
  slaDeadline: Date;
  slaRemainingSec: number;
  slaOverdueSec: number;
  slaBreached: boolean;
}

/** Compute the status-stage SLA deadline/countdown for a pending job. */
export function computeOpsJobSla(job: any, now: Date, policy: OpsLivePolicy): OpsJobSla {
  const status = String(job?.status ?? '');
  let stage: OpsJobSla['stage'];
  let base: Date | null;
  let minutes: number;
  if (['booked', 'searching_rider', 'no_rider_found'].includes(status)) {
    stage = 'dispatch';
    base = parseDate(job?.dispatch?.startedAt) ?? parseDate(job?.createdAt) ?? now;
    minutes = policy.dispatchSlaMinutes;
  } else if (['rider_assigned', 'en_route_pickup', 'arrived_pickup'].includes(status)) {
    stage = 'pickup';
    base =
      parseDate(job?.schedule?.pickupSlotAt ?? job?.pickupSlotAt) ??
      parseDate(job?.assignment?.leaseIssuedAt) ??
      parseDate(job?.dispatch?.startedAt) ??
      parseDate(job?.createdAt) ??
      now;
    minutes = policy.pickupSlaMinutes;
  } else {
    stage = 'delivery';
    base =
      jobPickupProgressAt(job) ??
      parseDate(job?.dispatch?.startedAt) ??
      parseDate(job?.createdAt) ??
      now;
    minutes = policy.deliverySlaMinutes;
  }
  const slaDeadline = new Date(base.getTime() + minutes * 60_000);
  const diffMs = now.getTime() - slaDeadline.getTime();
  return {
    stage,
    slaDeadline,
    slaRemainingSec: Math.max(0, Math.ceil((slaDeadline.getTime() - now.getTime()) / 1000)),
    slaOverdueSec: Math.max(0, Math.floor(diffMs / 1000)),
    slaBreached: diffMs > 0,
  };
}

/** Detect stale/spoofed/inaccurate/no-signal GPS conditions from availability. */
export function detectStaleGpsReasons(
  availability: any,
  policy: OpsLivePolicy,
  now: Date,
): OpsStaleGpsReason[] {
  const reasons: OpsStaleGpsReason[] = [];
  const heartbeat = parseDate(availability?.lastHeartbeatAt);
  if (!heartbeat) {
    reasons.push('HEARTBEAT_MISSING');
  } else {
    const ageMs = now.getTime() - heartbeat.getTime();
    if (ageMs > policy.staleAfterSec * 1000 || ageMs < -5000) {
      reasons.push('HEARTBEAT_STALE');
    }
  }
  const geoCoordinates = Array.isArray(availability?.geo?.coordinates)
    ? availability.geo.coordinates
    : undefined;
  const lat = finiteNumber(availability?.lat ?? geoCoordinates?.[1]);
  const lng = finiteNumber(availability?.lng ?? geoCoordinates?.[0]);
  const hasLocation =
    lat !== undefined &&
    lng !== undefined &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180;
  if (!hasLocation) {
    reasons.push('LOCATION_MISSING');
  } else {
    const locationAt = parseDate(availability?.lastLocationAt);
    if (availability?.stale === true) {
      reasons.push('LOCATION_STALE');
    } else if (locationAt) {
      const ageMs = now.getTime() - locationAt.getTime();
      if (ageMs > policy.staleAfterSec * 1000 || ageMs < -5000) {
        reasons.push('LOCATION_STALE');
      }
    }
  }
  if (availability?.mockLocationFlagged === true) {
    reasons.push('LOCATION_SPOOFED');
  }
  const accuracyM = finiteNumber(availability?.accuracyM);
  if (accuracyM !== undefined && accuracyM > policy.maxLocationAccuracyM) {
    reasons.push('LOCATION_INACCURATE');
  }
  return reasons;
}

export type OpsRiderState = 'online' | 'idle' | 'busy' | 'paused';

function riderStateFor(status: unknown): OpsRiderState {
  const normalized = String(status ?? '').trim().toUpperCase();
  if (normalized === 'BUSY') return 'busy';
  if (normalized === 'IDLE') return 'idle';
  if (normalized === 'PAUSED') return 'paused';
  return 'online';
}

export interface OpsLiveInput {
  now: Date;
  env?: NodeJS.ProcessEnv;
  availabilities?: any[];
  riders?: any[];
  jobs?: any[];
  zones?: any[];
}

interface MappedRiderEntry {
  availability: any;
  rider: any;
  dto: Record<string, any>;
  alert: Record<string, any> | null;
  zoneIds: string[];
  state: OpsRiderState;
  stale: boolean;
  inRiderBoard: boolean;
}

function buildZoneDefinitions(zones: any[], jobs: any[], riderEntries: MappedRiderEntry[]): any[] {
  const byId = new Map<string, Record<string, any>>();
  for (const zone of Array.isArray(zones) ? zones : []) {
    const zoneId = String(zone?.zoneId ?? '').trim();
    if (!zoneId) continue;
    byId.set(zoneId, {
      zoneId,
      ...(zone.name ? { name: String(zone.name) } : {}),
      ...(zone.city ? { city: String(zone.city) } : {}),
      active: zone.active !== false,
      ...(zone.bbox && typeof zone.bbox === 'object' ? { bbox: zone.bbox } : {}),
      ...(Array.isArray(zone.pincodes) ? { pincodeCount: zone.pincodes.length } : {}),
    });
  }
  // Include zones referenced by pending jobs/riders even when no zone config row exists.
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const zoneId = String(job?.__zoneId ?? '').trim();
    if (zoneId && !byId.has(zoneId)) byId.set(zoneId, { zoneId, active: true });
  }
  for (const entry of riderEntries) {
    for (const zoneId of entry.zoneIds) {
      if (zoneId && !byId.has(zoneId)) byId.set(zoneId, { zoneId, active: true });
    }
  }
  return [...byId.values()];
}

/**
 * Project the live ops board from tenant rows. Pure/deterministic for tests.
 */
export function buildOpsLiveBoard(input: OpsLiveInput) {
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const env = input.env ?? process.env;
  const policy = resolveOpsLivePolicy(env);
  const ridersById = new Map<string, any>();
  for (const rider of Array.isArray(input.riders) ? input.riders : []) {
    const riderId = String(rider?.riderId ?? '').trim();
    if (riderId) ridersById.set(riderId, rider);
  }

  const mapped: MappedRiderEntry[] = [];
  for (const availability of Array.isArray(input.availabilities) ? input.availabilities : []) {
    const riderId = String(availability?.riderId ?? '').trim();
    if (!riderId) continue;
    const status = String(availability?.status ?? '').trim().toUpperCase();
    const activeStatus = (OPS_ACTIVE_RIDER_STATUSES as readonly string[]).includes(status);
    const activeJobId = availability?.activeJobId ? String(availability.activeJobId) : undefined;
    const inRiderBoard = activeStatus || Boolean(activeJobId);
    if (!inRiderBoard) continue;
    const rider = ridersById.get(riderId) ?? {};
    const geoCoordinates = Array.isArray(availability?.geo?.coordinates)
      ? availability.geo.coordinates
      : undefined;
    const lat = finiteNumber(availability?.lat ?? geoCoordinates?.[1]);
    const lng = finiteNumber(availability?.lng ?? geoCoordinates?.[0]);
    const heartbeatAt = parseDate(availability?.lastHeartbeatAt);
    const locationAt = parseDate(availability?.lastLocationAt);
    const reasons = detectStaleGpsReasons(availability, policy, now);
    const heartbeatAgeSec = heartbeatAt
      ? Math.max(0, Math.floor((now.getTime() - heartbeatAt.getTime()) / 1000))
      : undefined;
    const locationAgeSec = locationAt
      ? Math.max(0, Math.floor((now.getTime() - locationAt.getTime()) / 1000))
      : undefined;
    const state = riderStateFor(status);
    const zoneIds = Array.isArray(rider?.zoneIds) ? rider.zoneIds.map(String).filter(Boolean) : [];
    const dto: Record<string, any> = {
      riderId,
      ...(rider?.fullName ? { name: String(rider.fullName) } : {}),
      ...(rider?.phone ? { phoneMasked: maskOpsPhone(rider.phone) } : {}),
      availabilityStatus: status || 'OFFLINE',
      state,
      acceptingJobs: Boolean(availability?.acceptingJobs),
      ...(activeJobId ? { activeJobId } : {}),
      ...(availability?.activeAssignmentId
        ? { activeAssignmentId: String(availability.activeAssignmentId) }
        : {}),
      ...(lat !== undefined ? { lat } : {}),
      ...(lng !== undefined ? { lng } : {}),
      ...(finiteNumber(availability?.accuracyM) !== undefined
        ? { accuracyM: finiteNumber(availability.accuracyM) }
        : {}),
      ...(finiteNumber(availability?.heading) !== undefined
        ? { heading: finiteNumber(availability.heading) }
        : {}),
      ...(finiteNumber(availability?.batteryPct) !== undefined
        ? { batteryPct: finiteNumber(availability.batteryPct) }
        : {}),
      ...(availability?.platform ? { platform: String(availability.platform) } : {}),
      ...(iso(availability?.lastHeartbeatAt)
        ? { lastHeartbeatAt: iso(availability.lastHeartbeatAt) }
        : {}),
      ...(iso(availability?.lastLocationAt)
        ? { lastLocationAt: iso(availability.lastLocationAt) }
        : {}),
      ...(heartbeatAgeSec !== undefined ? { heartbeatAgeSec } : {}),
      ...(locationAgeSec !== undefined ? { locationAgeSec } : {}),
      stale: reasons.length > 0,
      staleReasons: reasons,
      mockLocationFlagged: availability?.mockLocationFlagged === true,
      sosActive: Boolean(
        parseDate(availability?.sosActiveUntil) &&
          parseDate(availability.sosActiveUntil)!.getTime() > now.getTime(),
      ),
      zoneIds,
      ...(Array.isArray(rider?.vehicleClasses) && rider.vehicleClasses.length
        ? { vehicleClasses: rider.vehicleClasses.map(String) }
        : {}),
    };
    const primaryReason = reasons[0];
    const alert = primaryReason
      ? {
          riderId,
          ...(rider?.fullName ? { name: String(rider.fullName) } : {}),
          ...(rider?.phone ? { phoneMasked: maskOpsPhone(rider.phone) } : {}),
          availabilityStatus: status || 'OFFLINE',
          ...(activeJobId ? { activeJobId } : {}),
          reasonCodes: reasons,
          primaryReason,
          ...(heartbeatAgeSec !== undefined ? { heartbeatAgeSec } : {}),
          ...(locationAgeSec !== undefined ? { locationAgeSec } : {}),
          staleAfterSec: policy.staleAfterSec,
          ...(finiteNumber(availability?.accuracyM) !== undefined
            ? { accuracyM: finiteNumber(availability.accuracyM) }
            : {}),
          maxAccuracyM: policy.maxLocationAccuracyM,
          ...(lat !== undefined ? { lat } : {}),
          ...(lng !== undefined ? { lng } : {}),
        }
      : null;
    mapped.push({
      availability,
      rider,
      dto,
      alert,
      zoneIds,
      state,
      stale: reasons.length > 0,
      inRiderBoard,
    });
  }

  const onlineRiders = mapped.filter((entry) => entry.inRiderBoard).map((entry) => entry.dto);
  const staleGpsAlerts = mapped
    .filter((entry) => entry.alert)
    .map((entry) => entry.alert as Record<string, any>);

  const pendingJobs = (Array.isArray(input.jobs) ? input.jobs : [])
    .filter((job) => (OPS_PENDING_JOB_STATUSES as readonly string[]).includes(String(job?.status ?? '')))
    .map((job) => {
      const sla = computeOpsJobSla(job, now, policy);
      const pickup = job?.pickup && typeof job.pickup === 'object' ? job.pickup : {};
      const drop = job?.drop && typeof job.drop === 'object' ? job.drop : {};
      const riderId = job?.assignment?.riderId ? String(job.assignment.riderId) : undefined;
      const rider = riderId ? ridersById.get(riderId) : undefined;
      const zoneId =
        String(
          pickup.zoneId ??
            job?.pricingSnapshot?.pricingRuleSnapshot?.zoneId ??
            job?.pricingSnapshot?.zoneId ??
            '',
        ).trim() || undefined;
      const edgeUnreachable = job?.edgeCase?.unreachable;
      const waitingTimerActive = edgeUnreachable?.active === true;
      const pickupGeo =
        pickup.geo && typeof pickup.geo === 'object'
          ? {
              ...(finiteNumber(pickup.geo.lat) !== undefined ? { lat: finiteNumber(pickup.geo.lat) } : {}),
              ...(finiteNumber(pickup.geo.lng) !== undefined ? { lng: finiteNumber(pickup.geo.lng) } : {}),
            }
          : undefined;
      return {
        jobId: String(job?.jobId ?? ''),
        jobNumber: String(job?.jobNumber ?? ''),
        status: String(job?.status ?? ''),
        vehicleClass: String(job?.vehicleClass ?? ''),
        ...(iso(job?.createdAt) ? { createdAt: iso(job.createdAt) } : {}),
        ...(iso(jobStatusSince(job)) ? { statusSince: iso(jobStatusSince(job)) } : {}),
        ...(riderId ? { riderId } : {}),
        ...(rider?.fullName ? { riderName: String(rider.fullName) } : {}),
        total: round2(Number(job?.pricingSnapshot?.total ?? job?.payment?.amount ?? 0) || 0),
        paymentMode: String(job?.payment?.mode ?? 'prepaid'),
        ...(zoneId ? { pickupZoneId: zoneId } : {}),
        ...(pickup.locality || pickup.area
          ? { pickupLocality: String(pickup.locality ?? pickup.area) }
          : {}),
        ...(pickup.city ? { pickupCity: String(pickup.city) } : {}),
        ...(pickup.pincode ? { pickupPincode: String(pickup.pincode) } : {}),
        ...(drop.locality || drop.area
          ? { dropLocality: String(drop.locality ?? drop.area) }
          : {}),
        ...(drop.pincode ? { dropPincode: String(drop.pincode) } : {}),
        ...(job?.dispatch?.wave !== undefined && job?.dispatch?.wave !== null
          ? { dispatchWave: Number(job.dispatch.wave) }
          : {}),
        ...(iso(job?.dispatch?.startedAt)
          ? { dispatchStartedAt: iso(job.dispatch.startedAt) }
          : {}),
        redispatchCount: Number(job?.dispatch?.redispatchCount ?? 0) || 0,
        waitingTimerActive,
        ...(iso(edgeUnreachable?.deadlineAt)
          ? { waitingDeadlineAt: iso(edgeUnreachable.deadlineAt) }
          : {}),
        slaStage: sla.stage,
        slaDeadline: sla.slaDeadline.toISOString(),
        slaRemainingSec: sla.slaRemainingSec,
        slaOverdueSec: sla.slaOverdueSec,
        slaBreached: sla.slaBreached,
        ...(pickupGeo && (pickupGeo.lat !== undefined || pickupGeo.lng !== undefined)
          ? { pickupGeo }
          : {}),
      };
    })
    .sort((a, b) => {
      if (a.slaBreached !== b.slaBreached) return a.slaBreached ? -1 : 1;
      if (a.slaBreached && b.slaBreached) return b.slaOverdueSec - a.slaOverdueSec;
      return String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''));
    });

  // Add resolved zone ids onto a shallow copy so buildZoneDefinitions can see them.
  const jobRowsForZones = pendingJobs.map((job) => ({ __zoneId: job.pickupZoneId }));
  const zoneDefs = buildZoneDefinitions(input.zones ?? [], jobRowsForZones, mapped);
  const zoneHeatmap = zoneDefs
    .map((definition) => {
      const zoneId = String(definition.zoneId);
      const zoneRiders = mapped.filter((entry) => entry.zoneIds.includes(zoneId));
      const zoneJobs = pendingJobs.filter((job) => job.pickupZoneId === zoneId);
      const online = zoneRiders.filter((entry) => entry.state === 'online').length;
      const idle = zoneRiders.filter((entry) => entry.state === 'idle').length;
      const busy = zoneRiders.filter((entry) => entry.state === 'busy').length;
      const paused = zoneRiders.filter((entry) => entry.state === 'paused').length;
      const staleRiders = zoneRiders.filter((entry) => entry.stale).length;
      const slaBreachedJobs = zoneJobs.filter((job) => job.slaBreached).length;
      const demandScore =
        round2(zoneJobs.length * 2 + slaBreachedJobs * 3 + Math.max(0, zoneJobs.length - idle));
      const demandLevel: 'low' | 'medium' | 'high' =
        demandScore >= 10 || slaBreachedJobs > 0 ? 'high' : demandScore >= 4 ? 'medium' : 'low';
      const bbox = definition.bbox;
      let center: { lat: number; lng: number } | undefined;
      if (bbox && typeof bbox === 'object') {
        const minLng = finiteNumber(bbox.minLng);
        const maxLng = finiteNumber(bbox.maxLng);
        const minLat = finiteNumber(bbox.minLat);
        const maxLat = finiteNumber(bbox.maxLat);
        if (
          minLng !== undefined &&
          maxLng !== undefined &&
          minLat !== undefined &&
          maxLat !== undefined
        ) {
          center = { lat: round2(((minLat + maxLat) / 2) * 10000) / 10000, lng: round2(((minLng + maxLng) / 2) * 10000) / 10000 };
        }
      }
      if (!center) {
        const jobPoints = zoneJobs
          .map((job: any) => job.pickupGeo)
          .filter(
            (geo: any) =>
              geo && typeof geo === 'object' && finiteNumber(geo.lat) !== undefined && finiteNumber(geo.lng) !== undefined,
          );
        if (jobPoints.length) {
          center = {
            lat: Number(
              (
                jobPoints.reduce((sum: number, geo: any) => sum + Number(geo.lat), 0) / jobPoints.length
              ).toFixed(5),
            ),
            lng: Number(
              (
                jobPoints.reduce((sum: number, geo: any) => sum + Number(geo.lng), 0) / jobPoints.length
              ).toFixed(5),
            ),
          };
        }
      }
      return {
        zoneId,
        ...(definition.name ? { name: String(definition.name) } : {}),
        ...(definition.city ? { city: String(definition.city) } : {}),
        active: definition.active !== false,
        onlineRiders: online,
        idleRiders: idle,
        busyRiders: busy,
        pausedRiders: paused,
        staleRiders,
        pendingJobs: zoneJobs.length,
        slaBreachedJobs,
        demandScore,
        demandLevel,
        ...(center ? { center } : {}),
        ...(definition.pincodeCount !== undefined
          ? { pincodeCount: Number(definition.pincodeCount) }
          : {}),
      };
    })
    .sort((a, b) => b.demandScore - a.demandScore || a.zoneId.localeCompare(b.zoneId));

  const summary = {
    totalActiveRiders: onlineRiders.length,
    online: onlineRiders.filter((r) => r.state === 'online').length,
    idle: onlineRiders.filter((r) => r.state === 'idle').length,
    busy: onlineRiders.filter((r) => r.state === 'busy').length,
    paused: onlineRiders.filter((r) => r.state === 'paused').length,
    staleGpsAlerts: staleGpsAlerts.length,
    pendingJobs: pendingJobs.length,
    slaBreachedJobs: pendingJobs.filter((j) => j.slaBreached).length,
    zones: zoneHeatmap.length,
    highDemandZones: zoneHeatmap.filter((zone) => zone.demandLevel === 'high').length,
    demandScoreTotal: round2(zoneHeatmap.reduce((sum, zone) => sum + zone.demandScore, 0)),
  };

  return {
    onlineRiders,
    pendingJobs,
    staleGpsAlerts,
    zoneHeatmap,
    summary,
    thresholds: {
      staleAfterSec: policy.staleAfterSec,
      maxLocationAccuracyM: policy.maxLocationAccuracyM,
      dispatchSlaMinutes: policy.dispatchSlaMinutes,
      pickupSlaMinutes: policy.pickupSlaMinutes,
      deliverySlaMinutes: policy.deliverySlaMinutes,
    },
    generatedAt: now.getTime(),
  };
}
