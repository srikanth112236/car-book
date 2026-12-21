import { RIDES_API_PREFIX } from './ride-contract-headers';
import type { RideAuthScheme } from './ride-contract-headers';

export type RideHttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export type RideRouteTag =
  | 'rides-public'
  | 'rides-customer'
  | 'rides-pass'
  | 'rides-rider'
  | 'rides-admin'
  | 'rides-webhook';

export interface RideRouteContract {
  method: RideHttpMethod;
  /** Full path including the /api/v1 prefix (webhooks are outside it). */
  path: string;
  tag: RideRouteTag;
  auth: RideAuthScheme;
  operationId: string;
  summary: string;
  requestDto?: string;
  queryDto?: string;
  responseDto: string;
  responseContentType?: 'application/json' | 'text/event-stream';
  successStatus: number;
  idempotency?: 'required' | 'optional' | 'none';
  rateLimit?: string;
  featureFlag?: string;
  notes?: string;
}

const PUB = `${RIDES_API_PREFIX}/public/rides`;
const CUSTOMER = `${RIDES_API_PREFIX}/portal/rides`;
const PASS = `${RIDES_API_PREFIX}/portal/pass`;
const RIDER = `${RIDES_API_PREFIX}/rider/rides`;
const ADMIN = `${RIDES_API_PREFIX}/admin/rides`;
const WEBHOOK = '/webhook/rides';

/**
 * Canonical local rides API contract (Phase 0 lock, 84 operations after Phase 7.3).
 * Phase 1+ controllers must implement these paths/methods/auth/idempotency;
 * additive fields stay in v1, breaking changes require /v2.
 *
 * Reused rider workspace endpoints NOT repeated here:
 *   /api/v1/rider/me, /rider/documents, /rider/vehicles,
 *   /rider/availability/online|offline|pause, /rider/location, /rider/devices
 */
export const RIDE_ROUTES: RideRouteContract[] = [
  // -------------------------------------------------------------------------
  // Public customer discovery / quote / tracking (5)
  // -------------------------------------------------------------------------
  {
    method: 'POST', path: `${PUB}/serviceability`, tag: 'rides-public', auth: 'public',
    operationId: 'ridesPublicServiceability', summary: 'Check ride zone serviceability, enabled vehicle classes, road distance and ETA',
    requestDto: 'RideServiceabilityRequestDto', responseDto: 'RideServiceabilityResponseDto',
    successStatus: 200, idempotency: 'none',
    notes: 'Fails closed in production when routing is unavailable; approximate flags/labels only when zone allows.',
  },
  {
    method: 'POST', path: `${PUB}/quote`, tag: 'rides-public', auth: 'public',
    operationId: 'ridesPublicQuote', summary: 'All-in upfront ride quote with itemized paise breakdown and signed quote token',
    requestDto: 'RideQuoteRequestDto', responseDto: 'RideQuoteResponseDto',
    successStatus: 200, idempotency: 'none',
    notes: 'Quote token TTL default 300s (max 600s), single-use, HMAC-verified; all money fields are integer paise. Optional customer bearer enables the active WheelHouse Pass platform-fee waiver (quote bound to that customer; entitlement consumed atomically at ride creation, fail-closed if quota/expiry changed). Upfront quote excludes conditional waiting and dead-mile pickup compensation, which are finalized only from geofence/GPS/routing evidence (Phase 6.4).',
  },
  {
    method: 'GET', path: `${PUB}/track/{token}`, tag: 'rides-public', auth: 'public',
    operationId: 'ridesPublicTrack', summary: 'Track a ride using a ride-scoped expiring token (share link friendly)',
    responseDto: 'RideTrackResponseDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${PUB}/track/{token}/stream`, tag: 'rides-public', auth: 'public',
    operationId: 'ridesPublicTrackStream', summary: 'Server-Sent Events live ride stream with replay from lastSeq',
    queryDto: 'RideTrackResumeQueryDto', responseDto: 'RideRealtimeEnvelopeDto',
    responseContentType: 'text/event-stream', successStatus: 200, idempotency: 'none',
    notes: 'SSE named realtime:ready event, default data frames with RideRealtimeEnvelopeDto JSON, 15s heartbeat.',
  },
  {
    method: 'GET', path: `${PUB}/track/{token}/events`, tag: 'rides-public', auth: 'public',
    operationId: 'ridesPublicTrackEvents', summary: 'Poll/resume missed ride events after lastSeq',
    queryDto: 'RideTrackResumeQueryDto', responseDto: 'RideTrackPollResponseDto',
    successStatus: 200, idempotency: 'none',
  },

  // -------------------------------------------------------------------------
  // Customer portal rides (16) - customer JWT only
  // -------------------------------------------------------------------------
  {
    method: 'POST', path: CUSTOMER, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerCreate', summary: 'Create a local ride from a signed quote token and start driver search',
    requestDto: 'RideCreateRequestDto', responseDto: 'RideDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_ENABLED',
    notes: 'Revalidates quote token (single-use, TTL), zone capability, payment mode allow-list and pass entitlements. Pass-waived quotes are customer-bound and consume one of the 40 monthly fee-waived rides atomically; stale quota/expiry fails closed with 422 RIDE_PASS_NOT_ACTIVE.',
  },
  {
    method: 'GET', path: CUSTOMER, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerList', summary: 'List my rides (paged)',
    queryDto: 'PageQueryDto', responseDto: 'RideDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${CUSTOMER}/{id}`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerDetail', summary: 'Get one of my rides with fare snapshot, transparent line items and live waiting meter',
    responseDto: 'RideDto', successStatus: 200, idempotency: 'none',
    notes: 'Phase 6.4 additive RideDto fields: lineItems, waiting (live/stopped geofence-verified meter), pickupCompensation (sanitized dead-mile evidence), fareFinalization summary.',
  },
  {
    method: 'POST', path: `${CUSTOMER}/{id}/cancel`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerCancel', summary: 'Cancel my ride with policy fee/refund snapshot',
    requestDto: 'RideCancelRequestDto', responseDto: 'RideCancellationResultDto',
    successStatus: 200, idempotency: 'required',
    notes: 'No customer fee when driver has not moved toward pickup for 3+ minutes or is moving away (GPS evidence). Active WheelHouse Pass waives up to 2 fee-bearing customer cancellations per IST month (passWaiver snapshot recorded; third+ charged normally).',
  },
  {
    method: 'POST', path: `${CUSTOMER}/{id}/rate`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerRate', summary: 'Rate and review a completed ride (one rating per ride; updates rider aggregate)',
    requestDto: 'RideRateRequestDto', responseDto: 'RideActionAckDto',
    successStatus: 201, idempotency: 'required',
    notes: 'Phase 6.5: rating 1..5 + optional comment/tags (up to 10 normalized tags); only completed/closed owned rides; duplicate rating -> 409 RIDE_INVALID_TRANSITION RIDE_ALREADY_RATED; audited without comment text.',
  },
  {
    method: 'GET', path: `${CUSTOMER}/preferences`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerPreferencesGet', summary: 'Get minimal passenger ride preferences profile (stored for later)',
    responseDto: 'RidePreferencesDto', successStatus: 200, idempotency: 'none',
    notes: 'Phase 6.5: optional quiet/AC/extra-luggage flags stored for later; not applied to matching, pricing or dispatch.',
  },
  {
    method: 'PATCH', path: `${CUSTOMER}/preferences`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerPreferencesUpdate', summary: 'Update minimal passenger ride preferences profile (audited)',
    requestDto: 'RidePreferencesUpdateDto', responseDto: 'RidePreferencesDto',
    successStatus: 200, idempotency: 'required',
    notes: 'Boolean flags or normalized tags quiet|ac|extra_luggage; stored for later only (disclosure returned; no quote/dispatch effect).',
  },
  {
    method: 'GET', path: `${CUSTOMER}/{id}/chat`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerChatThreadGet', summary: 'Get masked ride chat thread (newest capped window, no raw phone numbers)',
    responseDto: 'RideChatThreadDto', successStatus: 200, idempotency: 'none',
    notes: 'Phase 6.5: embedded capped thread on the ride; customer owner only; drops internal sender ids/phone numbers.',
  },
  {
    method: 'POST', path: `${CUSTOMER}/{id}/chat`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerChatMessageSend', summary: 'Send a masked in-app chat message on an active ride',
    requestDto: 'RideChatMessageRequestDto', responseDto: 'RideChatMessageDto',
    successStatus: 201, idempotency: 'required',
    notes: 'Phase 6.5: allowed while assigned/active (driver_assigned..payment_pending); text <=1000, quickReply <=80; capped 100 messages; 409 RIDE_INVALID_TRANSITION RIDE_CHAT_CLOSED; no phone/raw PII stored or audited.',
  },
  {
    method: 'POST', path: `${CUSTOMER}/{id}/call-session`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerCallSessionCreate', summary: 'Create a masked call session returning only a relay number (provider fail-closed)',
    requestDto: 'RideCallSessionRequestDto', responseDto: 'RideCallSessionDto',
    successStatus: 201, idempotency: 'required',
    notes: 'Phase 6.5: provider via RIDES_MASKED_CALL_PROVIDER (fallback DELIVERY_MASKED_CALL_PROVIDER): none default fails closed 503 RIDE_PROVIDER_NOT_CONFIGURED; stub non-prod only returns labelled non-dialable placeholder; carrier live adapter not implemented; raw phone numbers never pass the port.',
  },
  {
    method: 'POST', path: `${CUSTOMER}/{id}/sos`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerSosRaise', summary: 'One-tap SOS for an active ride with honest location snapshot to ops',
    requestDto: 'RideSosRequestDto', responseDto: 'RideSafetyEventDto',
    successStatus: 201, idempotency: 'required',
    notes: 'Phase 6.5: safety-first alert row on ride_safety_events (reported device GPS + assigned-rider server availability when available; unavailable/stale/mock labelled honestly); ops queue GET/PATCH /admin/rides/sos; audited rides.safety.sos_raised.',
  },
  {
    method: 'POST', path: `${CUSTOMER}/{id}/dispute`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerDispute', summary: 'Open a dispute on a completed ride with evidence references and immutable evidence snapshot',
    requestDto: 'RideDisputeRequestDto', responseDto: 'RideActionAckDto',
    successStatus: 201, idempotency: 'required',
    notes: 'Phase 6.4: persists a bounded, sanitized, hash-verified evidence snapshot (fare/line items, arrival/waiting/pickup evidence, payment summary; excludes OTP hashes, lease tokens, device ids and contact details) on the dispute and ride snapshot.',
  },
  {
    method: 'POST', path: `${CUSTOMER}/{id}/share-link`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerShareLink', summary: 'Create an expiring live trip share link (no app needed)',
    responseDto: 'RideShareLinkDto', successStatus: 201, idempotency: 'required',
    notes: 'Phase 6.5 security review: reused Phase 2.5 ride-scoped HMAC token (hash-only storage, expiry/revoke checks, safe public tracking read model with no fare/OTP/PII/chat/SOS access).',
  },
  {
    method: 'POST', path: `${CUSTOMER}/{id}/payment/order`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerPaymentOrder', summary: 'Create an online payment order/intent for the locked ride charge (end-of-ride or prepaid)',
    requestDto: 'RidePaymentOrderRequestDto', responseDto: 'RidePaymentOrderDto',
    successStatus: 201, idempotency: 'required',
    notes: 'Amount is always taken server-side from the ride financial/fare snapshot and locked on the per-ride payment intent; client-sent amount fields are rejected. prepaid=true allows order creation before drop; provider comes from RIDES_GATEWAY_PROVIDER (dev non-prod only / razorpay; prod fail-closed).',
  },
  {
    method: 'GET', path: `${CUSTOMER}/{id}/payment`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerPaymentStatus', summary: 'Get ride payment status, mode and receipt reference',
    responseDto: 'RidePaymentStatusDto', successStatus: 200, idempotency: 'none',
    notes: 'Additive Phase 4.5 fields: guardrails (no advance tip prompts, no post-booking fee prompts, no mid-checkout price changes, exact locked fare at start/end), zone-derived paymentModeAvailability (provider/flag fail-closed, never default-enabled) and failureGuidance (retry/change mode from verified-webhook failure snapshot).',
  },
  {
    method: 'GET', path: `${CUSTOMER}/{id}/receipt`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerReceipt', summary: 'Get deterministic locked-fare ride receipt (no tips or hidden fees)',
    responseDto: 'RideReceiptDto', successStatus: 200, idempotency: 'none',
    notes: 'Built from the immutable locked fare snapshot, persisted payment facts and any refund snapshot; carries provider dev/test disclosure and personalQrWarning. WheelHouse Pass receipts use the same pure builder (RidePassReceiptDto on RidePassStatusDto.latestReceipt).',
  },

  // -------------------------------------------------------------------------
  // Customer WheelHouse Pass (4) - customer JWT only
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: PASS, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesPassGet', summary: 'Get current WheelHouse Pass status, entitlements and usage',
    responseDto: 'RidePassStatusDto', successStatus: 200, idempotency: 'none',
    notes: 'Active pass period/status/autoRenew, pending gateway payment order, plan config, per-IST-calendar-month usage counters and benefit limits/remaining; expired/pending/refunded mapped honestly; never fabricates active entitlement.',
  },
  {
    method: 'POST', path: `${PASS}/subscribe`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesPassSubscribe', summary: 'Purchase or renew the monthly WheelHouse Pass (Rs 99)',
    requestDto: 'RidePassSubscribeRequestDto', responseDto: 'RidePassStatusDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_PASS_ENABLED',
    notes: 'Creates a server-priced gateway order via the shared payment provider (dev non-prod no-op / Razorpay; prod fail-closed); pass activates/renews only on verified payment webhook; active renewal extends periodEnd from current periodEnd and appends a receipt.',
  },
  {
    method: 'POST', path: `${PASS}/cancel`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesPassCancel', summary: 'Cancel Pass auto-renew at period end',
    responseDto: 'RidePassStatusDto', successStatus: 200, idempotency: 'required',
    notes: 'Sets autoRenew=false and status cancelled_at_period_end while entitlement remains active until periodEnd (then expires); pending renewal order cancelled locally; audited.',
  },
  {
    method: 'GET', path: `${PASS}/receipts`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesPassReceipts', summary: 'List deterministic WheelHouse Pass receipts from verified payments',
    responseDto: 'RidePassReceiptDto[]', successStatus: 200, idempotency: 'none',
    notes: 'Each receipt is built from verified gateway payment facts (purchase/renewal/refund state); no tips or hidden fees.',
  },

  // -------------------------------------------------------------------------
  // Rider workspace ride mode (23) - riderBearer only
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: `${RIDER}/offers`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderOffersList', summary: 'List active ride offers with upfront pickup/drop area, km, mode and net earnings',
    responseDto: 'RideOfferDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/offers/{id}/accept`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderOfferAccept', summary: 'Atomically accept a ride offer (Redis lock + DB conditional + unique index)',
    responseDto: 'RideAssignmentDto', successStatus: 200, idempotency: 'required',
    notes: 'Losers receive 409 RIDE_OFFER_ALREADY_TAKEN / RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE. Phase 6.4 captures persisted dead-mile pickup evidence from the server-verified assignment location + routed pickup road km (fail-closed zero compensation when unavailable/stale/spoofed).',
  },
  {
    method: 'POST', path: `${RIDER}/offers/{id}/decline`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderOfferDecline', summary: 'Decline a ride offer with a reason code',
    requestDto: 'RideOfferDeclineDto', responseDto: 'RideActionAckDto',
    successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${RIDER}/active`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderActive', summary: 'Get my active ride',
    responseDto: 'RideDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/{id}/arrived-pickup`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderArrivedPickup', summary: 'Mark arrived at pickup (geofence <=100m verified)',
    requestDto: 'RideArrivalDto', responseDto: 'RideActionAckDto',
    successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/{id}/pickup-verify`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderPickupVerify', summary: 'Verify customer pickup OTP, stop the waiting meter, finalize verified trip charges and start the ride',
    requestDto: 'RideOtpVerifyDto', responseDto: 'RideDto',
    successStatus: 200, idempotency: 'required',
    notes: 'Phase 6.4: stops the geofence-verified waiting meter and folds waiting + verified dead-mile pickup compensation into the fare snapshot as explicit line items, recomputing subtotal/tax/platform-fee/total; unverified evidence contributes 0 and prepaid-locked fares are never modified (locked snapshot recorded in fareFinalization).',
  },
  {
    method: 'POST', path: `${RIDER}/{id}/arrived-drop`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderArrivedDrop', summary: 'Mark arrived at drop (geofence verified)',
    requestDto: 'RideArrivalDto', responseDto: 'RideActionAckDto',
    successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/{id}/drop-verify`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderDropVerify', summary: 'Verify drop OTP and move the ride to payment_pending',
    requestDto: 'RideOtpVerifyDto', responseDto: 'RideDto',
    successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/{id}/payment-mode`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderSelectPaymentMode', summary: 'Select end-of-ride payment mode (online, company_qr, cash)',
    requestDto: 'RidePaymentModeSelectDto', responseDto: 'RidePaymentStatusDto',
    successStatus: 200, idempotency: 'required',
    notes: 'Cash blocked on ONLINE_ONLY drivers or when projected dues exceed the vehicle-class hard cap; online/QR creates a payment order.',
  },
  {
    method: 'POST', path: `${RIDER}/{id}/payment-qr`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderCreatePaymentQr', summary: 'Create/regenerate/expire the company dynamic UPI QR bound to rideId and locked amount',
    requestDto: 'RidePaymentQrRequestDto', responseDto: 'RideDynamicQrDto',
    successStatus: 201, idempotency: 'required',
    notes: 'Provider via RIDES_UPI_QR_PROVIDER (dev non-prod no-op / http HTTPS live; prod fail-closed); TTL 60..3600s; regenerate/expire actions; never present a personal QR as company payment; paid confirmation appends rider voice-chime event and polling fallback returns qrStatus/pollIntervalMs.',
  },
  {
    method: 'POST', path: `${RIDER}/{id}/cash-collected`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderConfirmCashCollected', summary: 'Driver confirms cash received after verified drop OTP and dues are recorded immediately',
    requestDto: 'RideCashCollectionConfirmDto', responseDto: 'RidePaymentStatusDto',
    successStatus: 200, idempotency: 'required',
    notes: 'Requires payment_pending + verified drop OTP evidence (409 DROP_OTP_NOT_VERIFIED); enforces cash flag, production settlement gate, ONLINE_ONLY and dues caps; amount locked server-side from fare snapshot (client amount fields rejected); immediate immutable financial + ledger postings (dues = commission + fee + tax + pass-through); idempotent replay; customer fare display carries lockedFarePaise + personalQrWarning.',
  },
  {
    method: 'POST', path: `${RIDER}/{id}/cancel`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderCancel', summary: 'Driver cancels an accepted ride with reason and policy snapshot',
    requestDto: 'RideCancelRequestDto', responseDto: 'RideCancellationResultDto',
    successStatus: 200, idempotency: 'required',
    notes: 'Phase 6.3: zone driverPenaltyPolicy post_accept_cancel debit/cooldown created (unless exempt reason) and returned as driverPenalty; rider may appeal via /rider/rides/penalties/{id}/appeal.',
  },
  {
    method: 'GET', path: `${RIDER}/{id}/chat`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderChatThreadGet', summary: 'Get masked ride chat thread for assigned driver (no raw phone numbers)',
    responseDto: 'RideChatThreadDto', successStatus: 200, idempotency: 'none',
    notes: 'Phase 6.5: assigned rider only; embedded capped thread on the ride; internal sender ids/phone numbers never returned.',
  },
  {
    method: 'POST', path: `${RIDER}/{id}/chat`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderChatMessageSend', summary: 'Send a masked in-app chat message for an active assigned ride',
    requestDto: 'RideChatMessageRequestDto', responseDto: 'RideChatMessageDto',
    successStatus: 201, idempotency: 'required',
    notes: 'Phase 6.5: assigned rider only; allowed while driver_assigned..payment_pending; text <=1000/quickReply <=80; capped 100; 409 RIDE_INVALID_TRANSITION RIDE_CHAT_CLOSED; audited without content/phones.',
  },
  {
    method: 'POST', path: `${RIDER}/{id}/call-session`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderCallSessionCreate', summary: 'Create a masked call session returning only a relay number (provider fail-closed)',
    requestDto: 'RideCallSessionRequestDto', responseDto: 'RideCallSessionDto',
    successStatus: 201, idempotency: 'required',
    notes: 'Phase 6.5: same masked-call provider gates as customer call session; relay number only; dev stub non-dialable; carrier live adapter not implemented; prod stub fails closed 503.',
  },
  {
    method: 'POST', path: `${RIDER}/{id}/sos`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderSosRaise', summary: 'One-tap rider SOS for an active assigned ride with honest location snapshot to ops',
    requestDto: 'RideSosRequestDto', responseDto: 'RideSafetyEventDto',
    successStatus: 201, idempotency: 'required',
    notes: 'Phase 6.5: reported device GPS plus actor rider availability snapshot when available; alert row on ride_safety_events; ops queue GET/PATCH /admin/rides/sos; audited without raw PII.',
  },
  {
    method: 'POST', path: `${RIDER}/{id}/smooth-driver-signals`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderSmoothDriverSignalIngest', summary: 'Ingest capped smooth-driver driving signals (stored only; no enforcement yet)',
    requestDto: 'RideSmoothDriverSignalRequestDto', responseDto: 'RideSmoothDriverSignalAckDto',
    successStatus: 201, idempotency: 'required',
    notes: 'Phase 6.5: assigned rider; signals harsh_brake|harsh_acceleration|sharp_turn|speeding|smooth with occurredAt/speed/magnitude; deterministic signalId dedupe; capped 100 on ride; NO penalty/rating/dispatch enforcement (enforcement:"none").',
  },
  {
    method: 'GET', path: `${RIDER}/finance/summary`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderFinanceSummary', summary: 'Balance, dues, today earnings, slab progress, online ratio and payment policy',
    responseDto: 'RiderFinanceSummaryDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/ledger`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderLedgerList', summary: 'List append-only ride ledger entries (paise)',
    queryDto: 'PageQueryDto', responseDto: 'RiderLedgerEntryDto[]',
    successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/linked-account`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderLinkedAccountGet', summary: 'Get masked rider payout linked-account/KYC status and fail-closed readiness',
    responseDto: 'RiderLinkedAccountDto', successStatus: 200, idempotency: 'none',
    notes: 'Missing linked account returns status not_onboarded with payoutReady=false and LINKED_ACCOUNT_MISSING blocker; raw bank/UPI identifiers are never returned.',
  },
  {
    method: 'POST', path: `${RIDER}/linked-account`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderLinkedAccountOnboard', summary: 'Onboard rider bank/UPI linked account via configured payout provider and record KYC status',
    requestDto: 'RiderLinkedAccountOnboardDto', responseDto: 'RiderLinkedAccountDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_ENABLED',
    notes: 'Provider via RIDES_PAYOUT_PROVIDER (dev non-prod no-op / http HTTPS live; prod fail-closed 503 RIDE_PAYOUT_PROVIDER_UNAVAILABLE with no state change); sensitive identifiers encrypted at rest and masked in responses/audits; dev adapter never reports payoutReady=true.',
  },
  {
    method: 'GET', path: `${RIDER}/penalties`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderPenaltiesList', summary: 'List own driver penalties and appeal state',
    queryDto: 'RidePenaltyListQueryDto', responseDto: 'RidePenaltyDto[]',
    successStatus: 200, idempotency: 'none',
    notes: 'Rider/tenant scoped from rider JWT; status applied -> appealed -> upheld|waived; penalty debits reversed only by append-only reversal entries on waive.',
  },
  {
    method: 'POST', path: `${RIDER}/penalties/{id}/appeal`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderPenaltyAppeal', summary: 'File an appeal against an applied driver penalty',
    requestDto: 'RidePenaltyAppealDto', responseDto: 'RidePenaltyDto',
    successStatus: 200, idempotency: 'required', featureFlag: 'RIDES_ENABLED',
    notes: 'Only applied status within the zone policy appeal window; 409 RIDE_INVALID_TRANSITION with PENALTY_APPEAL_ALREADY_FILED|PENALTY_APPEAL_ALREADY_RESOLVED|PENALTY_APPEAL_WINDOW_EXPIRED; audited rides.penalty.appealed.',
  },

  // -------------------------------------------------------------------------
  // Admin / ops console (33 after Phase 6.5; includes literal SOS queue before {id})
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: `${ADMIN}/zones`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminZonesList', summary: 'List ride zones and capability config',
    responseDto: 'RideZoneDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN}/zones`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminZoneCreate', summary: 'Create ride zone with tier, classes, payment modes, policies and permit flags',
    requestDto: 'RideZoneUpsertDto', responseDto: 'RideZoneDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_ENABLED',
  },
  {
    method: 'GET', path: `${ADMIN}/zones/{id}`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminZoneGet', summary: 'Get one ride zone',
    responseDto: 'RideZoneDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'PATCH', path: `${ADMIN}/zones/{id}`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminZoneUpdate', summary: 'Update ride zone capability config (audited)',
    requestDto: 'RideZoneUpsertDto', responseDto: 'RideZoneDto',
    successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN}/rate-cards`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminRateCardsList', summary: 'List versioned ride rate cards',
    queryDto: 'RideRateCardQueryDto', responseDto: 'RideRateCardDto[]',
    successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN}/rate-cards`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminRateCardCreate', summary: 'Create a versioned rate card for a zone/tier and vehicle class (paise)',
    requestDto: 'RideRateCardUpsertDto', responseDto: 'RideRateCardDto',
    successStatus: 201, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN}/rate-cards/{id}`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminRateCardGet', summary: 'Get one rate card version',
    responseDto: 'RideRateCardDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'PATCH', path: `${ADMIN}/rate-cards/{id}`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminRateCardUpdate', summary: 'Update rate card validity window (never mutate issued quotes)',
    requestDto: 'RideRateCardUpsertDto', responseDto: 'RideRateCardDto',
    successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN}/pass/config`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminPassConfigGet', summary: 'Get resolved WheelHouse Pass plan config (environment-managed, read-only)',
    responseDto: 'RidePassAdminConfigDto', successStatus: 200, idempotency: 'none',
    notes: 'rides.settlements.manage + RIDES_ENABLED; read-only resolved plan config from RIDE_PASS_* env (locked defaults + safe clamps), defaults, env key map, bounds and feature flag state. No admin write path in v1; existing pass snapshots keep their locked plan values.',
  },
  {
    method: 'GET', path: `${ADMIN}/live`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminLiveOps', summary: 'Live rides ops snapshot: active rides, waiting timers, stale GPS, exceptions',
    responseDto: 'RideLiveOpsSnapshotDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN}/settlements`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminSettlementsList', summary: 'List settlement transfers and statuses',
    queryDto: 'RideSettlementQueryDto', responseDto: 'RideSettlementTransferDto[]',
    successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN}/settlements/exceptions`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminSettlementExceptions', summary: 'List settlement reconciliation exceptions requiring ops/finance review',
    responseDto: 'RideSettlementExceptionDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN}/settlements/reconcile`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminSettlementReconcile', summary: 'Run settlement/ledger/gateway reconciliation for a period',
    requestDto: 'RideSettlementReconcileRequestDto', responseDto: 'RideSettlementReconcileResultDto',
    successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${ADMIN}/settlements/provider-report`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminSettlementProviderReportImport', summary: 'Import normalized daily provider settlement report rows (idempotent)',
    requestDto: 'RideProviderSettlementReportImportDto', responseDto: 'RideProviderSettlementReportImportResultDto',
    successStatus: 200, idempotency: 'required',
    notes: 'rides.settlements.manage + RIDES_ENABLED; validates gross - fee = net and INR; deterministic reportEntryId per provider row; identical replays are duplicates, conflicting replays fail closed without partial inserts; audited.',
  },
  {
    method: 'POST', path: `${ADMIN}/settlements/bank-credits`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminSettlementBankCreditsImport', summary: 'Import bank credit statement rows for daily settlement reconciliation (idempotent)',
    requestDto: 'RideBankCreditImportDto', responseDto: 'RideBankCreditImportResultDto',
    successStatus: 200, idempotency: 'required',
    notes: 'rides.settlements.manage + RIDES_ENABLED; one row per company bank reference/UTR; identical replays are duplicates, conflicting replays fail closed without partial inserts; audited.',
  },
  {
    method: 'GET', path: `${ADMIN}/settlements/daily`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminSettlementDailyReport', summary: 'Daily provider settlement report vs ride financials vs ledger vs bank credits variance report',
    queryDto: 'RideSettlementDailyQueryDto', responseDto: 'RideSettlementDailyReconciliationDto',
    successStatus: 200, idempotency: 'none',
    notes: 'Read-only tenant-scoped variance report for one IST date (default today); matches provider rows by reference/transfer/ride, ledger settlement_payout+payout_fee, ride financials and bank credits by UTR/provider reference; returns line rows, variances, exception queue, matched flag and unexplainedVariancePaise.',
  },
  {
    method: 'GET', path: `${ADMIN}/settlements/daily/exceptions`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminSettlementDailyExceptions', summary: 'Daily settlement exception queue for a date or bounded date range',
    queryDto: 'RideSettlementDailyExceptionQueryDto', responseDto: 'RideSettlementExceptionDto[]',
    successStatus: 200, idempotency: 'none',
    notes: 'Tenant-scoped deterministic exception queue (date or from/to range max 31 days): daily variance exceptions plus P5.3 transfer exceptions for the daily transfer set; severity/type/id sorted.',
  },
  {
    method: 'GET', path: `${ADMIN}/settlements/daily/csv`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminSettlementDailyCsv', summary: 'Export daily settlement reconciliation variance report as CSV',
    queryDto: 'RideSettlementDailyQueryDto', responseDto: 'RideSettlementDailyCsvDto',
    successStatus: 200, idempotency: 'none',
    notes: 'RFC-4180 line-level CSV with CRLF; column sums equal the daily report totals (provider/transfer/ledger/bank credits); audited rides.settlement.daily_csv_exported.',
  },
  {
    method: 'GET', path: `${ADMIN}/settlements/launch-gates`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminSettlementLaunchGates', summary: 'List per-zone compliance-gated launch mode readiness and blockers',
    responseDto: 'RideLaunchGateDto[]', successStatus: 200, idempotency: 'none',
    notes: 'Read-only tenant-scoped readiness view per zone: launchMode, cash/personal-QR flag, split/instant/manual payout feature gates, approval refs present and current blockers (production missing config fails closed).',
  },
  {
    method: 'GET', path: `${ADMIN}/settlements/manual-payout-batches`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminManualPayoutBatchesList', summary: 'List legal/finance-approved manual batch payouts',
    responseDto: 'RideManualPayoutBatchDto[]', successStatus: 200, idempotency: 'none',
    notes: 'Tenant-scoped; only masked destinations + approval evidence refs are stored/exposed (never raw bank/UPI data).',
  },
  {
    method: 'POST', path: `${ADMIN}/settlements/manual-payout-batches`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminManualPayoutBatchCreate', summary: 'Create a manual batch payout using the existing payout adapter (explicit legal/finance approval required)',
    requestDto: 'RideManualPayoutBatchCreateDto', responseDto: 'RideManualPayoutBatchDto',
    successStatus: 201, idempotency: 'required',
    notes: 'rides.settlements.manage + RIDES_ENABLED; requires zone launchConfig manualBatchPayout=true + zone legal/finance approval refs + global RIDES_MANUAL_PAYOUT_LEGAL_APPROVAL_REF/RIDES_MANUAL_PAYOUT_FINANCE_APPROVAL_REF, verified live linked account destinations, server-derived ledger payable amounts and posts one payout ledger debit per item; audited.',
  },
  {
    method: 'GET', path: `${ADMIN}/disputes`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminDisputesList', summary: 'List ride disputes',
    queryDto: 'PageQueryDto', responseDto: 'RideDisputeDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'PATCH', path: `${ADMIN}/disputes/{id}`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminDisputeResolve', summary: 'Resolve a ride dispute with reversal/refund decision and immutable resolution snapshot (audited)',
    requestDto: 'RideDisputeResolveDto', responseDto: 'RideDisputeDto',
    successStatus: 200, idempotency: 'required',
    notes: 'Phase 6.4: dispute list/resolve responses include the open-time bounded evidenceSnapshot + evidenceSnapshotHash and the immutable resolutionSnapshot (action, amounts, reversal/adjustment refs); resolution never mutates the original evidence snapshot.',
  },
  {
    method: 'GET', path: `${ADMIN}/riders/{riderId}/compliance`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminRiderComplianceGet', summary: 'Get rider payment policy, online ratio, dues cap status and overrides',
    responseDto: 'RiderComplianceDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'PATCH', path: `${ADMIN}/riders/{riderId}/compliance`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminRiderComplianceUpdate', summary: 'Apply audited compliance override (15% slab lock, ONLINE_ONLY, cap)',
    requestDto: 'RiderComplianceUpdateDto', responseDto: 'RiderComplianceDto',
    successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${ADMIN}/riders/{riderId}/ledger-adjustments`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminLedgerAdjustment', summary: 'Create an audited rider ledger adjustment/incentive/penalty entry',
    requestDto: 'RiderLedgerAdjustmentDto', responseDto: 'RiderLedgerEntryDto',
    successStatus: 201, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN}/riders/{riderId}/linked-account`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminRiderLinkedAccountGet', summary: 'Get masked rider payout linked-account/KYC status and fail-closed readiness blockers',
    responseDto: 'RiderLinkedAccountDto', successStatus: 200, idempotency: 'none',
    notes: 'rides.compliance.manage + RIDES_ENABLED; tenant-scoped, masked destination only, never raw bank/UPI/KYC identifiers; missing row returns not_onboarded with payoutReady=false.',
  },
  {
    method: 'GET', path: `${ADMIN}/penalties`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminPenaltiesList', summary: 'List driver penalties and appeal queue',
    queryDto: 'RidePenaltyListQueryDto', responseDto: 'RidePenaltyDto[]',
    successStatus: 200, idempotency: 'none',
    notes: 'rides.compliance.manage + RIDES_ENABLED; tenant-scoped filters status/type/riderId/rideId.',
  },
  {
    method: 'POST', path: `${ADMIN}/penalties/{id}/resolve`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminPenaltyResolve', summary: 'Uphold or waive an appealed driver penalty (audited)',
    requestDto: 'RidePenaltyResolveDto', responseDto: 'RidePenaltyDto',
    successStatus: 200, idempotency: 'required',
    notes: 'rides.compliance.manage + RIDES_ENABLED; appealed only (409 PENALTY_NOT_APPEALED|PENALTY_APPEAL_ALREADY_RESOLVED); waive posts an append-only ledger reversal credit and releases the penalty cooldown; audit rides.penalty.resolved.',
  },
  {
    method: 'GET', path: `${ADMIN}/sos`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminSosList', summary: 'List tenant SOS safety alerts with honest location snapshots',
    queryDto: 'RideSosQueueQueryDto', responseDto: 'RideSafetyEventDto[]', successStatus: 200, idempotency: 'none',
    notes: 'Phase 6.5: rides.ops.manage + RIDES_ENABLED; tenant-scoped filters status open|acknowledged|resolved and rideId; newest first; no raw phone numbers.',
  },
  {
    method: 'PATCH', path: `${ADMIN}/sos/{id}`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminSosUpdate', summary: 'Acknowledge or resolve an SOS alert (audited, idempotent)',
    requestDto: 'RideSafetyEventUpdateDto', responseDto: 'RideSafetyEventDto',
    successStatus: 200, idempotency: 'required',
    notes: 'Phase 6.5: rides.ops.manage + RIDES_ENABLED; open -> acknowledged|resolved, acknowledged -> resolved; resolved immutable 409 RIDE_INVALID_TRANSITION SOS_ALREADY_RESOLVED; audited rides.safety_event.acknowledged|resolved; mirrors latest status on ride.safety when matching.',
  },
  {
    method: 'POST', path: `${ADMIN}/{id}/reassign`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminRideReassign', summary: 'Manual reassign with lease revoke and audit reason',
    requestDto: 'RideReassignDto', responseDto: 'RideDto',
    successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${ADMIN}/{id}/cancel`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminRideCancel', summary: 'Ops cancel a ride with reason and reversal/refund snapshot',
    requestDto: 'RideCancelRequestDto', responseDto: 'RideCancellationResultDto',
    successStatus: 200, idempotency: 'required',
    notes: 'Phase 6.3: reasonCode driver_no_show confirms driver no-show (driver outcome, full customer refund, DRIVER_NO_SHOW waiver, zone no_show driver penalty + cooldown with appeal).',
  },
  {
    method: 'GET', path: `${ADMIN}/{id}`, tag: 'rides-admin', auth: 'bearerAuth',
    operationId: 'ridesAdminRideDetail', summary: 'Ride detail: timeline, offers, financial snapshot, ledger entries, payment/settlement refs',
    responseDto: 'RideDetailDto', successStatus: 200, idempotency: 'none',
    notes: 'Registered after literal admin paths so /zones, /rate-cards, /live, /settlements, /disputes, /sos, /penalties, /riders resolve first.',
  },

  // -------------------------------------------------------------------------
  // Webhooks (2) - raw body signature verification
  // -------------------------------------------------------------------------
  {
    method: 'POST', path: `${WEBHOOK}/payment`, tag: 'rides-webhook', auth: 'webhookSignature',
    operationId: 'ridesWebhookPayment', summary: 'Payment captured/failed/refunded webhook (order, dynamic QR, pass)',
    requestDto: 'RidePaymentWebhookDto', responseDto: 'RideWebhookAckDto',
    successStatus: 202, idempotency: 'none',
    notes: 'Raw-body signature verification (X-Razorpay-Signature or timestamped X-Rides-Signature), dedupe by provider event id, fast 202 ack + durable queue, idempotent out-of-order-safe processing with amount/order/currency/ride validation, DLQ + replay.',
  },
  {
    method: 'POST', path: `${WEBHOOK}/settlement`, tag: 'rides-webhook', auth: 'webhookSignature',
    operationId: 'ridesWebhookSettlement', summary: 'Split-settlement transfer/settlement/reversal webhook (Razorpay Route style)',
    requestDto: 'RideSettlementWebhookDto', responseDto: 'RideWebhookAckDto',
    successStatus: 200, idempotency: 'none',
    notes: 'Verify signature over raw body; dedupe by event id; reconcile transfer status with ride financial/ledger.',
  },
];

export const RIDE_ROUTE_COUNT = RIDE_ROUTES.length;
