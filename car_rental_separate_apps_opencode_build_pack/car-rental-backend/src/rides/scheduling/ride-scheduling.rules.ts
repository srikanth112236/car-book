/**
 * Pure Phase 6 rules for scheduled rides, multi-stop ordering,
 * T-30 min captain reminder / re-dispatch, and coarse demand heatmap buckets.
 *
 * Privacy rule: heatmap outputs NEVER include raw customer GPS coordinates.
 */

export const MAX_INTERMEDIATE_STOPS = 3;
export const MIN_SCHEDULE_LEAD_MINUTES = 15;
export const MAX_SCHEDULE_LEAD_DAYS = 7;
export const HEATMAP_CACHE_TTL_SEC = 60;
export const RIDE_SCHEDULED_CANCELLATION_DISCLOSURE =
  'Free cancellation up to 15 minutes before scheduled pickup. Standard fee applies thereafter.';

export interface ScheduledStopInput {
  lat: number;
  lng: number;
  label?: string;
}

export interface OrderedStop extends ScheduledStopInput {
  sequence: number;
}

export interface HeatmapCell {
  cellId: string;
  centerLat: number;
  centerLng: number;
  demandCount: number;
  demandLevel: 'low' | 'medium' | 'high';
  polygon: Array<{ latitude: number; longitude: number }>;
}

export function validateScheduledAt(
  scheduledAtIso: string,
  nowMs: number = Date.now(),
): { ok: boolean; reason?: string; cancellationDisclosure: string } {
  const cancellationDisclosure = RIDE_SCHEDULED_CANCELLATION_DISCLOSURE;
  const target = new Date(scheduledAtIso).getTime();
  if (!Number.isFinite(target)) {
    return { ok: false, reason: 'INVALID_SCHEDULE_TIME', cancellationDisclosure };
  }
  const minMs = nowMs + MIN_SCHEDULE_LEAD_MINUTES * 60_000;
  const maxMs = nowMs + MAX_SCHEDULE_LEAD_DAYS * 86_400_000;
  if (target < minMs) {
    return { ok: false, reason: 'SCHEDULE_TOO_SOON', cancellationDisclosure };
  }
  if (target > maxMs) {
    return { ok: false, reason: 'SCHEDULE_TOO_FAR', cancellationDisclosure };
  }
  return { ok: true, cancellationDisclosure };
}

export function normalizeIntermediateStops(stops: ScheduledStopInput[] = []): OrderedStop[] {
  if (stops.length > MAX_INTERMEDIATE_STOPS) {
    throw new Error(`Maximum ${MAX_INTERMEDIATE_STOPS} intermediate stops allowed.`);
  }
  return stops.map((s, idx) => ({
    sequence: idx + 1,
    lat: Number(s.lat),
    lng: Number(s.lng),
    ...(s.label ? { label: String(s.label).trim().slice(0, 120) } : {}),
  }));
}

/**
 * Triggers T-30 min captain reminder when scheduled pickup is 0..30 minutes away.
 */
export function shouldSendT30Reminder(
  scheduledAtIso: string,
  nowMs: number = Date.now(),
  alreadySent: boolean = false,
): boolean {
  if (alreadySent) return false;
  const target = new Date(scheduledAtIso).getTime();
  if (!Number.isFinite(target)) return false;
  const deltaMin = (target - nowMs) / 60_000;
  return deltaMin <= 30 && deltaMin > 0;
}

/**
 * Triggers re-dispatch if unassigned within 15 minutes of pickup.
 */
export function shouldRedispatchScheduledRide(
  scheduledAtIso: string,
  assignedCaptain: boolean,
  nowMs: number = Date.now(),
): boolean {
  if (assignedCaptain) return false;
  const target = new Date(scheduledAtIso).getTime();
  if (!Number.isFinite(target)) return false;
  const deltaMin = (target - nowMs) / 60_000;
  return deltaMin <= 15 && deltaMin > -5;
}

/**
 * Aggregates raw demand points into coarse ~1.1km hexagonal/grid cells.
 * Never exposes individual raw coordinates.
 */
export function aggregateCoarseHeatmap(
  rawPoints: Array<{ lat: number; lng: number }>,
  cellSizeDeg: number = 0.01,
): { ttlSec: number; cells: HeatmapCell[] } {
  const buckets = new Map<string, { latIdx: number; lngIdx: number; count: number }>();
  for (const pt of rawPoints) {
    if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue;
    const latIdx = Math.floor(pt.lat / cellSizeDeg);
    const lngIdx = Math.floor(pt.lng / cellSizeDeg);
    const key = `${latIdx}:${lngIdx}`;
    const existing = buckets.get(key);
    if (existing) existing.count += 1;
    else buckets.set(key, { latIdx, lngIdx, count: 1 });
  }

  const cells: HeatmapCell[] = [];
  for (const [key, b] of buckets.entries()) {
    const centerLat = Number(((b.latIdx + 0.5) * cellSizeDeg).toFixed(4));
    const centerLng = Number(((b.lngIdx + 0.5) * cellSizeDeg).toFixed(4));
    const r = cellSizeDeg * 0.48;
    const demandLevel: HeatmapCell['demandLevel'] =
      b.count >= 8 ? 'high' : b.count >= 3 ? 'medium' : 'low';
    cells.push({
      cellId: `wh_cell_${key}`,
      centerLat,
      centerLng,
      demandCount: b.count,
      demandLevel,
      polygon: [
        { latitude: centerLat + r, longitude: centerLng },
        { latitude: centerLat + r * 0.5, longitude: centerLng + r * 0.86 },
        { latitude: centerLat - r * 0.5, longitude: centerLng + r * 0.86 },
        { latitude: centerLat - r, longitude: centerLng },
        { latitude: centerLat - r * 0.5, longitude: centerLng - r * 0.86 },
        { latitude: centerLat + r * 0.5, longitude: centerLng - r * 0.86 },
      ],
    });
  }
  return { ttlSec: HEATMAP_CACHE_TTL_SEC, cells };
}

// ---------------------------------------------------------------------------
// P1.3 scheduling config, T-10 reminder, shift suggestions
// ---------------------------------------------------------------------------

export const RIDE_SCHEDULING_ENV = {
  promoteLeadMinutes: 'RIDE_SCHEDULED_PROMOTE_LEAD_MINUTES',
  tickIntervalMs: 'RIDE_SCHEDULING_TICK_INTERVAL_MS',
  heatmapCacheTtlSeconds: 'RIDE_HEATMAP_CACHE_TTL_SECONDS',
  heatmapMinCellCount: 'RIDE_HEATMAP_MIN_CELL_COUNT',
} as const;

export const RIDE_SCHEDULING_DEFAULTS = {
  promoteLeadMinutes: 30,
  tickIntervalMs: 30_000,
  heatmapCacheTtlSeconds: 180,
  heatmapMinCellCount: 5,
} as const;

export interface RideSchedulingConfig {
  promoteLeadMinutes: number;
  tickIntervalMs: number;
  heatmapCacheTtlSeconds: number;
  heatmapMinCellCount: number;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function envInt(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  bounds: { min: number; max: number },
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return clampInt(parsed, bounds.min, bounds.max);
}

export function resolveRideSchedulingConfig(
  env: NodeJS.ProcessEnv = process.env,
): RideSchedulingConfig {
  return {
    promoteLeadMinutes: envInt(
      env,
      RIDE_SCHEDULING_ENV.promoteLeadMinutes,
      RIDE_SCHEDULING_DEFAULTS.promoteLeadMinutes,
      { min: 5, max: 120 },
    ),
    tickIntervalMs: envInt(
      env,
      RIDE_SCHEDULING_ENV.tickIntervalMs,
      RIDE_SCHEDULING_DEFAULTS.tickIntervalMs,
      { min: 10_000, max: 300_000 },
    ),
    heatmapCacheTtlSeconds: envInt(
      env,
      RIDE_SCHEDULING_ENV.heatmapCacheTtlSeconds,
      RIDE_SCHEDULING_DEFAULTS.heatmapCacheTtlSeconds,
      { min: 30, max: 600 },
    ),
    heatmapMinCellCount: envInt(
      env,
      RIDE_SCHEDULING_ENV.heatmapMinCellCount,
      RIDE_SCHEDULING_DEFAULTS.heatmapMinCellCount,
      { min: 1, max: 50 },
    ),
  };
}

/** T-10 minute reminder window (0 < delta <= 10 min), once per ride. */
export function shouldSendT10Reminder(
  scheduledAtIso: string,
  nowMs: number = Date.now(),
  alreadySent: boolean = false,
): boolean {
  if (alreadySent) return false;
  const target = new Date(scheduledAtIso).getTime();
  if (!Number.isFinite(target)) return false;
  const deltaMin = (target - nowMs) / 60_000;
  return deltaMin <= 10 && deltaMin > 0;
}

const IST_OFFSET_MS = 330 * 60_000;

/** IST bucket for a timestamp: dayOfWeek 0=Sunday..6, 3-hour block index 0..7. */
export function istShiftBucket(date: Date): { dayOfWeek: number; hourIst: number; block: number } {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const hourIst = shifted.getUTCHours();
  return { dayOfWeek: shifted.getUTCDay(), hourIst, block: Math.floor(hourIst / 3) };
}

export interface RideShiftSuggestionRow {
  dayOfWeek: number;
  hourIst: number;
  windowLabel: string;
  demandCount: number;
  completedCount: number;
  avgNetEarningsPaise: number;
  expectedEarningsPaise: number;
  score: number;
}

/**
 * Build ranked shift-window suggestions from historical ride demand +
 * completed-ride net earnings (3-hour IST blocks by weekday).
 * `demandRows` = ride createdAt timestamps; `earningRows` = financial
 * completedAt + riderFareNetPaise. Pure/deterministic.
 */
export function buildRideShiftSuggestions(input: {
  demandAts: Array<Date | string>;
  earnings: Array<{ completedAt: Date | string; riderFareNetPaise?: number | null }>;
  limit?: number;
}): RideShiftSuggestionRow[] {
  const buckets = new Map<
    string,
    { dayOfWeek: number; block: number; demand: number; completed: number; netSum: number }
  >();
  const keyFor = (date: Date) => {
    const { dayOfWeek, block } = istShiftBucket(date);
    return `${dayOfWeek}:${block}`;
  };
  for (const raw of input.demandAts ?? []) {
    const date = raw instanceof Date ? raw : new Date(String(raw));
    if (!Number.isFinite(date.getTime())) continue;
    const key = keyFor(date);
    const { dayOfWeek, block } = istShiftBucket(date);
    const row = buckets.get(key) ?? { dayOfWeek, block, demand: 0, completed: 0, netSum: 0 };
    row.demand += 1;
    buckets.set(key, row);
  }
  for (const earning of input.earnings ?? []) {
    const date =
      earning.completedAt instanceof Date ? earning.completedAt : new Date(String(earning.completedAt));
    if (!Number.isFinite(date.getTime())) continue;
    const key = keyFor(date);
    const { dayOfWeek, block } = istShiftBucket(date);
    const row = buckets.get(key) ?? { dayOfWeek, block, demand: 0, completed: 0, netSum: 0 };
    row.completed += 1;
    const net = Number(earning.riderFareNetPaise);
    row.netSum += Number.isSafeInteger(net) ? net : 0;
    buckets.set(key, row);
  }
  const rows: RideShiftSuggestionRow[] = [...buckets.values()].map((bucket) => {
    const hourIst = bucket.block * 3;
    const avgNetEarningsPaise =
      bucket.completed > 0 ? Math.round(bucket.netSum / bucket.completed) : 0;
    const expectedEarningsPaise = bucket.demand * avgNetEarningsPaise;
    return {
      dayOfWeek: bucket.dayOfWeek,
      hourIst,
      windowLabel: `${String(hourIst).padStart(2, '0')}:00–${String(hourIst + 3).padStart(2, '0')}:00`,
      demandCount: bucket.demand,
      completedCount: bucket.completed,
      avgNetEarningsPaise,
      expectedEarningsPaise,
      score: expectedEarningsPaise,
    };
  });
  rows.sort((a, b) => b.score - a.score || b.demandCount - a.demandCount);
  const limit = Math.max(1, Math.min(25, Math.trunc(Number(input.limit) || 10)));
  return rows.slice(0, limit);
}
