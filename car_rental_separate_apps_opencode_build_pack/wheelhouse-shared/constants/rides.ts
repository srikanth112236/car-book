export const RIDE_VEHICLE_CLASSES = [
  'SCOOTY',
  'BIKE_LITE',
  'BIKE',
  'E_AUTO',
  'AUTO',
  'CAB_ECONOMY',
  'CAB_MINI',
  'CAB_PRIME',
  'CAB_SUV',
] as const;
export type RideVehicleClass = (typeof RIDE_VEHICLE_CLASSES)[number];

export const RIDE_STATUSES = [
  'scheduled',
  'searching_driver',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
  'completed',
  'closed',
  'cancelled_by_customer',
  'cancelled_by_driver',
  'no_driver_found',
  'no_show_customer',
  'expired',
  'disputed',
  'refunded',
] as const;
export type RideStatus = (typeof RIDE_STATUSES)[number];

export const ACTIVE_RIDE_STATUSES = new Set<RideStatus>([
  'scheduled',
  'searching_driver',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
]);

export const TERMINAL_RIDE_STATUSES = new Set<RideStatus>([
  'completed',
  'closed',
  'cancelled_by_customer',
  'cancelled_by_driver',
  'no_driver_found',
  'no_show_customer',
  'expired',
  'disputed',
  'refunded',
]);

export const ALERT_TIERS = ['T0', 'T1', 'T2', 'T3', 'T4', 'T5'] as const;
export type AlertTier = (typeof ALERT_TIERS)[number];

/** Android notification channel IDs (immutable once shipped; bump suffix to change). */
export const ANDROID_NOTIFICATION_CHANNELS = {
  critical: 'ride_critical_v3',
  updates: 'ride_updates_v3',
  ongoing: 'ride_ongoing_v3',
  chat: 'ride_chat_v3',
  payment: 'ride_payment_v3',
  safety: 'safety_v3',
  general: 'general_v3',
  promotions: 'promotions_v3',
} as const;

/** Client-side allow-list of events permitted to trigger T4 full-screen takeover. */
export const T4_CRITICAL_EVENT_ALLOWLIST = new Set<string>([
  'ride.driver_arrived',
  'ride.cancelled_by_driver',
  'safety.sos_update',
  'captain.ride_offer',
  'captain.delivery_offer',
]);

export const WHEELHOUSE_COMMERCIAL_DISPLAY_CONSTANTS = {
  currency: 'INR',
  locale: 'en-IN',
  customerPlatformFeePaise: 300,
  monthlyPassPricePaise: 9900,
  monthlyPassWaivedRidesCap: 40,
} as const;

export const RIDE_ERROR_CODES = {
  forbidden: 'RIDE_FORBIDDEN',
  notFound: 'RIDE_NOT_FOUND',
  otpInvalid: 'RIDE_OTP_INVALID',
  otpExpired: 'RIDE_OTP_EXPIRED',
  otpMaxAttempts: 'RIDE_OTP_MAX_ATTEMPTS',
  otpStageNotActive: 'RIDE_OTP_STAGE_NOT_ACTIVE',
  otpReissueRateLimited: 'RIDE_OTP_REISSUE_RATE_LIMITED',
  passNotActive: 'RIDE_PASS_NOT_ACTIVE',
  zoneNotServiceable: 'RIDE_ZONE_NOT_SERVICEABLE',
  vehicleClassNotEnabled: 'RIDE_VEHICLE_CLASS_NOT_ENABLED',
} as const;
