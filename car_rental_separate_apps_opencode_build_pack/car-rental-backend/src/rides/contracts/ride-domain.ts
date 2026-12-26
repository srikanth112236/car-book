/**
 * Local Rides domain contract - Phase 0 lock.
 *
 * Pure enums, state machine, ledger entry types, feature flags, error codes
 * and proposed admin permissions. No persistence or I/O lives here; Phase 1+
 * schemas/services and the API contract manifest must import these values so
 * the domain vocabulary cannot drift.
 */

/** Launch vehicle classes for local passenger rides (not delivery classes). */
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

/** Local Tempo is schema-ready but disabled by zone config until ops enables it. */
export const RIDE_FUTURE_VEHICLE_CLASSES = ['TEMPO_LOCAL'] as const;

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

/**
 * Locked local ride state machine.
 *
 * Happy path:
 *   searching_driver -> driver_assigned -> en_route_pickup -> arrived_pickup
 *   -> in_progress -> arrived_drop -> payment_pending -> completed -> closed
 *
 * Corrections/disputes/refunds happen via reversing ledger/financial entries;
 * a completed ride is never moved back into an operational state.
 */
export const RIDE_TRANSITIONS: Record<RideStatus, readonly RideStatus[]> = {
  scheduled: ['searching_driver', 'cancelled_by_customer', 'expired'],
  searching_driver: ['driver_assigned', 'no_driver_found', 'cancelled_by_customer', 'expired'],
  driver_assigned: ['en_route_pickup', 'cancelled_by_customer', 'cancelled_by_driver'],
  en_route_pickup: ['arrived_pickup', 'cancelled_by_customer', 'cancelled_by_driver'],
  arrived_pickup: ['in_progress', 'no_show_customer', 'cancelled_by_customer', 'cancelled_by_driver'],
  in_progress: ['arrived_drop'],
  arrived_drop: ['payment_pending'],
  payment_pending: ['completed', 'disputed', 'closed'],
  completed: ['closed', 'disputed'],
  disputed: ['completed', 'refunded', 'closed'],
  refunded: ['closed'],
  closed: [],
  cancelled_by_customer: ['refunded', 'closed'],
  cancelled_by_driver: ['searching_driver', 'cancelled_by_customer', 'closed'],
  no_driver_found: ['searching_driver', 'cancelled_by_customer', 'expired', 'closed'],
  no_show_customer: ['disputed', 'closed'],
  expired: ['closed'],
};

/** Statuses that occupy a driver/vehicle assignment (one active ride per driver/vehicle). */
export const RIDE_ACTIVE_ASSIGNMENT_STATUSES = [
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
] as const;

export const RIDE_TERMINAL_STATUSES = ['closed'] as const;

/** Statuses that must release the driver and vehicle back to the dispatch pool. */
export const RIDE_ASSIGNMENT_RELEASING_STATUSES = [
  'completed',
  'cancelled_by_customer',
  'cancelled_by_driver',
  'no_driver_found',
  'no_show_customer',
  'expired',
  'closed',
] as const;

export function isRideStatus(value: unknown): value is RideStatus {
  return typeof value === 'string' && (RIDE_STATUSES as readonly string[]).includes(value);
}

export function isValidRideTransition(from: RideStatus, to: RideStatus): boolean {
  return (RIDE_TRANSITIONS[from] ?? []).includes(to);
}

export function allowedRideTransitions(from: RideStatus): RideStatus[] {
  return [...(RIDE_TRANSITIONS[from] ?? [])];
}

export function isActiveRideStatus(status: RideStatus): boolean {
  return (RIDE_ACTIVE_ASSIGNMENT_STATUSES as readonly string[]).includes(status);
}

/**
 * Payment modes from the spec:
 * - `online`: in-app UPI/card/netbanking through the payment gateway.
 * - `company_qr`: dynamic Kwiqdo QR shown in the rider app and bound to rideId.
 * - `cash`: cash or the rider's own personal QR (off-platform; creates dues).
 */
export const RIDE_PAYMENT_MODES = ['online', 'company_qr', 'cash'] as const;
export type RidePaymentMode = (typeof RIDE_PAYMENT_MODES)[number];

export const RIDE_ONLINE_PAYMENT_MODES = ['online', 'company_qr'] as const;

export const RIDE_PAYMENT_STATUSES = [
  'pending',
  'paid',
  'failed',
  'refunded',
  'partially_refunded',
] as const;
export type RidePaymentStatus = (typeof RIDE_PAYMENT_STATUSES)[number];

/**
 * Append-only rider ledger entry types.
 *
 * Sign convention: positive rider balance = platform owes rider; negative balance
 * = rider dues. A ride completion always posts `ride_fare` (credit) and
 * `commission` (debit). Payment mode then determines money location:
 * - online/company_qr: balance becomes `fare - commission` payable; a later
 *   settlement transfer debits the actual bank/UPI transfer (net of dues).
 * - cash: `cash_collected` debits the full customer charge collected in cash
 *   (fare + platform fee + tax + pass-through), leaving dues = commission +
 *   platform fee + tax + pass-through (all zero-tax/zero-toll examples reduce
 *   to commission + platform fee).
 * Corrections are always new `reversal` entries referencing the original.
 */
export const RIDE_LEDGER_ENTRY_TYPES = [
  'ride_fare',
  'commission',
  'cash_collected',
  'settlement_payout',
  'payout',
  'payout_fee',
  'incentive',
  'penalty',
  'reversal',
  'adjustment',
] as const;
export type RideLedgerEntryType = (typeof RIDE_LEDGER_ENTRY_TYPES)[number];

/** Quote token lifetime: fares depend on live traffic, keep quotes short-lived. */
export const RIDE_QUOTE_TTL_SECONDS_DEFAULT = 300;
export const RIDE_QUOTE_TTL_SECONDS_MAX = 600;

/** Feature flags locked for phased rollout (all default off in production). */
export const RIDES_FEATURE_FLAGS = {
  ridesEnabled: 'RIDES_ENABLED',
  cashMode: 'RIDES_CASH_MODE_ENABLED',
  splitSettlement: 'RIDES_SPLIT_SETTLEMENT_ENABLED',
  pass: 'RIDES_PASS_ENABLED',
  passAutopay: 'RIDES_PASS_AUTOPAY_ENABLED',
  instantPayout: 'RIDES_INSTANT_PAYOUT_ENABLED',
  referrals: 'RIDES_REFERRALS_ENABLED',
  scheduled: 'RIDES_SCHEDULED_ENABLED',
  splitFare: 'RIDES_SPLIT_FARE_ENABLED',
  combinedParcel: 'RIDES_COMBINED_PARCEL_ENABLED',
  advances: 'RIDES_RIDER_ADVANCES_ENABLED',
  supportSla: 'RIDES_SUPPORT_SLA_ENABLED',
  loyaltyStreaks: 'RIDES_LOYALTY_STREAKS_ENABLED',
} as const;

/** Settlements launch modes; only `disabled` and `prepaid_direct` are safe before Route approval. */
export const RIDE_SETTLEMENT_MODES = ['disabled', 'prepaid_direct', 'route_split', 'route_split_instant'] as const;
export type RideSettlementMode = (typeof RIDE_SETTLEMENT_MODES)[number];

/**
 * Rider-selectable payout speeds (Phase 5.4): default gateway cycle is free
 * (T+1/T+2 per account terms); same-day/instant are optional and may carry a
 * configured fee with one free instant/day policy when eligible.
 */
export const RIDE_PAYOUT_SPEEDS = ['standard', 'same_day', 'instant'] as const;
export type RidePayoutSpeed = (typeof RIDE_PAYOUT_SPEEDS)[number];

/**
 * Kwiqdo booking payment structure:
 *  - `split_70_30` (default for new bookings): pilot collects ~70% direct
 *    (cash / pilot UPI) at drop-off; Kwiqdo collects the company share online
 *    covering commission + platform fee, excess credited to the pilot wallet.
 *  - `online_100`: customer pays 100% online; pilot collects nothing at
 *    drop-off and net earnings are credited to the Kwiqdo Wallet.
 */
export const RIDE_BOOKING_PAYMENT_MODES = ['split_70_30', 'online_100'] as const;
export type RideBookingPaymentMode = (typeof RIDE_BOOKING_PAYMENT_MODES)[number];
export const DEFAULT_RIDE_BOOKING_PAYMENT_MODE: RideBookingPaymentMode = 'online_100';

/**
 * Payout speed slabs with a hard 1 request per IST calendar day:
 *  - `instant_15m`: priority payout (~15 minutes), configurable flat fee.
 *  - `t_plus_1`: next-day payout, Rs 0 fee.
 *  - `t_plus_2`: standard payout (up to 2 business days), Rs 0 fee.
 */
export const RIDE_PAYOUT_SPEED_SLABS = ['instant_15m', 't_plus_1', 't_plus_2'] as const;
export type RidePayoutSpeedSlab = (typeof RIDE_PAYOUT_SPEED_SLABS)[number];
export const DEFAULT_RIDE_PAYOUT_SPEED_SLAB: RidePayoutSpeedSlab = 'instant_15m';
export const RIDE_PAYOUT_DAILY_MAX_PER_DAY = 1;
export const RIDE_PAYOUT_DAILY_LIMIT_CODE = 'PAYOUT_DAILY_LIMIT_REACHED';

export const RIDE_ERROR_CODES = {
  RIDES_DISABLED: { status: 503, message: 'Local rides are disabled for this zone/tenant' },
  RIDE_ZONE_NOT_SERVICEABLE: { status: 422, message: 'Pickup or drop is outside active ride zones' },
  RIDE_VEHICLE_CLASS_NOT_ENABLED: { status: 422, message: 'Vehicle class is not enabled in this zone' },
  RIDE_PAYMENT_MODE_NOT_ALLOWED: { status: 422, message: 'Payment mode is not allowed in this zone' },
  RIDE_QUOTE_INVALID: { status: 400, message: 'Quote token is invalid' },
  RIDE_QUOTE_EXPIRED: { status: 409, message: 'Quote token has expired; request a new quote' },
  RIDE_QUOTE_ALREADY_USED: { status: 409, message: 'Quote token has already been used' },
  RIDE_OFFER_EXPIRED: { status: 409, message: 'Ride offer has expired' },
  RIDE_OFFER_ALREADY_TAKEN: { status: 409, message: 'Ride offer was already accepted by another driver' },
  RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE: { status: 409, message: 'Driver already has an active ride' },
  RIDE_VEHICLE_ALREADY_ASSIGNED: { status: 409, message: 'Vehicle already has an active ride' },
  RIDE_INVALID_TRANSITION: { status: 409, message: 'Invalid ride state transition' },
  RIDE_NOT_FOUND: { status: 404, message: 'Ride not found' },
  RIDE_FORBIDDEN: { status: 403, message: 'Not allowed to access this ride' },
  RIDE_RIDER_NOT_ELIGIBLE: { status: 422, message: 'Driver is not eligible for this ride class/zone' },
  RIDE_ONLINE_ONLY_POLICY: { status: 422, message: 'Driver is on ONLINE_ONLY policy; cash mode is blocked' },
  RIDE_CASH_DUES_CAP_EXCEEDED: { status: 422, message: 'Cash mode would exceed the driver dues hard cap' },
  RIDE_ROUTING_UNAVAILABLE: { status: 503, message: 'Routing provider unavailable; fail closed in production' },
  RIDE_RATE_CARD_NOT_CONFIGURED: { status: 503, message: 'No active rate card is configured for this zone/vehicle class' },
  RIDE_PAYMENT_PROVIDER_UNAVAILABLE: { status: 503, message: 'Payment provider unavailable; no payment state changed' },
  RIDE_PAYMENT_AMOUNT_MISMATCH: { status: 422, message: 'Payment amount does not match the locked ride charge' },
  RIDE_PAYMENT_ALREADY_PAID: { status: 409, message: 'Ride payment is already captured' },
  RIDE_SETTLEMENT_NOT_CONFIGURED: { status: 503, message: 'Split settlement provider is not configured/approved' },
  RIDE_PAYOUT_PROVIDER_UNAVAILABLE: { status: 503, message: 'Payout provider unavailable; no payout state changed' },
  RIDE_LINKED_ACCOUNT_INVALID: { status: 400, message: 'Linked account details are invalid' },
  RIDE_REFUND_NOT_ALLOWED: { status: 422, message: 'Refund is not allowed for this ride state/policy' },
  RIDE_PASS_NOT_ACTIVE: { status: 422, message: 'Kwiqdo Pass is not active' },
  RIDE_PASS_ALREADY_ACTIVE: { status: 409, message: 'Kwiqdo Pass is already active' },
  RIDE_WAITING_NOT_VERIFIED: { status: 422, message: 'Waiting charge requires verified geofence arrival' },
  RIDE_RATE_LIMITED: { status: 429, message: 'Too many requests' },
  RIDE_PROVIDER_NOT_CONFIGURED: { status: 503, message: 'Required provider is not configured' },
  RIDE_WEBHOOK_SIGNATURE_INVALID: { status: 400, message: 'Webhook signature is missing or invalid' },
  RIDE_WEBHOOK_PAYLOAD_INVALID: { status: 400, message: 'Webhook payload is invalid' },
} as const;
export type RideErrorCode = keyof typeof RIDE_ERROR_CODES;

export const RIDE_LINKED_ACCOUNT_METHODS = ['bank', 'upi'] as const;
export type RideLinkedAccountMethod = (typeof RIDE_LINKED_ACCOUNT_METHODS)[number];

export const RIDE_KYC_STATUSES = ['pending', 'submitted', 'verified', 'rejected'] as const;
export type RideKycStatus = (typeof RIDE_KYC_STATUSES)[number];

export const RIDE_LINKED_ACCOUNT_STATUSES = ['not_onboarded', 'pending_kyc', 'active', 'rejected'] as const;
export type RideLinkedAccountStatus = (typeof RIDE_LINKED_ACCOUNT_STATUSES)[number];

export const RIDE_LINKED_ACCOUNT_KYC_VIEW_STATUSES = [
  'not_submitted',
  ...RIDE_KYC_STATUSES,
] as const;

/**
 * Proposed admin permissions for rides controllers. These are NOT yet wired into
 * ALL_PERMISSIONS/route guards; Phase 1 (first admin controller) must register
 * them together with role seeds and the route-permission matrix.
 */
export const RIDE_ADMIN_PERMISSIONS = [
  'rides.zones.manage',
  'rides.ratecards.manage',
  'rides.ops.manage',
  'rides.compliance.manage',
  'rides.settlements.manage',
  'rides.disputes.manage',
  'rides.support.manage',
] as const;
export type RideAdminPermission = (typeof RIDE_ADMIN_PERMISSIONS)[number];
