/**
 * Customer web/PWA local rides types (Phase 7.1).
 *
 * Mirrors the locked rides contract in `docs/rides/openapi-rides.json`:
 * all money values are integer paise; coordinates are only used when the
 * server or the browser provided them (never invented).
 */

export type RideVehicleClass = 'BIKE' | 'AUTO' | 'CAB_MINI' | 'CAB_PRIME' | 'CAB_SUV';

export type RidePaymentMode = 'online' | 'company_qr' | 'cash';

export type RideStatus =
  | 'searching_driver'
  | 'driver_assigned'
  | 'en_route_pickup'
  | 'arrived_pickup'
  | 'in_progress'
  | 'arrived_drop'
  | 'payment_pending'
  | 'completed'
  | 'closed'
  | 'cancelled_by_customer'
  | 'cancelled_by_driver'
  | 'no_driver_found'
  | 'no_show_customer'
  | 'expired'
  | 'disputed'
  | 'refunded';

export interface RideGeoPoint {
  lat: number;
  lng: number;
  pincode?: string;
  addressLabel?: string;
}

export interface RideFareBreakdown {
  baseFarePaise: number;
  distanceFarePaise: number;
  timeFarePaise: number;
  nightFarePaise: number;
  waitingFarePaise: number;
  pickupCompensationPaise: number;
  extraStopFarePaise: number;
  fareSubtotalPaise: number;
  platformFeePaise: number;
  platformFeeChargePaise: number;
  taxPaise: number;
  passThroughPaise: number;
  totalChargePaise: number;
  currency: string;
}

export interface RideFareLineItem {
  code: string;
  label: string;
  kind: string;
  amountPaise: number;
  quantity?: number;
  unitPaise?: number;
  verified?: boolean;
  basis?: string;
  reason?: string;
  note?: string;
  waived?: boolean;
  listPaise?: number;
}

export interface RideWaitingMeter {
  status: 'running' | 'stopped' | 'unverified' | string;
  running: boolean;
  arrivalVerified: boolean;
  waitedSeconds?: number;
  waitedMinutes?: number;
  freeMinutes?: number;
  billableMinutes?: number;
  perMinutePaise?: number;
  billablePaise?: number;
  source?: string;
  reason?: string;
}

export interface RidePickupCompensation {
  verified: boolean;
  pickupRoadKm?: number;
  freePickupKm?: number;
  chargeableKm?: number;
  perKmPaise?: number;
  compensationPaise?: number;
  approximate?: boolean;
  source?: string;
  reason?: string;
}

export interface RideDriverSnapshot {
  riderId: string;
  displayName: string;
  vehicleClass: string;
  vehicleNumber: string;
  vehicleModel?: string;
  rating?: number;
  photoUrl?: string;
}

export interface RideDynamicQr {
  qrId: string;
  rideId: string;
  provider: string;
  upiUri: string;
  qrPayload?: string;
  amountPaise: number;
  currency: string;
  expiresAt: string;
  status?: 'active' | 'expired' | 'paid' | 'replaced' | string;
  createdAt?: string;
  expiredAt?: string;
  paidAt?: string;
  live?: boolean;
  devMode?: boolean;
  disclosure?: string;
}

export interface RideSavingsLine {
  code?: string;
  label: string;
  amountPaise: number;
  source?: string;
  walletId?: string;
  discountId?: string;
  monthKey?: string;
  installmentIndex?: number;
  rideOrdinal?: number;
}

export interface RideView {
  rideId: string;
  companyId?: string;
  status: RideStatus | string;
  vehicleClass: RideVehicleClass | string;
  zoneId?: string;
  quoteId?: string;
  pickup?: RideGeoPoint;
  drop?: RideGeoPoint;
  scheduledAt?: string;
  scheduling?: Record<string, any>;
  stops?: RideGeoPoint[];
  currentStopIndex?: number;
  stopEvents?: Record<string, any>[];
  fare: RideFareBreakdown;
  lineItems?: RideFareLineItem[];
  waiting?: RideWaitingMeter;
  pickupCompensation?: RidePickupCompensation;
  fareFinalization?: Record<string, any>;
  lockedFarePaise?: number;
  fareBeforeDiscountPaise?: number;
  totalPayablePaise?: number;
  cashbackAppliedPaise?: number;
  discountAppliedPaise?: number;
  discountRuleLabel?: string;
  discountMonthlyCapPaise?: number;
  discountMonthlyUsedPaise?: number;
  discountMonthlyRemainingPaise?: number;
  savingsLines?: RideSavingsLine[];
  personalQrWarning?: string;
  paymentMode?: RidePaymentMode | string;
  paymentStatus?: string;
  paymentStage?: string;
  qrStatus?: string;
  qr?: RideDynamicQr;
  driver?: RideDriverSnapshot;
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
  rating?: number;
  ratedAt?: string;
  ratingComment?: string;
  ratingTags?: string[];
}

export interface RideCreateResponse extends RideView {
  /** Raw pickup OTP is returned only once by the create response. */
  pickupOtp?: string;
}

export interface RideServiceabilityRequest {
  pickup: RideGeoPoint;
  drop: RideGeoPoint;
  vehicleClass?: RideVehicleClass;
}

export interface RideServiceabilityResponse {
  serviceable: boolean;
  zoneId?: string;
  reasonCode?: string;
  distanceKm?: number;
  durationMin?: number;
  distanceSource: string;
  approximate: boolean;
  currency?: string;
  enabledVehicleClasses: string[];
}

export interface RideQuoteRequest {
  pickup: RideGeoPoint;
  drop: RideGeoPoint;
  vehicleClass: RideVehicleClass;
  paymentMode?: RidePaymentMode;
  pickupAt?: string;
  scheduledAt?: string;
  stops?: RideGeoPoint[];
}

export interface RideQuoteResponse {
  quoteId: string;
  quoteToken: string;
  expiresAt: string;
  zoneId: string;
  vehicleClass: RideVehicleClass | string;
  distanceKm: number;
  durationMin: number;
  approximate: boolean;
  fare: RideFareBreakdown;
  rateCardId: string;
  rateCardVersion: number;
  passApplied: boolean;
  passAvailable?: boolean;
  passPricePaise?: number;
  passMonthlyCapRides?: number;
  cashbackAppliedPaise?: number;
  savingsLines?: RideSavingsLine[];
  cashbackWalletId?: string;
  discountAppliedPaise?: number;
  discountRuleLabel?: string;
  discountMonthlyCapPaise?: number;
  discountMonthlyUsedPaise?: number;
  discountMonthlyRemainingPaise?: number;
  payableTotalPaise?: number;
  scheduledAt?: string;
  cancellationDisclosure?: string;
  allowedPaymentModes: string[];
  cancellationPolicy?: Record<string, any>;
  contractVersion?: string;
}

export interface RideCreateRequest {
  quoteToken: string;
  paymentMode?: RidePaymentMode;
  pickupNote?: string;
  dropNote?: string;
  scheduledAt?: string;
}

export interface RideCancelRequest {
  reasonCode: string;
  note?: string;
  lat?: number;
  lng?: number;
}

export interface RideCancellationResult {
  ride: RideView;
  cancelledBy: string;
  feePaise: number;
  refundDuePaise: number;
  driverCompensationPaise?: number;
  policySnapshot?: Record<string, any>;
  chargeBreakdown?: Record<string, any>;
  evidenceSnapshot?: Record<string, any>;
  refund?: Record<string, any>;
}

export interface RidePaymentGuardrails {
  tipPromptPolicy: 'disabled' | string;
  advanceTipPrompts: boolean;
  postBookingFeePrompts: boolean;
  midCheckoutPriceChanges: boolean;
  fareLockedAtStart: boolean;
  fareLockedAtEnd: boolean;
  showExactLockedFare: boolean;
  personalQrWarning: string;
  policyCopy: string;
}

export interface RidePaymentModeAvailability {
  mode: RidePaymentMode | string;
  available: boolean;
  reasonCode?: string;
  label: string;
}

export interface RidePaymentFailureGuidance {
  failed: boolean;
  failedAttempts: number;
  retryAllowed: boolean;
  changeModeAllowed: boolean;
  recommendedActions: Array<'retry' | 'change_mode' | string>;
  lastFailureReason?: string;
  lastFailedAt?: string;
  message: string;
}

export interface RidePaymentStatus {
  rideId: string;
  mode?: RidePaymentMode | string;
  status: string;
  amountDuePaise: number;
  amountPaidPaise: number;
  paymentReference?: string;
  paymentStage?: string;
  intentId?: string;
  qr?: RideDynamicQr;
  paidAt?: string;
  payoutSpeed?: string;
  qrStatus?: string;
  lockedFarePaise?: number;
  fareBeforeDiscountPaise?: number;
  totalPayablePaise?: number;
  taxPaise?: number;
  platformFeePaise?: number;
  cashbackAppliedPaise?: number;
  discountAppliedPaise?: number;
  discountRuleLabel?: string;
  discountMonthlyCapPaise?: number;
  discountMonthlyUsedPaise?: number;
  discountMonthlyRemainingPaise?: number;
  savingsLines?: RideSavingsLine[];
  personalQrWarning?: string;
  pollIntervalMs?: number;
  pollAfterMs?: number;
  guardrails?: RidePaymentGuardrails;
  paymentModeAvailability?: RidePaymentModeAvailability[];
  failureGuidance?: RidePaymentFailureGuidance;
}

export interface RidePaymentOrder {
  paymentId: string;
  intentId?: string;
  rideId: string;
  provider: string;
  providerOrderId: string;
  amountPaise: number;
  currency: string;
  status: string;
  paymentStage?: string;
  live?: boolean;
  devMode?: boolean;
  disclosure?: string;
  checkout?: {
    provider?: string;
    keyId?: string;
    orderId?: string;
    amountPaise?: number;
    currency?: string;
  };
}

export interface RideReceiptRefund {
  refundId: string;
  amountPaise: number;
  status: string;
  providerRefundStatus?: string;
  processedAt?: string;
}

export interface RideReceipt {
  receiptId: string;
  kind: 'ride' | string;
  rideId: string;
  issuedAt: string;
  rideStatus: string;
  paymentStatus: string;
  mode?: string;
  currency: string;
  totalChargePaise: number;
  amountPaidPaise: number;
  amountDuePaise: number;
  lockedFarePaise?: number;
  fareBeforeDiscountPaise?: number;
  totalPayablePaise?: number;
  taxPaise?: number;
  platformFeePaise?: number;
  paidAt?: string;
  paymentReference?: string;
  paymentId?: string;
  provider?: string;
  live?: boolean;
  devMode?: boolean;
  disclosure?: string;
  tipPaise: number;
  tipPrompted: boolean;
  personalQrWarning: string;
  guardrails: RidePaymentGuardrails;
  fareBreakdown?: Record<string, any>;
  cashbackAppliedPaise?: number;
  discountAppliedPaise?: number;
  discountRuleLabel?: string;
  discountMonthlyCapPaise?: number;
  discountMonthlyUsedPaise?: number;
  discountMonthlyRemainingPaise?: number;
  savingsLines?: RideSavingsLine[];
  refund?: RideReceiptRefund;
}

export interface RideShareLink {
  url: string;
  token: string;
  expiresAt: string;
}

export interface RideRateRequest {
  rating: number;
  comment?: string;
  tags?: string[];
}

export interface RideActionAck {
  ok: boolean;
  rideId?: string;
  status?: string;
  message?: string;
}

export interface RidePincodeSuggestion {
  pincode: string;
  city?: string;
  state?: string;
  district?: string;
  areaType?: string;
  places?: string[];
  hint?: string;
  matchType?: string;
  matchNote?: string;
}

export interface RidePincodeResolved {
  pincode: string;
  lat: number;
  lng: number;
  accuracyKm?: number;
  precision?: string;
  source?: string;
}

export interface RideNearbyPincode {
  pincode: string;
  lat: number;
  lng: number;
  distanceKm?: number;
}

export interface RideLocation {
  lat: number;
  lng: number;
  pincode?: string;
  addressLabel: string;
  source: 'pincode_centroid' | 'device_geolocation';
  /** True when the point is a pincode centroid rather than an exact map pin. */
  approximate: boolean;
  accuracyKm?: number;
  accuracyM?: number;
  precision?: string;
  city?: string;
  state?: string;
}

export interface RideTrackingTimelineEntry {
  status: string;
  at?: string;
  reasonCode?: string;
  actor?: { type?: string };
}

export interface RidePublicTracking {
  rideId: string;
  status: RideStatus | string;
  etaMin?: number;
  approximate?: boolean;
  driver?: RideDriverSnapshot;
  pickup?: RideGeoPoint;
  drop?: RideGeoPoint;
  timeline?: RideTrackingTimelineEntry[];
}

export interface RideRealtimeEnvelope {
  seq: number;
  rideId: string;
  type: string;
  data?: Record<string, any>;
  sentAt?: string;
}

export interface RideTrackPollResponse {
  events: RideRealtimeEnvelope[];
  nextSeq: number;
  hasMore?: boolean;
}

// ---------------------------------------------------------------------------
// Customer monthly cashback & savings (Phase 4/7)
// ---------------------------------------------------------------------------

export interface RideCashbackTier {
  code: string;
  title: string;
  description?: string;
  requiresPass?: boolean;
  minRideFarePaise?: number;
  minRides?: number;
  rewardValuePaise?: number;
  maxRides?: number;
  eligible?: boolean;
  current?: boolean;
  qualifyingRides?: number;
  ridesNeeded?: number;
}

export interface RideCashbackRedemption {
  rideId: string;
  amountPaise: number;
  status: string;
  reservedAt?: string;
  redeemedAt?: string;
  reversedAt?: string;
  reversedReason?: string;
}

export interface RideCashbackWallet {
  walletId?: string;
  monthKey?: string;
  tierCode?: string;
  grantId?: string;
  passActive?: boolean;
  maxRides?: number;
  totalCashbackPaise?: number;
  installmentsPaise?: number[];
  ridesRemaining?: number;
  usedPaise?: number;
  settledPaise?: number;
  status?: string;
  unlockedAt?: string;
  expiresAt?: string;
  settledAt?: string;
  note?: string;
  installmentsUsed?: number;
  nextInstallmentPaise?: number;
  redemptions?: RideCashbackRedemption[];
}

export interface RideCustomerDiscountEntry {
  discountId: string;
  rideId: string;
  status: 'reserved' | 'applied' | 'reversed' | string;
  passActive: boolean;
  rideOrdinal: number;
  farePaise: number;
  rateBps: number;
  appliedPaise: number;
  ruleLabel: string;
  monthKey: string;
  reservedAt?: string;
  appliedAt?: string;
  reversedAt?: string;
  reversedReason?: string;
}

export interface RideCustomerDiscountSnapshot {
  companyId?: string;
  customerId?: string;
  asOf?: string;
  timezone?: string;
  monthKey: string;
  monthStart?: string;
  monthEnd?: string;
  passActive: boolean;
  programActive: boolean;
  completedRides: number;
  nextRideOrdinal: number;
  nextRideEligible: boolean;
  nextRideRuleLabel: string;
  rateBps: number;
  perRideCapPaise: number;
  monthlyCapPaise: number;
  monthlyUsedPaise: number;
  monthlyReservedPaise: number;
  monthlyRemainingPaise: number;
  referralCreditPaise?: number;
  funding: string;
  base: string;
  recentEntries: RideCustomerDiscountEntry[];
  generatedAt?: string;
}

export interface RideCustomerDiscountHistory {
  items: RideCustomerDiscountEntry[];
  total: number;
  page: number;
  limit: number;
  appliedTotalPaise: number;
  reversedTotalPaise: number;
  asOf?: string;
}

export interface RideCustomerRewards {
  asOf?: string;
  monthKey?: string;
  monthStart?: string;
  monthEnd?: string;
  passActive?: boolean;
  ridesCount?: number;
  valueRideCount?: number;
  passRideCount?: number;
  passValueRideCount?: number;
  currentTier?: RideCashbackTier;
  nextTier?: RideCashbackTier;
  tiers?: RideCashbackTier[];
  totalPotentialCashbackPaise?: number;
  nextRideCashbackPaise?: number;
  wallet?: RideCashbackWallet;
  earnedTotalPaise?: number;
  usedTotalPaise?: number;
  settledTotalPaise?: number;
  savedTotalPaise?: number;
  discount?: RideCustomerDiscountSnapshot;
  generatedAt?: string;
}

export interface RideCashbackHistory {
  items: RideCashbackWallet[];
  total: number;
  page: number;
  limit: number;
  usedTotalPaise?: number;
  settledTotalPaise?: number;
  savedTotalPaise?: number;
  asOf?: string;
}

export interface RideReferralEvent {
  eventId: string;
  code: string;
  referrerType: string;
  refereeType: string;
  relation: string;
  status: string;
  qualificationRule: string;
  qualificationProgress: number;
  qualificationRequired: number;
  referrerRewardPaise: number;
  refereeRewardPaise: number;
  qualifiedAt?: string;
  rewardedAt?: string;
  rejectionReason?: string;
  createdAt: string;
  replayed?: boolean;
}

export interface RideReferralShare {
  code: string;
  deepLink: string;
  message: string;
}

export interface RideReferralSummary {
  code: string;
  deepLink: string;
  shareMessage: string;
  share: RideReferralShare;
  invitedCount: number;
  pendingCount: number;
  qualifiedCount: number;
  rewardedCount: number;
  totalRewardedPaise: number;
  joiningBonusPaise: number;
  captainQualifyTrips: number;
  captainQualifyWindowDays: number;
  events: RideReferralEvent[];
}
