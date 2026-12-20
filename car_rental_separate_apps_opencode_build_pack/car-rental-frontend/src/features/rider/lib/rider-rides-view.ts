/** Pure Local Rides driver-mode view helpers (Phase 2.6 skeleton). */

export interface RideView {
  rideId: string;
  companyId?: string;
  status: string;
  vehicleClass: string;
  zoneId?: string;
  quoteId?: string;
  pickup?: { lat?: number; lng?: number; pincode?: string; addressLabel?: string };
  drop?: { lat?: number; lng?: number; pincode?: string; addressLabel?: string };
  fare?: Record<string, any>;
  paymentMode?: string;
  paymentStatus?: string;
  driver?: Record<string, any>;
  distanceKm?: number;
  durationMin?: number;
  etaMin?: number;
  approximate?: boolean;
  pickupOtp?: string;
  createdAt?: string;
  assignedAt?: string;
  arrivedPickupAt?: string;
  startedAt?: string;
  arrivedDropAt?: string;
  completedAt?: string;
  cancelledAt?: string;
}

export interface RideOfferView {
  offerId: string;
  rideId: string;
  vehicleClass: string;
  expiresAt: string;
  pickupAreaLabel?: string;
  dropAreaLabel?: string;
  pickupDistanceKm?: number;
  roadKm?: number;
  estimatedDurationMin?: number;
  paymentMode: string;
  fareSubtotalPaise?: number;
  pickupCompensationPaise?: number;
  netEarningsPaise: number;
  slabPreview?: Record<string, any>;
  approximate?: boolean;
}

export interface RideAssignmentView {
  assignmentId: string;
  rideId: string;
  leaseToken: string;
  leaseExpiresAt: string;
  ride?: RideView;
}

export const RIDE_STATUS_LABELS: Record<string, string> = {
  searching_driver: 'Finding driver',
  driver_assigned: 'Driver assigned',
  en_route_pickup: 'Driver en route to pickup',
  arrived_pickup: 'Driver at pickup',
  in_progress: 'Ride in progress',
  arrived_drop: 'Arrived at drop',
  payment_pending: 'Payment pending',
  completed: 'Completed',
  closed: 'Closed',
  cancelled_by_customer: 'Cancelled by customer',
  cancelled_by_driver: 'Cancelled by driver',
  no_driver_found: 'No driver found',
  no_show_customer: 'Customer no-show',
  expired: 'Expired',
  disputed: 'Disputed',
  refunded: 'Refunded',
};

export function rideStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim().toLowerCase();
  return RIDE_STATUS_LABELS[key] ?? (key ? key.replace(/_/g, ' ') : 'Unknown status');
}

export function rideStatusTone(status: unknown): 'ok' | 'warn' | 'danger' | 'info' | 'muted' {
  const key = String(status ?? '').trim().toLowerCase();
  if (['in_progress', 'arrived_drop', 'completed', 'closed'].includes(key)) return 'ok';
  if (['searching_driver', 'driver_assigned', 'en_route_pickup', 'arrived_pickup', 'payment_pending'].includes(key)) return 'info';
  if (['disputed', 'no_show_customer'].includes(key)) return 'warn';
  if (key.startsWith('cancelled') || ['no_driver_found', 'expired', 'refunded'].includes(key)) return 'danger';
  return 'muted';
}

export function canArrivePickup(ride: RideView | null | undefined): boolean {
  return ride?.status === 'en_route_pickup';
}

export function canVerifyPickup(ride: RideView | null | undefined): boolean {
  return ride?.status === 'arrived_pickup';
}

export function canArriveDrop(ride: RideView | null | undefined): boolean {
  return ride?.status === 'in_progress';
}

export function canVerifyDrop(ride: RideView | null | undefined): boolean {
  return ride?.status === 'arrived_drop';
}

export function canCancelRide(ride: RideView | null | undefined): boolean {
  return ['searching_driver', 'driver_assigned', 'en_route_pickup', 'arrived_pickup'].includes(
    String(ride?.status ?? ''),
  );
}

export function formatPaise(paise: unknown): string {
  const value = Number(paise);
  if (!Number.isFinite(value)) return '₹0.00';
  return `₹${(value / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function validateRideOtp(otp: unknown): boolean {
  return /^[0-9]{4,6}$/.test(String(otp ?? '').trim());
}

export function validateRideCancelReason(reason: unknown): boolean {
  const text = String(reason ?? '').trim();
  return text.length >= 2 && text.length <= 64;
}

export interface RideDevGeo {
  lat: number;
  lng: number;
  accuracyM?: number;
}

/**
 * Resolve a dev/mocked GPS coordinate from Vite env for staging skeletons.
 * Returns null when the dev provider is not configured (caller must then use
 * the browser geolocation API; no coordinates are invented).
 */
export function resolveRideDevGeo(env: Record<string, any> | undefined): RideDevGeo | null {
  const source = env ?? {};
  if (String(source.VITE_RIDES_DEV_PROVIDER ?? '').trim().toLowerCase() !== 'true') return null;
  const lat = Number(source.VITE_RIDES_DEV_LAT);
  const lng = Number(source.VITE_RIDES_DEV_LNG);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }
  const accuracyRaw = Number(source.VITE_RIDES_DEV_ACCURACY_M);
  const accuracyM = Number.isFinite(accuracyRaw) && accuracyRaw >= 0 ? accuracyRaw : 10;
  return { lat, lng, accuracyM };
}

export interface RideDevMapPreview {
  provider: 'dev-coordinates';
  approximate: boolean;
  label: string;
  pickup: { lat: number; lng: number; label?: string } | null;
  drop: { lat: number; lng: number; label?: string } | null;
}

function coord(point: RideView['pickup']): { lat: number; lng: number } | null {
  const lat = Number(point?.lat);
  const lng = Number(point?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

/**
 * Mocked/dev map preview: coordinates only, explicitly labelled when no map
 * provider is configured. Never fabricates coordinates.
 */
export function buildRideDevMapPreview(ride: RideView | null | undefined): RideDevMapPreview {
  const pickupCoord = coord(ride?.pickup);
  const dropCoord = coord(ride?.drop);
  return {
    provider: 'dev-coordinates',
    approximate: true,
    label:
      pickupCoord || dropCoord
        ? 'Dev map preview — coordinates only (no map provider configured)'
        : 'Dev map preview — pickup/drop coordinates unavailable',
    pickup: pickupCoord
      ? { ...pickupCoord, ...(ride?.pickup?.addressLabel ? { label: String(ride.pickup.addressLabel) } : {}) }
      : null,
    drop: dropCoord
      ? { ...dropCoord, ...(ride?.drop?.addressLabel ? { label: String(ride.drop.addressLabel) } : {}) }
      : null,
  };
}
