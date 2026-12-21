import {
  formatRideOpsDuration,
  formatRidePaise,
  type RideLiveRideView,
} from '../api/rides-ops.api';

export { formatRideOpsDuration, formatRidePaise } from '../api/rides-ops.api';

/**
 * Pure Local Rides admin/ops console helpers (Phase 7.3): SLA monitoring,
 * honest pickup/drop map projection, manual cancel validation, paise/rate
 * parsing and compliance display formatting. No invented GPS or money.
 */

export const RIDE_OPS_SLA_TARGET_SECONDS: Record<string, number> = {
  searching_driver: 180,
  driver_assigned: 180,
  en_route_pickup: 900,
  arrived_pickup: 300,
  in_progress: 3600,
  arrived_drop: 300,
  payment_pending: 600,
};

export function rideOpsSlaTargetSeconds(status: unknown): number {
  const key = String(status ?? '').trim().toLowerCase();
  return RIDE_OPS_SLA_TARGET_SECONDS[key] ?? 900;
}

export interface RideOpsSlaView {
  ageSeconds: number | null;
  targetSeconds: number;
  state: 'ok' | 'warn' | 'breach' | 'unknown';
  ageLabel: string;
  targetLabel: string;
  remainingSeconds: number | null;
  label: string;
}

/** Ops monitoring target derived only from server statusSince timestamps (never a customer promise). */
export function buildRideOpsSlaView(
  ride: Pick<RideLiveRideView, 'status' | 'statusSince' | 'createdAt'> | null | undefined,
  nowMs: number = Date.now(),
): RideOpsSlaView {
  const targetSeconds = rideOpsSlaTargetSeconds(ride?.status);
  const sinceRaw = ride?.statusSince ?? null;
  const parsed = sinceRaw ? Date.parse(String(sinceRaw)) : NaN;
  if (!Number.isFinite(parsed)) {
    return {
      ageSeconds: null,
      targetSeconds,
      state: 'unknown',
      ageLabel: 'Status age unavailable',
      targetLabel: formatRideOpsDuration(targetSeconds),
      remainingSeconds: null,
      label: `Unknown (target ${formatRideOpsDuration(targetSeconds)})`,
    };
  }
  const ageSeconds = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  const remainingSeconds = targetSeconds - ageSeconds;
  const state: RideOpsSlaView['state'] =
    remainingSeconds < 0 ? 'breach' : remainingSeconds <= Math.ceil(targetSeconds * 0.25) ? 'warn' : 'ok';
  const ageLabel = formatRideOpsDuration(ageSeconds);
  const targetLabel = formatRideOpsDuration(targetSeconds);
  const label =
    state === 'breach'
      ? `${ageLabel} since status - over ${targetLabel} target`
      : `${ageLabel} since status - target ${targetLabel}`;
  return {
    ageSeconds,
    targetSeconds,
    state,
    ageLabel,
    targetLabel,
    remainingSeconds,
    label,
  };
}

export interface RideOpsMapPoint {
  rideId: string;
  kind: 'pickup' | 'drop';
  lat: number;
  lng: number;
  label: string;
  x: number;
  y: number;
}

export interface RideOpsMapProjection {
  points: RideOpsMapPoint[];
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number } | null;
  pickupCount: number;
  dropCount: number;
}

function validLatLng(point: { lat?: unknown; lng?: unknown } | null | undefined): { lat: number; lng: number } | null {
  const lat = Number(point?.lat);
  const lng = Number(point?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

/**
 * Project server pickup/drop coordinates onto a 0..100 canvas for a schematic
 * map preview. Coordinates are only read from server ride points; no live
 * driver position is fabricated.
 */
export function buildRideOpsMapProjection(
  rides: Array<Pick<RideLiveRideView, 'rideId' | 'pickup' | 'drop'>>,
): RideOpsMapProjection {
  const raw: Array<Omit<RideOpsMapPoint, 'x' | 'y'>> = [];
  for (const ride of rides ?? []) {
    const pickup = validLatLng(ride?.pickup);
    if (pickup) {
      raw.push({
        rideId: String(ride.rideId),
        kind: 'pickup',
        lat: pickup.lat,
        lng: pickup.lng,
        label: String((ride.pickup as any)?.addressLabel ?? (ride.pickup as any)?.pincode ?? ''),
      });
    }
    const drop = validLatLng(ride?.drop);
    if (drop) {
      raw.push({
        rideId: String(ride.rideId),
        kind: 'drop',
        lat: drop.lat,
        lng: drop.lng,
        label: String((ride.drop as any)?.addressLabel ?? (ride.drop as any)?.pincode ?? ''),
      });
    }
  }
  if (raw.length === 0) {
    return { points: [], bounds: null, pickupCount: 0, dropCount: 0 };
  }
  const lats = raw.map((point) => point.lat);
  const lngs = raw.map((point) => point.lng);
  const bounds = {
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
    minLng: Math.min(...lngs),
    maxLng: Math.max(...lngs),
  };
  const latSpan = bounds.maxLat - bounds.minLat;
  const lngSpan = bounds.maxLng - bounds.minLng;
  const points: RideOpsMapPoint[] = raw.map((point) => {
    const x = lngSpan > 0 ? 8 + ((point.lng - bounds.minLng) / lngSpan) * 84 : 50;
    const y = latSpan > 0 ? 8 + ((point.lat - bounds.minLat) / latSpan) * 84 : 50;
    return { ...point, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  });
  return {
    points,
    bounds,
    pickupCount: points.filter((point) => point.kind === 'pickup').length,
    dropCount: points.filter((point) => point.kind === 'drop').length,
  };
}

export const RIDE_OPS_CANCEL_REASON_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'driver_no_show', label: 'Driver no-show' },
  { value: 'driver_unresponsive', label: 'Driver unresponsive' },
  { value: 'ops_manual_cancel', label: 'Ops manual cancel' },
  { value: 'customer_request', label: 'Customer request' },
  { value: 'safety_issue', label: 'Safety issue' },
  { value: 'other', label: 'Other' },
];

export function validateRideOpsCancelInput(input: {
  reasonCode?: string;
  note?: string;
}): { ok: boolean; errors: { reasonCode?: string; note?: string } } {
  const errors: { reasonCode?: string; note?: string } = {};
  const reasonCode = String(input?.reasonCode ?? '').trim();
  const note = String(input?.note ?? '').trim();
  if (reasonCode.length < 2 || reasonCode.length > 64) {
    errors.reasonCode = 'Cancellation reason code must be 2-64 characters';
  }
  if (note.length > 500) errors.note = 'Cancellation note must be 500 characters or fewer';
  return { ok: Object.keys(errors).length === 0, errors };
}

export const RIDE_OPS_CANCELLABLE_STATUSES = [
  'searching_driver',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
] as const;

export function isRideOpsCancellableStatus(status: unknown): boolean {
  return (RIDE_OPS_CANCELLABLE_STATUSES as readonly string[]).includes(
    String(status ?? '').trim().toLowerCase(),
  );
}

/** Convert a non-negative rupee string (up to 2 decimals) to integer paise exactly; invalid -> null. */
export function parseRupeesToPaise(input: unknown): number | null {
  const raw = String(input ?? '').trim();
  if (!raw || !/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [rupeePart, paisePart = ''] = raw.split('.');
  const rupees = Number(rupeePart);
  if (!Number.isSafeInteger(rupees) || rupees < 0) return null;
  const paise = Number(paisePart.padEnd(2, '0') || '0');
  const total = rupees * 100 + paise;
  return Number.isSafeInteger(total) ? total : null;
}

/** Signed rupee string for ledger adjustments (positive credit / negative debit). */
export function parseSignedRupeesToPaise(input: unknown): number | null {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const match = raw.match(/^(-)?(\d+(?:\.\d{1,2})?)$/);
  if (!match) return null;
  const magnitude = parseRupeesToPaise(match[2]);
  if (magnitude === null) return null;
  return match[1] ? -magnitude : magnitude;
}

export function paiseToRupeeInput(paise: unknown): string {
  if (paise === null || paise === undefined || paise === '') return '';
  const value = Number(paise);
  if (!Number.isFinite(value) || value < 0) return '';
  const safe = Math.trunc(value);
  const rupees = Math.floor(safe / 100);
  const rem = safe % 100;
  return rem === 0 ? String(rupees) : `${rupees}.${String(rem).padStart(2, '0')}`;
}

export function formatBpsPercent(bps: unknown): string {
  const value = Number(bps);
  if (!Number.isFinite(value) || value < 0) return 'unavailable';
  const pct = value / 100;
  return `${Number.isInteger(pct) ? pct : Number(pct.toFixed(2))}%`;
}

export function formatBpsMultiplier(bps: unknown): string {
  const value = Number(bps);
  if (!Number.isFinite(value) || value < 0) return 'unavailable';
  const x = value / 10_000;
  return `${Number.isInteger(x * 100) ? x.toFixed(2) : String(x)}x`;
}

export function formatDuesCapsOverride(caps: Record<string, any> | null | undefined): string {
  if (!caps || typeof caps !== 'object') return 'No per-rider cap override (class defaults apply)';
  const soft = Number(caps.softPaise);
  const hard = Number(caps.hardPaise);
  const parts: string[] = [];
  if (Number.isFinite(soft)) parts.push(`soft ${formatRidePaise(soft)}`);
  if (Number.isFinite(hard)) parts.push(`hard ${formatRidePaise(hard)}`);
  return parts.length ? `Per-rider override: ${parts.join(' / ')}` : 'No per-rider cap override (class defaults apply)';
}

export function formatPassPlanValue(key: string, value: unknown): string {
  if (value === undefined || value === null) return 'unavailable';
  if (typeof value === 'boolean') return value ? 'Enabled' : 'Disabled';
  if (typeof value === 'number') {
    if (key.endsWith('Paise')) return formatRidePaise(value);
    if (key.endsWith('Bps')) return `${formatBpsMultiplier(value)} (${formatBpsPercent(value)})`;
    return String(value);
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
