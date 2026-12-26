/**
 * Pure M08.6 notification event matrix for Kwiqdo rides (B0-2).
 *
 * Maps a ride transition (`to` status) to customer notification metadata.
 * Strict privacy: titles/bodies never contain OTPs, phone numbers, full
 * addresses, or fare amounts.
 */

export type RideAlertTier = 'T0' | 'T1' | 'T2' | 'T3' | 'T4' | 'T5';
export type RideLiveActivityAction = 'start' | 'update' | 'end' | 'none';
export type RideOngoingAction = 'start' | 'update' | 'end' | 'none';
export type RideNotificationAudience = 'customer' | 'captain';

export interface RideNotificationDescriptor {
  type: string;
  /** Audience receives the event (resolved descriptors always set this). */
  audience?: RideNotificationAudience;
  /** Deep link URI scheme; defaults to the customer `wheelhouse` scheme. */
  deepLinkScheme?: 'wheelhouse' | 'wheelhouse-captain';
  tier: RideAlertTier;
  channel: string;
  popup: 'none' | 'banner' | 'sheet' | 'fullscreen';
  title: string;
  body: string;
  deepLinkPath: string;
  ttlSec: number;
  collapseSuffix: string;
  ongoing: RideOngoingAction;
  liveActivity: RideLiveActivityAction;
  silentUpdate?: boolean;
  iosInterruptionLevel: 'active' | 'time-sensitive';
}

const MATRIX: Record<string, RideNotificationDescriptor> = {
  driver_assigned: {
    type: 'ride.driver_assigned',
    tier: 'T3',
    channel: 'ride_updates_v3',
    popup: 'banner',
    title: 'Pilot assigned',
    body: 'Your Kwiqdo pilot is on the way. Tap to track live.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 60,
    collapseSuffix: 'assigned',
    ongoing: 'start',
    liveActivity: 'start',
    iosInterruptionLevel: 'active',
  },
  en_route_pickup: {
    type: 'ride.en_route_pickup',
    tier: 'T0',
    channel: 'ride_ongoing_v3',
    popup: 'none',
    title: 'Pilot on the way',
    body: 'Heading to your pickup point.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 60,
    collapseSuffix: 'enroute',
    ongoing: 'update',
    liveActivity: 'update',
    silentUpdate: true,
    iosInterruptionLevel: 'active',
  },
  arrived_pickup: {
    type: 'ride.driver_arrived',
    tier: 'T4',
    channel: 'ride_critical_v3',
    popup: 'fullscreen',
    title: 'Your pilot has arrived',
    body: 'Tap to view ride details and share your pickup OTP.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 120,
    collapseSuffix: 'arrived',
    ongoing: 'update',
    liveActivity: 'update',
    iosInterruptionLevel: 'time-sensitive',
  },
  in_progress: {
    type: 'ride.started',
    tier: 'T2',
    channel: 'ride_updates_v3',
    popup: 'banner',
    title: 'Ride started',
    body: 'Have a safe trip with Kwiqdo.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 60,
    collapseSuffix: 'started',
    ongoing: 'update',
    liveActivity: 'update',
    iosInterruptionLevel: 'active',
  },
  arrived_drop: {
    type: 'ride.arrived_drop',
    tier: 'T3',
    channel: 'ride_updates_v3',
    popup: 'banner',
    title: 'Reached destination',
    body: 'Tap to view your drop OTP and complete handover.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 120,
    collapseSuffix: 'drop',
    ongoing: 'update',
    liveActivity: 'update',
    iosInterruptionLevel: 'active',
  },
  payment_pending: {
    type: 'ride.payment_pending',
    tier: 'T3',
    channel: 'ride_payment_v3',
    popup: 'banner',
    title: 'Complete your payment',
    body: 'Tap to finish payment for your Kwiqdo ride.',
    deepLinkPath: 'ride/{id}/payment',
    ttlSec: 300,
    collapseSuffix: 'payment',
    ongoing: 'update',
    liveActivity: 'update',
    iosInterruptionLevel: 'active',
  },
  completed: {
    type: 'ride.completed',
    tier: 'T2',
    channel: 'ride_payment_v3',
    popup: 'none',
    title: 'Ride completed',
    body: 'Thanks for riding with Kwiqdo. View your receipt.',
    deepLinkPath: 'ride/{id}/receipt',
    ttlSec: 3600,
    collapseSuffix: 'done',
    ongoing: 'end',
    liveActivity: 'end',
    iosInterruptionLevel: 'active',
  },
  closed: {
    type: 'ride.completed',
    tier: 'T2',
    channel: 'ride_payment_v3',
    popup: 'none',
    title: 'Ride completed',
    body: 'Thanks for riding with Kwiqdo. View your receipt.',
    deepLinkPath: 'ride/{id}/receipt',
    ttlSec: 3600,
    collapseSuffix: 'done',
    ongoing: 'end',
    liveActivity: 'end',
    iosInterruptionLevel: 'active',
  },
  cancelled_by_driver: {
    type: 'ride.cancelled_by_driver',
    tier: 'T4',
    channel: 'ride_critical_v3',
    popup: 'fullscreen',
    title: 'Pilot cancelled the ride',
    body: 'Tap to book another ride quickly.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 120,
    collapseSuffix: 'cancelled',
    ongoing: 'end',
    liveActivity: 'end',
    iosInterruptionLevel: 'time-sensitive',
  },
  cancelled_by_customer: {
    type: 'ride.cancelled_by_customer',
    tier: 'T2',
    channel: 'ride_payment_v3',
    popup: 'none',
    title: 'Ride cancelled',
    body: 'Your ride has been cancelled.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 3600,
    collapseSuffix: 'cancelled',
    ongoing: 'end',
    liveActivity: 'end',
    iosInterruptionLevel: 'active',
  },
  no_driver_found: {
    type: 'ride.no_driver_found',
    tier: 'T3',
    channel: 'ride_updates_v3',
    popup: 'banner',
    title: 'No pilots available nearby',
    body: 'Tap to retry or choose another vehicle class.',
    deepLinkPath: 'book?repeat=last',
    ttlSec: 300,
    collapseSuffix: 'nodriver',
    ongoing: 'end',
    liveActivity: 'end',
    iosInterruptionLevel: 'active',
  },
  no_show_customer: {
    type: 'ride.no_show',
    tier: 'T3',
    channel: 'ride_updates_v3',
    popup: 'banner',
    title: 'Ride closed (no-show)',
    body: 'Tap to view trip details.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 3600,
    collapseSuffix: 'noshow',
    ongoing: 'end',
    liveActivity: 'end',
    iosInterruptionLevel: 'active',
  },
  expired: {
    type: 'ride.expired',
    tier: 'T3',
    channel: 'ride_updates_v3',
    popup: 'banner',
    title: 'Ride request expired',
    body: 'Tap to book again.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 3600,
    collapseSuffix: 'expired',
    ongoing: 'end',
    liveActivity: 'end',
    iosInterruptionLevel: 'active',
  },
  'delivery.offer_received': {
    type: 'delivery.offer_received',
    tier: 'T4',
    channel: 'ride_critical_v3',
    popup: 'fullscreen',
    title: 'New parcel offer',
    body: 'Tap to review parcel job details before expiry.',
    deepLinkPath: 'delivery/offer/{id}',
    ttlSec: 45,
    collapseSuffix: 'dlvoffer',
    ongoing: 'none',
    liveActivity: 'none',
    iosInterruptionLevel: 'time-sensitive',
  },
  'delivery.rider_assigned': {
    type: 'delivery.rider_assigned',
    tier: 'T3',
    channel: 'ride_updates_v3',
    popup: 'banner',
    title: 'Pilot assigned for parcel',
    body: 'Your Kwiqdo pilot is heading to pickup.',
    deepLinkPath: 'parcel/{id}',
    ttlSec: 60,
    collapseSuffix: 'dlvassigned',
    ongoing: 'start',
    liveActivity: 'start',
    iosInterruptionLevel: 'active',
  },
  'delivery.picked_up': {
    type: 'delivery.picked_up',
    tier: 'T2',
    channel: 'ride_updates_v3',
    popup: 'banner',
    title: 'Parcel picked up',
    body: 'Your parcel is on the way to the receiver.',
    deepLinkPath: 'parcel/{id}',
    ttlSec: 120,
    collapseSuffix: 'dlvpicked',
    ongoing: 'update',
    liveActivity: 'update',
    iosInterruptionLevel: 'active',
  },
  'delivery.delivered': {
    type: 'delivery.delivered',
    tier: 'T2',
    channel: 'ride_payment_v3',
    popup: 'none',
    title: 'Parcel delivered',
    body: 'Handover verified. View proof of delivery in app.',
    deepLinkPath: 'parcel/{id}',
    ttlSec: 3600,
    collapseSuffix: 'dlvdone',
    ongoing: 'end',
    liveActivity: 'end',
    iosInterruptionLevel: 'active',
  },
  'delivery.rto_initiated': {
    type: 'delivery.rto_initiated',
    tier: 'T3',
    channel: 'ride_critical_v3',
    popup: 'banner',
    title: 'Return to origin initiated',
    body: 'Your parcel could not be delivered and is returning.',
    deepLinkPath: 'parcel/{id}',
    ttlSec: 300,
    collapseSuffix: 'dlvrto',
    ongoing: 'update',
    liveActivity: 'update',
    iosInterruptionLevel: 'time-sensitive',
  },
  'delivery.failed': {
    type: 'delivery.failed',
    tier: 'T3',
    channel: 'ride_critical_v3',
    popup: 'banner',
    title: 'Delivery attempt failed',
    body: 'Tap to review delivery status and next steps.',
    deepLinkPath: 'parcel/{id}',
    ttlSec: 300,
    collapseSuffix: 'dlvfailed',
    ongoing: 'end',
    liveActivity: 'end',
    iosInterruptionLevel: 'time-sensitive',
  },
};

/**
 * Customer event descriptors not keyed by a single transition status
 * (`ride.booked`, scheduled confirmation, payment failure). Resolution by
 * event name also falls back to the status MATRIX above.
 */
const CUSTOMER_EVENT_MATRIX: Record<string, RideNotificationDescriptor> = {
  'ride.booked': {
    type: 'ride.booked',
    audience: 'customer',
    tier: 'T2',
    channel: 'ride_updates_v3',
    popup: 'banner',
    title: 'Ride booked',
    body: 'Your ride is confirmed. Tap to view pickup details.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 3600,
    collapseSuffix: 'booked',
    ongoing: 'none',
    liveActivity: 'none',
    iosInterruptionLevel: 'active',
  },
  'ride.scheduled_confirmed': {
    type: 'ride.scheduled_confirmed',
    audience: 'customer',
    tier: 'T2',
    channel: 'ride_updates_v3',
    popup: 'none',
    title: 'Scheduled ride confirmed',
    body: 'Your scheduled ride is booked. We will remind you before pickup.',
    deepLinkPath: 'ride/scheduled',
    ttlSec: 3600,
    collapseSuffix: 'scheduled',
    ongoing: 'none',
    liveActivity: 'none',
    iosInterruptionLevel: 'active',
  },
  'ride.payment_failed': {
    type: 'ride.payment_failed',
    audience: 'customer',
    tier: 'T3',
    channel: 'ride_critical_v3',
    popup: 'banner',
    title: 'Payment did not go through',
    body: 'Retry online or settle with Cash / UPI. Your fare is locked.',
    deepLinkPath: 'ride/{id}/payment',
    ttlSec: 600,
    collapseSuffix: 'payfail',
    ongoing: 'update',
    liveActivity: 'update',
    iosInterruptionLevel: 'time-sensitive',
  },
};

/**
 * Captain lifecycle + offer events (Phase 2). Copy and deep links mirror the
 * frozen Phase 0 catalog (`docs/rides/NOTIFICATION-EVENT-CATALOG.md`).
 */
const CAPTAIN_EVENT_MATRIX: Record<string, RideNotificationDescriptor> = {
  'offer.ride_offer': {
    type: 'offer.ride_offer',
    audience: 'captain',
    deepLinkScheme: 'wheelhouse-captain',
    tier: 'T4',
    channel: 'ride_critical_v3',
    popup: 'fullscreen',
    title: 'New ride offer',
    body: 'A new ride is nearby. Tap to accept before it expires.',
    deepLinkPath: 'offer/{id}',
    ttlSec: 45,
    collapseSuffix: 'offer',
    ongoing: 'none',
    liveActivity: 'none',
    iosInterruptionLevel: 'time-sensitive',
  },
  'offer.ride_offer_cancelled': {
    type: 'offer.ride_offer_cancelled',
    audience: 'captain',
    deepLinkScheme: 'wheelhouse-captain',
    tier: 'T0',
    channel: 'ride_updates_v3',
    popup: 'none',
    title: 'Ride offer cancelled',
    body: 'This ride offer is no longer available.',
    deepLinkPath: 'home',
    ttlSec: 60,
    collapseSuffix: 'offercancel',
    ongoing: 'none',
    liveActivity: 'none',
    iosInterruptionLevel: 'active',
  },
  'ride.cancelled_by_customer': {
    type: 'ride.cancelled_by_customer',
    audience: 'captain',
    deepLinkScheme: 'wheelhouse-captain',
    tier: 'T3',
    channel: 'ride_critical_v3',
    popup: 'banner',
    title: 'Customer cancelled the ride',
    body: 'The customer cancelled this ride. You are free for new trips.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 300,
    collapseSuffix: 'cancelled',
    ongoing: 'end',
    liveActivity: 'end',
    iosInterruptionLevel: 'time-sensitive',
  },
  'ride.no_show_customer': {
    type: 'ride.no_show_customer',
    audience: 'captain',
    deepLinkScheme: 'wheelhouse-captain',
    tier: 'T2',
    channel: 'ride_updates_v3',
    popup: 'banner',
    title: 'Customer marked no-show',
    body: 'This ride was closed as a customer no-show.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 3600,
    collapseSuffix: 'noshow',
    ongoing: 'end',
    liveActivity: 'end',
    iosInterruptionLevel: 'active',
  },
  'ride.payment_failed': {
    type: 'ride.payment_failed',
    audience: 'captain',
    deepLinkScheme: 'wheelhouse-captain',
    tier: 'T3',
    channel: 'ride_critical_v3',
    popup: 'banner',
    title: 'Customer payment failed (NSF)',
    body: 'Online payment did not go through. Confirm Cash/UPI, retry link or log carry-over.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 600,
    collapseSuffix: 'payfail',
    ongoing: 'update',
    liveActivity: 'update',
    iosInterruptionLevel: 'time-sensitive',
  },
  'payment.collected': {
    type: 'payment.collected',
    audience: 'captain',
    deepLinkScheme: 'wheelhouse-captain',
    tier: 'T2',
    channel: 'ride_payment_v3',
    popup: 'none',
    title: 'Payment received',
    body: 'Customer payment is confirmed for this ride.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 3600,
    collapseSuffix: 'paid',
    ongoing: 'end',
    liveActivity: 'end',
    iosInterruptionLevel: 'active',
  },
  'ride.scheduled_assigned': {
    type: 'ride.scheduled_assigned',
    audience: 'captain',
    deepLinkScheme: 'wheelhouse-captain',
    tier: 'T2',
    channel: 'ride_updates_v3',
    popup: 'banner',
    title: 'Scheduled ride assigned',
    body: 'A scheduled ride is assigned to you. Tap to view pickup details.',
    deepLinkPath: 'ride/{id}',
    ttlSec: 3600,
    collapseSuffix: 'schedassigned',
    ongoing: 'none',
    liveActivity: 'none',
    iosInterruptionLevel: 'active',
  },
};

const CAPTAIN_STATUS_MATRIX: Record<string, RideNotificationDescriptor> = {
  cancelled_by_customer: CAPTAIN_EVENT_MATRIX['ride.cancelled_by_customer'],
  no_show_customer: CAPTAIN_EVENT_MATRIX['ride.no_show_customer'],
};

const STATUS_RANK: Record<string, number> = {
  searching_driver: 1,
  driver_assigned: 2,
  en_route_pickup: 3,
  arrived_pickup: 4,
  in_progress: 5,
  arrived_drop: 6,
  payment_pending: 7,
  completed: 8,
  closed: 9,
  cancelled_by_customer: 10,
  cancelled_by_driver: 10,
  no_driver_found: 10,
  no_show_customer: 10,
  expired: 10,
  disputed: 11,
  refunded: 12,
};

export function resolveRideNotification(
  toStatus: string,
  audience: RideNotificationAudience = 'customer',
): RideNotificationDescriptor | null {
  const key = String(toStatus || '').trim();
  if (audience === 'captain') {
    const captain = CAPTAIN_STATUS_MATRIX[key];
    return captain ? { ...captain, audience: 'captain' } : null;
  }
  const descriptor = MATRIX[key];
  return descriptor ? { ...descriptor, audience: 'customer' } : null;
}

/**
 * Resolve a descriptor by canonical notification event name for an audience.
 * Customer lookups fall back to the status MATRIX; captain lookups use the
 * captain event/status tables (Phase 2).
 */
export function resolveRideNotificationByEvent(
  audience: RideNotificationAudience,
  event: string,
): RideNotificationDescriptor | null {
  const key = String(event || '').trim().toLowerCase();
  if (!key) return null;
  if (audience === 'captain') {
    const direct = CAPTAIN_EVENT_MATRIX[key];
    if (direct) return { ...direct, audience: 'captain' };
    const byType = Object.values(CAPTAIN_EVENT_MATRIX).find((entry) => entry.type === key);
    return byType ? { ...byType, audience: 'captain' } : null;
  }
  const direct = CUSTOMER_EVENT_MATRIX[key];
  if (direct) return { ...direct, audience: 'customer' };
  const byType = Object.values(MATRIX).find((entry) => entry.type === key);
  return byType ? { ...byType, audience: 'customer' } : null;
}

/**
 * Returns true when the ride has already progressed past `eventStatus`,
 * preventing stale lock-screen alerts after queue lag.
 */
export function isStaleRideNotification(eventStatus: string, currentStatus: string): boolean {
  const eventRank = STATUS_RANK[String(eventStatus || '').trim()];
  const currentRank = STATUS_RANK[String(currentStatus || '').trim()];
  if (!eventRank || !currentRank) return false;
  return currentRank > eventRank;
}

export function buildRideDeepLink(descriptor: RideNotificationDescriptor, rideId: string): string {
  const scheme = descriptor.deepLinkScheme ?? 'wheelhouse';
  return `${scheme}://${descriptor.deepLinkPath.replace('{id}', rideId)}`;
}

export function buildNotificationId(
  rideId: string,
  seq: number,
  type: string,
  audience: RideNotificationAudience = 'customer',
): string {
  const base = `ntf_${rideId}_${seq}_${type}`;
  return audience === 'captain' ? `${base}_captain` : base;
}

function shortPlace(value: unknown, maxLen = 36): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const first = text.split(',')[0].trim();
  const base = first.length >= 4 ? first : text;
  return base.length > maxLen ? `${base.slice(0, maxLen - 1).trim()}…` : base;
}

function formatVehicleClass(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  return raw
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Dynamically enriches a notification descriptor's title, body, and structured
 * data using real ride fields (pickup/drop short names, driver name, vehicle,
 * plate, ETA, distance) while keeping lock-screen privacy intact (never leaks
 * OTP digits, phone numbers, or raw fare amounts).
 * Falls back cleanly to the static matrix descriptor when ride fields are absent.
 */
export function enrichRideNotificationCopy(
  descriptor: RideNotificationDescriptor,
  ride?: Record<string, any> | null,
): { title: string; body: string; meta: Record<string, string | number> } {
  if (!ride) {
    return { title: descriptor.title, body: descriptor.body, meta: {} };
  }

  const pickupShort = shortPlace(
    ride?.pickup?.addressLabel || ride?.pickup?.label || ride?.pickup?.address,
  );
  const dropShort = shortPlace(
    ride?.drop?.addressLabel || ride?.drop?.label || ride?.drop?.address,
  );
  const vehicleClass = formatVehicleClass(
    ride?.assignment?.rider?.vehicleClass ||
      ride?.assignment?.vehicleClass ||
      ride?.driver?.vehicleClass ||
      ride?.vehicleClass,
  );
  const vehicleModel = String(
    ride?.assignment?.rider?.vehicleModel || ride?.driver?.vehicleModel || '',
  )
    .trim()
    .slice(0, 24);
  const driverName = String(
    ride?.assignment?.rider?.displayName ||
      ride?.assignment?.rider?.name ||
      ride?.assignment?.driverName ||
      ride?.assignment?.displayName ||
      ride?.driver?.displayName ||
      ride?.driver?.name ||
      '',
  )
    .trim()
    .slice(0, 28);
  const vehicleNumber = String(
    ride?.assignment?.rider?.vehicleNumber ||
      ride?.assignment?.vehicleNumber ||
      ride?.driver?.vehicleNumber ||
      '',
  )
    .trim()
    .toUpperCase();
  const distanceKm =
    typeof ride?.distanceKm === 'number' && Number.isFinite(ride.distanceKm) && ride.distanceKm > 0
      ? Number(ride.distanceKm.toFixed(1))
      : undefined;
  const durationMin =
    typeof ride?.durationMin === 'number' && Number.isFinite(ride.durationMin) && ride.durationMin > 0
      ? Math.max(1, Math.round(ride.durationMin))
      : undefined;
  const etaMin =
    typeof ride?.etaMin === 'number' && Number.isFinite(ride.etaMin) && ride.etaMin > 0
      ? Math.max(1, Math.round(ride.etaMin))
      : durationMin;

  const meta: Record<string, string | number> = {};
  if (pickupShort) meta.pickupLabel = pickupShort;
  if (dropShort) meta.dropLabel = dropShort;
  if (vehicleClass) meta.vehicleClass = vehicleClass;
  if (driverName) meta.driverName = driverName;
  if (vehicleNumber) meta.vehicleNumber = vehicleNumber;
  if (distanceKm !== undefined) meta.distanceKm = distanceKm;
  if (durationMin !== undefined) meta.durationMin = durationMin;

  const hasAny = Object.keys(meta).length > 0;
  if (!hasAny) {
    return { title: descriptor.title, body: descriptor.body, meta: {} };
  }

  const route = pickupShort && dropShort ? `${pickupShort} → ${dropShort}` : pickupShort || dropShort;
  const vehicleInfo =
    [vehicleModel || vehicleClass, vehicleNumber].filter(Boolean).join(' · ') || 'Your pilot';
  const etaTag = etaMin ? ` (~${etaMin} min)` : '';
  const distTag = distanceKm !== undefined ? ` · ${distanceKm} km` : '';

  let title = descriptor.title;
  let body = descriptor.body;

  if (descriptor.audience === 'captain') {
    switch (descriptor.type) {
      case 'offer.ride_offer':
        title = vehicleClass ? `New ${vehicleClass} offer${distTag}` : `New ride offer${distTag}`;
        if (route) body = `${route}. Tap to accept before expiry.`;
        break;
      case 'offer.ride_offer_cancelled':
        title = 'Ride offer closed';
        if (route) body = `${route} is no longer available. Stay online for next trip.`;
        break;
      case 'ride.cancelled_by_customer':
        title = 'Customer cancelled ride';
        if (pickupShort) body = `Pickup at ${pickupShort} was cancelled. You are free for new trips.`;
        break;
      case 'ride.no_show_customer':
        title = 'Customer marked no-show';
        if (pickupShort) body = `Trip at ${pickupShort} closed as no-show. Ready for new offers.`;
        break;
      case 'ride.payment_failed':
        title = 'Customer payment pending';
        if (dropShort) body = `Online payment failed for ${dropShort}. Confirm Cash/UPI or retry link.`;
        break;
      case 'payment.collected':
        title = 'Payment received';
        if (dropShort) body = `Trip to ${dropShort} settled. Ready for your next offer.`;
        break;
      case 'ride.scheduled_assigned':
        title = vehicleClass ? `Scheduled ${vehicleClass} assigned` : 'Scheduled ride assigned';
        if (route) body = `${route}. Tap to view pickup time & details.`;
        break;
      default:
        break;
    }
    return { title, body, meta };
  }

  // Customer audience
  switch (descriptor.type) {
    case 'ride.booked':
      if (vehicleClass) title = `Ride confirmed · ${vehicleClass}`;
      if (route) body = `${route}. Finding the nearest verified pilot.`;
      break;
    case 'ride.scheduled_confirmed':
      if (vehicleClass) title = `Scheduled ${vehicleClass} confirmed`;
      if (route) body = `${route}. We will assign a pilot before pickup.`;
      break;
    case 'ride.driver_assigned':
      if (driverName) title = `${driverName} accepted`;
      else if (vehicleClass) title = `Pilot assigned · ${vehicleClass}`;
      body = pickupShort
        ? `${driverName ? `${driverName} · ` : ''}${vehicleInfo} is heading to ${pickupShort}. Tap to track live.`
        : `${driverName ? `${driverName} · ` : ''}${vehicleInfo} is on the way. Tap to track live.`;
      break;
    case 'ride.en_route_pickup':
      if (driverName) title = `${driverName} is on the way`;
      body = pickupShort
        ? `Heading to ${pickupShort}${etaTag}. Keep pickup PIN ready.`
        : `Heading to your pickup point${etaTag}.`;
      break;
    case 'ride.driver_arrived':
      title = driverName ? `${driverName} arrived at pickup` : 'Your pilot has arrived';
      body = pickupShort
        ? `${vehicleInfo} is waiting at ${pickupShort}. 3 min free wait — share PIN to start.`
        : `${vehicleInfo} is waiting outside. 3 min free wait — share PIN to start.`;
      break;
    case 'ride.started':
      title = 'Trip started smoothly';
      if (dropShort) {
        const tripTag = durationMin ? `${durationMin} min` : distanceKm ? `${distanceKm} km` : 'On the way';
        body = `${tripTag} to ${dropShort}. Live GPS safety tracking is active.`;
      }
      break;
    case 'ride.arrived_drop':
      if (dropShort) title = `Reached ${dropShort}`;
      body = 'Check your belongings & share drop PIN in app to complete.';
      break;
    case 'ride.payment_pending':
      title = 'Complete your payment';
      body = dropShort
        ? `Trip to ${dropShort} ended. Tap to pay securely & get your receipt.`
        : 'Tap to pay securely for your Kwiqdo ride & get your receipt.';
      break;
    case 'ride.completed':
      title = 'You arrived safely!';
      body = route
        ? `${route} complete. Rate your pilot & view your GST receipt.`
        : 'Thanks for riding with Kwiqdo. Rate your pilot & view receipt.';
      break;
    case 'ride.cancelled_by_driver':
      title = 'Pilot cancelled the ride';
      body = pickupShort
        ? `Pickup at ${pickupShort} was cancelled. Tap to rebook quickly.`
        : 'Tap to book another ride quickly.';
      break;
    case 'ride.cancelled_by_customer':
      title = 'Ride cancelled';
      if (pickupShort) body = `Your ride from ${pickupShort} has been cancelled.`;
      break;
    case 'ride.no_driver_found':
      title = 'No pilots available nearby';
      if (route) body = `Try another vehicle class for ${route}.`;
      break;
    case 'ride.payment_failed':
      title = 'Payment did not go through';
      if (dropShort) body = `Retry online or pay Cash/UPI for ${dropShort}. Your fare is locked.`;
      break;
    case 'ride.no_show':
      title = 'Ride closed (no-show)';
      if (pickupShort) body = `Pickup at ${pickupShort} closed as no-show. Tap to view trip details.`;
      break;
    case 'ride.expired':
      title = 'Ride request expired';
      if (route) body = `${route} expired before match. Tap to book again.`;
      break;
    case 'delivery.offer_received':
      title = vehicleClass ? `New ${vehicleClass} parcel offer${distTag}` : `New parcel offer${distTag}`;
      if (route) body = `${route}. Tap to review parcel details before expiry.`;
      break;
    case 'delivery.rider_assigned':
      title = driverName ? `${driverName} assigned for parcel` : 'Pilot assigned for parcel';
      body = pickupShort
        ? `${driverName ? `${driverName} · ` : ''}${vehicleInfo} heading to ${pickupShort}.`
        : `${vehicleInfo} is heading to parcel pickup.`;
      break;
    case 'delivery.picked_up':
      title = 'Parcel collected safely';
      if (dropShort) body = `In transit to ${dropShort}${etaTag}. Track live in app.`;
      break;
    case 'delivery.delivered':
      title = 'Parcel handed over!';
      body = dropShort
        ? `Delivered at ${dropShort}. View proof of delivery in app.`
        : 'Handover verified. View proof of delivery in app.';
      break;
    case 'delivery.rto_initiated':
      title = 'Return trip initiated';
      if (pickupShort) body = `Parcel could not be delivered and is returning to ${pickupShort}.`;
      break;
    case 'delivery.failed':
      title = 'Delivery attempt failed';
      if (dropShort) body = `Attempt at ${dropShort} failed. Tap to review next steps.`;
      break;
    default:
      break;
  }

  return { title, body, meta };
}
