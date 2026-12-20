import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';

export const COMMERCIAL_EQUIPMENT_CLASSES = ['jcb', 'crane', 'equipment'] as const;
export const EQUIPMENT_SHIFT_STATUSES = ['open', 'completed', 'cancelled'] as const;
export const EQUIPMENT_LOG_TYPES = [
  'work',
  'idle',
  'waiting',
  'break',
  'breakdown',
  'maintenance',
  'note',
  'operator_check',
  'attachment_check',
] as const;

export const EQUIPMENT_IDLE_THRESHOLD_DEFAULT_MIN = 5;
export const EQUIPMENT_IDLE_THRESHOLD_MIN_MIN = 1;
export const EQUIPMENT_IDLE_THRESHOLD_MAX_MIN = 120;
export const EQUIPMENT_HOUR_MISMATCH_TOLERANCE_DEFAULT_H = 0.25;
export const EQUIPMENT_HOUR_MISMATCH_TOLERANCE_MIN_H = 0;
export const EQUIPMENT_HOUR_MISMATCH_TOLERANCE_MAX_H = 2;
export const EQUIPMENT_SHIFT_MAX_PINGS = 2000;
export const EQUIPMENT_PING_MOVING_SPEED_KPH = 2;

function fail(code: string, message: string, extra: Record<string, any> = {}): never {
  throw new BadRequestException({ code, message, ...extra });
}

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

export function canonicalJson(value: any): string {
  if (value === null || value === undefined) return 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function envNumber(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(String(raw).trim());
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveEquipmentIdleThresholdMinutes(env: NodeJS.ProcessEnv = process.env): number {
  return clampNumber(
    envNumber(env, 'EQUIPMENT_IDLE_THRESHOLD_MIN', EQUIPMENT_IDLE_THRESHOLD_DEFAULT_MIN),
    EQUIPMENT_IDLE_THRESHOLD_MIN_MIN,
    EQUIPMENT_IDLE_THRESHOLD_MAX_MIN,
  );
}

export function resolveEquipmentHourMismatchToleranceHours(
  env: NodeJS.ProcessEnv = process.env,
): number {
  return clampNumber(
    envNumber(
      env,
      'EQUIPMENT_HOUR_MISMATCH_TOLERANCE_H',
      EQUIPMENT_HOUR_MISMATCH_TOLERANCE_DEFAULT_H,
    ),
    EQUIPMENT_HOUR_MISMATCH_TOLERANCE_MIN_H,
    EQUIPMENT_HOUR_MISMATCH_TOLERANCE_MAX_H,
  );
}

export function isCommercialEquipmentClass(assetClass: unknown): boolean {
  return (COMMERCIAL_EQUIPMENT_CLASSES as readonly string[]).includes(
    String(assetClass || '').trim().toLowerCase(),
  );
}

export function normalizeOperatorCheck(raw: any) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(
      'EQUIPMENT_OPERATOR_CHECK_FAILED',
      'Operator verification is required (name and verified=true)',
    );
  }
  const name = String(raw.name ?? '').trim();
  if (name.length < 2 || name.length > 120) {
    fail('EQUIPMENT_OPERATOR_CHECK_FAILED', 'Operator name is required (2-120 chars)');
  }
  if (raw.verified !== true) {
    fail('EQUIPMENT_OPERATOR_CHECK_FAILED', 'Operator licence/identity check must be verified');
  }
  const optional = (value: any, max: number) => {
    const clean = String(value ?? '').trim();
    return clean ? clean.slice(0, max) : undefined;
  };
  const id = optional(raw.id, 120);
  const phone = optional(raw.phone, 30);
  const licenceNumber = optional(raw.licenceNumber, 120);
  return {
    name,
    ...(id ? { id } : {}),
    ...(phone ? { phone } : {}),
    ...(licenceNumber ? { licenceNumber } : {}),
    verified: true,
  };
}

export function normalizeAttachmentCheck(raw: any) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(
      'EQUIPMENT_ATTACHMENT_CHECK_FAILED',
      'Attachment verification is required (name and verified=true)',
    );
  }
  const name = String(raw.name ?? '').trim();
  if (name.length < 2 || name.length > 160) {
    fail('EQUIPMENT_ATTACHMENT_CHECK_FAILED', 'Attachment name is required (2-160 chars)');
  }
  if (raw.verified !== true) {
    fail('EQUIPMENT_ATTACHMENT_CHECK_FAILED', 'Attachment check must be verified');
  }
  const idRaw = String(raw.id ?? '').trim();
  return {
    name,
    ...(idRaw ? { id: idRaw.slice(0, 120) } : {}),
    verified: true,
  };
}

export function normalizeHourMeterPhoto(raw: any, label: 'start' | 'end') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(
      'EQUIPMENT_HOUR_METER_PHOTO_REQUIRED',
      `${label === 'start' ? 'Start' : 'End'} hour-meter photo proof is required`,
    );
  }
  const fileRef = String(raw.fileRef ?? '').trim();
  if (
    fileRef.length < 3 ||
    fileRef.length > 500 ||
    /\s/.test(fileRef) ||
    hasControlChar(fileRef)
  ) {
    fail(
      'EQUIPMENT_HOUR_METER_PHOTO_INVALID',
      `${label === 'start' ? 'Start' : 'End'} hour-meter photo fileRef is invalid`,
    );
  }
  let imageHash: string | undefined;
  if (raw.imageHash !== undefined && raw.imageHash !== null && String(raw.imageHash).trim() !== '') {
    imageHash = String(raw.imageHash).trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(imageHash)) {
      fail(
        'EQUIPMENT_HOUR_METER_PHOTO_INVALID',
        `${label === 'start' ? 'Start' : 'End'} hour-meter photo imageHash must be 64-char SHA-256 hex`,
      );
    }
  }
  let capturedAt: string | undefined;
  if (raw.capturedAt !== undefined && raw.capturedAt !== null && String(raw.capturedAt).trim() !== '') {
    const parsed = new Date(String(raw.capturedAt));
    if (!Number.isFinite(parsed.getTime())) {
      fail(
        'EQUIPMENT_HOUR_METER_PHOTO_INVALID',
        `${label === 'start' ? 'Start' : 'End'} hour-meter photo capturedAt is invalid`,
      );
    }
    capturedAt = parsed.toISOString();
  }
  return {
    fileRef,
    ...(imageHash ? { imageHash } : {}),
    ...(capturedAt ? { capturedAt } : {}),
  };
}

export function parseHourMeterReading(raw: any, label: 'start' | 'end'): number {
  const n = Number(raw);
  if (raw === undefined || raw === null || String(raw).trim() === '' || !Number.isFinite(n) || n < 0 || n > 9_999_999) {
    fail(
      'EQUIPMENT_HOUR_METER_READING_INVALID',
      `${label === 'start' ? 'Start' : 'End'} hour-meter reading must be a non-negative number`,
    );
  }
  return round3(n);
}

export function normalizeCoordinates(raw: any): { lat: number; lng: number } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('EQUIPMENT_PING_INVALID', 'Location must contain lat and lng');
  }
  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    fail('EQUIPMENT_PING_INVALID', 'Location lat/lng are invalid');
  }
  return { lat, lng };
}

export interface NormalizedShiftPing {
  at: Date;
  lat: number;
  lng: number;
  moving: boolean;
  engineOn: boolean;
  speedKph?: number;
  source?: string;
}

export function normalizeShiftPing(
  raw: any,
  options: { defaultAt?: Date; source?: string } = {},
): NormalizedShiftPing {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('EQUIPMENT_PING_INVALID', 'Ping payload must be an object with lat/lng');
  }
  const coords = normalizeCoordinates(raw);
  let at: Date;
  if (raw.at !== undefined && raw.at !== null && String(raw.at).trim() !== '') {
    at = new Date(String(raw.at));
  } else {
    at = options.defaultAt instanceof Date ? new Date(options.defaultAt.getTime()) : new Date();
  }
  if (!Number.isFinite(at.getTime())) {
    fail('EQUIPMENT_PING_INVALID', 'Ping at must be a valid ISO date');
  }
  let speedKph: number | undefined;
  if (raw.speedKph !== undefined && raw.speedKph !== null && String(raw.speedKph).trim() !== '') {
    const speed = Number(raw.speedKph);
    if (!Number.isFinite(speed) || speed < 0 || speed > 400) {
      fail('EQUIPMENT_PING_INVALID', 'Ping speedKph must be between 0 and 400');
    }
    speedKph = round3(speed);
  }
  const moving =
    raw.moving !== undefined ? Boolean(raw.moving) : speedKph !== undefined ? speedKph > EQUIPMENT_PING_MOVING_SPEED_KPH : false;
  const engineOn = raw.engineOn !== undefined ? Boolean(raw.engineOn) : true;
  const sourceRaw = raw.source ?? options.source;
  const source = sourceRaw ? String(sourceRaw).trim().slice(0, 20) || undefined : undefined;
  return {
    at,
    lat: coords.lat,
    lng: coords.lng,
    moving,
    engineOn,
    ...(speedKph !== undefined ? { speedKph } : {}),
    ...(source ? { source } : {}),
  };
}

export function normalizeGeofenceSnapshot(fence: any) {
  if (!fence || typeof fence !== 'object') {
    fail('EQUIPMENT_GEOFENCE_INVALID', 'Geofence snapshot is required');
  }
  const type = fence.type === 'polygon' ? 'polygon' : 'circle';
  const geofenceId = String(fence.geofenceId ?? fence._id ?? '').trim();
  const name = String(fence.name ?? 'Geofence').trim().slice(0, 160);
  if (type === 'circle') {
    const centerLat = Number(fence.centerLat);
    const centerLng = Number(fence.centerLng);
    const radiusM = Number(fence.radiusM);
    if (
      !Number.isFinite(centerLat) ||
      centerLat < -90 ||
      centerLat > 90 ||
      !Number.isFinite(centerLng) ||
      centerLng < -180 ||
      centerLng > 180 ||
      !Number.isFinite(radiusM) ||
      radiusM <= 0 ||
      radiusM > 100_000
    ) {
      fail('EQUIPMENT_GEOFENCE_INVALID', 'Circle geofence requires valid centerLat, centerLng and radiusM (1-100000)');
    }
    return {
      geofenceId,
      name,
      type,
      centerLat,
      centerLng,
      radiusM: round3(radiusM),
    };
  }
  const points = Array.isArray(fence.points)
    ? fence.points.map((point: any) => normalizeCoordinates(point))
    : [];
  if (points.length < 3) {
    fail('EQUIPMENT_GEOFENCE_INVALID', 'Polygon geofence requires at least 3 points');
  }
  return { geofenceId, name, type, points };
}

export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusM = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadiusM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function pointInPolygon(
  lat: number,
  lng: number,
  points: Array<{ lat: number; lng: number }>,
): boolean {
  if (!Array.isArray(points) || points.length < 3) return false;
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const xi = Number(points[i].lng);
    const yi = Number(points[i].lat);
    const xj = Number(points[j].lng);
    const yj = Number(points[j].lat);
    if (![xi, yi, xj, yj].every(Number.isFinite)) return false;
    const intersects =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function pointInGeofence(
  geofence: any,
  point: { lat: number; lng: number },
): boolean | null {
  if (!geofence || typeof geofence !== 'object') return null;
  const lat = Number(point?.lat);
  const lng = Number(point?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (geofence.type === 'polygon') {
    return pointInPolygon(lat, lng, geofence.points || []);
  }
  const centerLat = Number(geofence.centerLat);
  const centerLng = Number(geofence.centerLng);
  const radiusM = Number(geofence.radiusM);
  if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng) || !Number.isFinite(radiusM) || radiusM <= 0) {
    return false;
  }
  return distanceMeters(lat, lng, centerLat, centerLng) <= radiusM;
}

export interface ShiftPingLike {
  at: Date | string;
  lat: number;
  lng: number;
  moving?: boolean;
  engineOn?: boolean;
  speedKph?: number;
  source?: string;
}

export interface ShiftActivitySummary {
  computedAt: string;
  geofenceConfigured: boolean;
  geofenceId: string | null;
  pingsCount: number;
  firstPingAt: string | null;
  lastPingAt: string | null;
  idleThresholdMinutes: number;
  idleSeconds: number;
  waitingSeconds: number;
  movingSeconds: number;
  outsideGeofenceSeconds: number;
  idleEpisodes: Array<{
    startedAt: string;
    endedAt: string;
    durationSec: number;
    thresholdExceeded: boolean;
    geofenceId: string | null;
  }>;
  waitingEpisodes: Array<{
    startedAt: string;
    endedAt: string;
    durationSec: number;
    thresholdExceeded: boolean;
    geofenceId: string | null;
  }>;
  idleThresholdExceeded: boolean;
  waitingThresholdExceeded: boolean;
  idleTimerExceeded: boolean;
  lastActivity: 'moving' | 'idle' | 'waiting' | 'engine_off' | 'unknown';
  lastInsideGeofence: boolean | null;
  idleTimerStartedAt: string | null;
  waitingTimerStartedAt: string | null;
}

export function computeShiftActivity(input: {
  pings: ShiftPingLike[];
  geofence?: any;
  startedAt: Date | string;
  endedAt?: Date | string;
  idleThresholdMinutes: number;
  now?: Date;
}): ShiftActivitySummary {
  const geofence = input.geofence || null;
  const geofenceConfigured = Boolean(geofence);
  const geofenceId = geofence?.geofenceId ? String(geofence.geofenceId) : null;
  const thresholdMinutes = Math.max(0, Number(input.idleThresholdMinutes) || 0);
  const thresholdSec = thresholdMinutes * 60;
  const ordered = (Array.isArray(input.pings) ? input.pings : [])
    .map((ping) => ({
      ...ping,
      at: ping.at instanceof Date ? new Date(ping.at.getTime()) : new Date(ping.at),
    }))
    .filter((ping) => Number.isFinite(ping.at.getTime()))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const now = input.now instanceof Date ? input.now : new Date();

  let idleSeconds = 0;
  let waitingSeconds = 0;
  let movingSeconds = 0;
  let outsideGeofenceSeconds = 0;
  const idleEpisodes: ShiftActivitySummary['idleEpisodes'] = [];
  const waitingEpisodes: ShiftActivitySummary['waitingEpisodes'] = [];
  let activeKind: 'idle' | 'waiting' | null = null;
  let activeStart: Date | null = null;
  let activeEnd: Date | null = null;
  let activeDurationSec = 0;

  const closeEpisode = () => {
    if (activeKind && activeStart && activeEnd && activeDurationSec > 0) {
      const episode = {
        startedAt: activeStart.toISOString(),
        endedAt: activeEnd.toISOString(),
        durationSec: round3(activeDurationSec),
        thresholdExceeded: activeDurationSec + 1e-9 >= thresholdSec,
        geofenceId,
      };
      if (activeKind === 'idle') idleEpisodes.push(episode);
      else waitingEpisodes.push(episode);
    }
    activeKind = null;
    activeStart = null;
    activeEnd = null;
    activeDurationSec = 0;
  };

  for (let i = 0; i < ordered.length - 1; i += 1) {
    const prev = ordered[i];
    const curr = ordered[i + 1];
    const dtSec = (curr.at.getTime() - prev.at.getTime()) / 1000;
    if (!(dtSec > 0)) continue;
    const inside = geofenceConfigured ? pointInGeofence(geofence, prev) : null;
    if (geofenceConfigured && inside === false) outsideGeofenceSeconds += dtSec;
    let kind: 'idle' | 'waiting' | null = null;
    if (prev.moving === true) {
      movingSeconds += dtSec;
    } else if (geofenceConfigured && inside === false) {
      waitingSeconds += dtSec;
      kind = 'waiting';
    } else if (prev.engineOn !== false) {
      idleSeconds += dtSec;
      kind = 'idle';
    }
    if (kind !== activeKind) {
      closeEpisode();
      if (kind) {
        activeKind = kind;
        activeStart = prev.at;
        activeEnd = curr.at;
        activeDurationSec = dtSec;
      }
    } else if (kind && activeStart && activeEnd) {
      activeEnd = curr.at;
      activeDurationSec += dtSec;
    }
  }
  closeEpisode();

  const last = ordered.length ? ordered[ordered.length - 1] : null;
  let lastActivity: ShiftActivitySummary['lastActivity'] = 'unknown';
  let lastInsideGeofence: boolean | null = null;
  let idleTimerStartedAt: string | null = null;
  let waitingTimerStartedAt: string | null = null;
  if (last) {
    lastInsideGeofence = geofenceConfigured ? pointInGeofence(geofence, last) : null;
    if (last.moving === true) lastActivity = 'moving';
    else if (geofenceConfigured && lastInsideGeofence === false) lastActivity = 'waiting';
    else if (last.engineOn !== false) lastActivity = 'idle';
    else lastActivity = 'engine_off';
    if (lastActivity === 'idle') {
      const openIdle = [...idleEpisodes].reverse().find((episode) => episode.endedAt === last.at.toISOString());
      idleTimerStartedAt = openIdle?.startedAt ?? (idleSeconds > 0 ? last.at.toISOString() : last.at.toISOString());
    } else if (lastActivity === 'waiting') {
      const openWaiting = [...waitingEpisodes].reverse().find((episode) => episode.endedAt === last.at.toISOString());
      waitingTimerStartedAt = openWaiting?.startedAt ?? last.at.toISOString();
    }
  }

  return {
    computedAt: now.toISOString(),
    geofenceConfigured,
    geofenceId,
    pingsCount: ordered.length,
    firstPingAt: ordered.length ? ordered[0].at.toISOString() : null,
    lastPingAt: last ? last.at.toISOString() : null,
    idleThresholdMinutes: thresholdMinutes,
    idleSeconds: round3(idleSeconds),
    waitingSeconds: round3(waitingSeconds),
    movingSeconds: round3(movingSeconds),
    outsideGeofenceSeconds: round3(outsideGeofenceSeconds),
    idleEpisodes,
    waitingEpisodes,
    idleThresholdExceeded: idleEpisodes.some((episode) => episode.thresholdExceeded),
    waitingThresholdExceeded: waitingEpisodes.some((episode) => episode.thresholdExceeded),
    idleTimerExceeded: idleEpisodes.some((episode) => episode.thresholdExceeded),
    lastActivity,
    lastInsideGeofence,
    idleTimerStartedAt,
    waitingTimerStartedAt,
  };
}

export function computeHourMeterSummary(input: {
  startReading: number;
  endReading: number;
  startedAt: Date | string;
  endedAt: Date | string;
  startPhoto: any;
  endPhoto: any;
  toleranceHours: number;
}) {
  const startReading = parseHourMeterReading(input.startReading, 'start');
  const endReading = parseHourMeterReading(input.endReading, 'end');
  if (endReading < startReading) {
    fail(
      'EQUIPMENT_HOUR_METER_ROLLBACK',
      `End hour-meter reading (${endReading}) cannot be lower than start reading (${startReading})`,
      { startReading, endReading },
    );
  }
  const startedAt = input.startedAt instanceof Date ? input.startedAt : new Date(input.startedAt);
  const endedAt = input.endedAt instanceof Date ? input.endedAt : new Date(input.endedAt);
  if (!Number.isFinite(startedAt.getTime()) || !Number.isFinite(endedAt.getTime()) || endedAt.getTime() < startedAt.getTime()) {
    fail('EQUIPMENT_SHIFT_TIME_INVALID', 'Shift end time cannot be before start time');
  }
  const hoursUsed = round3(endReading - startReading);
  const elapsedHours = round3((endedAt.getTime() - startedAt.getTime()) / 3_600_000);
  const toleranceHours = Math.max(0, Number(input.toleranceHours) || 0);
  if (hoursUsed > elapsedHours + toleranceHours + 1e-9) {
    fail(
      'EQUIPMENT_HOUR_MISMATCH',
      `Hour-meter delta (${hoursUsed}h) exceeds shift elapsed time (${elapsedHours}h) beyond tolerance (${toleranceHours}h)`,
      {
        startReading,
        endReading,
        hoursUsed,
        elapsedHours,
        toleranceHours,
        mismatchHours: round3(hoursUsed - elapsedHours),
      },
    );
  }
  return {
    startReading,
    endReading,
    hoursUsed,
    elapsedHours,
    toleranceHours,
    mismatch: false,
    startedAt: startedAt.toISOString(),
    endedAt: endedAt.toISOString(),
    startPhoto: input.startPhoto,
    endPhoto: input.endPhoto,
  };
}

export function normalizeShiftLogEntry(
  raw: any,
  options: {
    defaultAt?: Date;
    startedAt: Date | string;
    endedAt?: Date | string;
    recordedBy?: string;
  },
) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('EQUIPMENT_SHIFT_LOG_INVALID', 'Shift log entry must be an object');
  }
  const startedAt = options.startedAt instanceof Date ? options.startedAt : new Date(options.startedAt);
  let at: Date;
  if (raw.at !== undefined && raw.at !== null && String(raw.at).trim() !== '') {
    at = new Date(String(raw.at));
  } else {
    at = options.defaultAt instanceof Date ? new Date(options.defaultAt.getTime()) : new Date();
  }
  if (!Number.isFinite(at.getTime())) {
    fail('EQUIPMENT_SHIFT_LOG_INVALID', 'Shift log entry at must be a valid ISO date');
  }
  if (Number.isFinite(startedAt.getTime()) && at.getTime() < startedAt.getTime()) {
    fail('EQUIPMENT_SHIFT_LOG_INVALID', 'Shift log entry cannot be before the shift started');
  }
  if (options.endedAt) {
    const endedAt = options.endedAt instanceof Date ? options.endedAt : new Date(options.endedAt);
    if (Number.isFinite(endedAt.getTime()) && at.getTime() > endedAt.getTime()) {
      fail('EQUIPMENT_SHIFT_LOG_INVALID', 'Shift log entry cannot be after the shift ended');
    }
  }
  const type = String(raw.type ?? 'note').trim().toLowerCase();
  if (!(EQUIPMENT_LOG_TYPES as readonly string[]).includes(type)) {
    fail(
      'EQUIPMENT_SHIFT_LOG_INVALID',
      `Shift log type must be one of: ${EQUIPMENT_LOG_TYPES.join(', ')}`,
    );
  }
  const noteRaw = raw.note !== undefined && raw.note !== null ? String(raw.note).trim() : '';
  if (noteRaw.length > 1000) {
    fail('EQUIPMENT_SHIFT_LOG_INVALID', 'Shift log note must be 1000 chars or fewer');
  }
  let hours: number | undefined;
  if (raw.hours !== undefined && raw.hours !== null && String(raw.hours).trim() !== '') {
    const parsed = Number(raw.hours);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 24) {
      fail('EQUIPMENT_SHIFT_LOG_INVALID', 'Shift log hours must be between 0 and 24');
    }
    hours = round3(parsed);
  }
  return {
    at,
    type,
    ...(noteRaw ? { note: noteRaw } : {}),
    ...(hours !== undefined ? { hours } : {}),
    source: 'operator' as const,
    ...(options.recordedBy ? { recordedBy: options.recordedBy } : {}),
  };
}

function isoOrNull(value: any): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function normalizePingForBundle(ping: any) {
  return {
    at: isoOrNull(ping?.at),
    lat: Number(ping?.lat),
    lng: Number(ping?.lng),
    moving: Boolean(ping?.moving),
    engineOn: ping?.engineOn !== false,
    ...(ping?.speedKph !== undefined && ping?.speedKph !== null ? { speedKph: Number(ping.speedKph) } : {}),
    ...(ping?.source ? { source: String(ping.source) } : {}),
  };
}

function normalizeLogForBundle(entry: any) {
  return {
    at: isoOrNull(entry?.at),
    type: String(entry?.type || 'note'),
    source: entry?.source === 'system' ? 'system' : 'operator',
    ...(entry?.note ? { note: String(entry.note) } : {}),
    ...(entry?.hours !== undefined && entry?.hours !== null ? { hours: Number(entry.hours) } : {}),
    ...(entry?.hourMeterReading !== undefined && entry?.hourMeterReading !== null
      ? { hourMeterReading: Number(entry.hourMeterReading) }
      : {}),
    ...(entry?.recordedBy ? { recordedBy: String(entry.recordedBy) } : {}),
  };
}

export function buildEquipmentShiftEvidenceBundle(
  shift: any,
  options: { generatedAt?: Date; env?: NodeJS.ProcessEnv } = {},
) {
  const generatedAt =
    options.generatedAt instanceof Date && Number.isFinite(options.generatedAt.getTime())
      ? options.generatedAt
      : shift?.bundleGeneratedAt
        ? new Date(shift.bundleGeneratedAt)
        : new Date();
  const hm = shift?.hourMeter || {};
  const content = {
    version: 1,
    kind: 'equipment_shift_evidence_bundle',
    shiftId: String(shift?.shiftId || ''),
    companyId: String(shift?.companyId || ''),
    branchId: shift?.branchId ? String(shift.branchId) : null,
    bookingId: String(shift?.bookingId || ''),
    bookingNumber: shift?.bookingNumber ? String(shift.bookingNumber) : null,
    vehicleId: shift?.vehicleId ? String(shift.vehicleId) : null,
    assetClass: shift?.assetClass ? String(shift.assetClass) : null,
    projectSiteId: shift?.projectSiteId ? String(shift.projectSiteId) : null,
    status: String(shift?.status || ''),
    startedAt: isoOrNull(shift?.startedAt),
    endedAt: isoOrNull(shift?.endedAt),
    startedBy: shift?.startedBy ? String(shift.startedBy) : null,
    endedBy: shift?.endedBy ? String(shift.endedBy) : null,
    operator: shift?.operator
      ? {
          name: String(shift.operator.name || ''),
          ...(shift.operator.id ? { id: String(shift.operator.id) } : {}),
          ...(shift.operator.phone ? { phone: String(shift.operator.phone) } : {}),
          ...(shift.operator.licenceNumber ? { licenceNumber: String(shift.operator.licenceNumber) } : {}),
          verified: shift.operator.verified === true,
        }
      : null,
    attachment: shift?.attachment
      ? {
          name: String(shift.attachment.name || ''),
          ...(shift.attachment.id ? { id: String(shift.attachment.id) } : {}),
          verified: shift.attachment.verified === true,
        }
      : null,
    geofence: shift?.geofence || null,
    hourMeter: {
      startReading: hm.startReading ?? null,
      endReading: hm.endReading ?? null,
      hoursUsed: hm.hoursUsed ?? null,
      elapsedHours: hm.elapsedHours ?? null,
      toleranceHours: hm.toleranceHours ?? null,
      mismatch: hm.mismatch === true,
      startedAt: isoOrNull(hm.startedAt ?? shift?.startedAt),
      endedAt: isoOrNull(hm.endedAt ?? shift?.endedAt),
      startPhoto: hm.startPhoto || null,
      endPhoto: hm.endPhoto || null,
    },
    activity: shift?.activity || {},
    shiftLog: (Array.isArray(shift?.shiftLog) ? shift.shiftLog : []).map(normalizeLogForBundle),
    pings: (Array.isArray(shift?.pings) ? shift.pings : []).map(normalizePingForBundle),
    notes: shift?.notes ? String(shift.notes) : null,
    startNotes: shift?.startNotes ? String(shift.startNotes) : null,
    endNotes: shift?.endNotes ? String(shift.endNotes) : null,
    startLocation: shift?.startLocation || null,
    endLocation: shift?.endLocation || null,
  };
  const contentHash = sha256Hex(canonicalJson(content));
  const storedHash = shift?.evidenceBundleHash ? String(shift.evidenceBundleHash) : null;
  const bundleId =
    shift?.evidenceBundleId ? String(shift.evidenceBundleId) : `eshb_${String(shift?.shiftId || 'unknown')}_${contentHash.slice(0, 12)}`;
  return {
    bundleId,
    generatedAt: generatedAt.toISOString(),
    ...content,
    integrity: {
      algorithm: 'sha256',
      canonical: 'sorted-json',
      contentHash,
      storedHash,
      matchesStored: storedHash === null ? null : storedHash === contentHash,
    },
  };
}
