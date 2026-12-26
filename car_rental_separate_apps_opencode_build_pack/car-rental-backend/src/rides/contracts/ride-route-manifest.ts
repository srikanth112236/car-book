import { RIDES_API_PREFIX } from './ride-contract-headers';
import type { RideAuthScheme } from './ride-contract-headers';

export type RideHttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export type RideRouteTag =
  | 'rides-public'
  | 'rides-customer'
  | 'rides-combined'
  | 'rides-split'
  | 'rides-advances'
  | 'rides-support'
  | 'rides-loyalty'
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
const REWARDS = `${RIDES_API_PREFIX}/portal/rewards`;
const RIDER = `${RIDES_API_PREFIX}/rider/rides`;
const ADMIN = `${RIDES_API_PREFIX}/admin/rides`;
const WEBHOOK = '/webhook/rides';

/**
 * Canonical local rides API contract (Phase 0 lock, 85 operations after heatmap addition).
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
    notes: 'Quote token TTL default 300s (max 600s), single-use, HMAC-verified; all money fields are integer paise. Optional customer bearer enables the active Kwiqdo Pass platform-fee waiver (quote bound to that customer; entitlement consumed atomically at ride creation, fail-closed if quota/expiry changed). Upfront quote excludes conditional waiting and dead-mile pickup compensation, which are finalized only from geofence/GPS/routing evidence (Phase 6.4).',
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
    method: 'GET', path: `${CUSTOMER}/last-route`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerLastRoute', summary: 'Get my most recent completed route for 1-tap Rebook / Return Trip',
    responseDto: 'RideLastRouteResponseDto', successStatus: 200, idempotency: 'none',
    notes: 'Phase 2: latest completed ride for the authenticated customer in the tenant; includes pickup/drop/vehicleType/estimatedFarePaise and swapped reverseRoute. Cross-tenant/customer rides are never exposed; 404 RIDE_LAST_ROUTE_NOT_FOUND when none exists.',
  },
  {
    method: 'POST', path: `${CUSTOMER}/schedule`, tag: 'rides-customer', auth: 'customerBearer',
    operationId: 'ridesCustomerSchedule', summary: 'Schedule a future ride with optional repeat weekdays (Mon-Sun)',
    requestDto: 'RideEngagementScheduleRequestDto', responseDto: 'RideScheduleResponseDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_ENABLED',
    notes: 'Phase 2: server-side quote + create via existing scheduled-ride pipeline (RIDES_SCHEDULED_ENABLED, 15 min..7 days lead window); optional repeatDays persists ride_recurring_schedules and computes nextOccurrenceAt; alias POST /api/v1/rides/schedule shares the service; Idempotency-Key required.',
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
    notes: 'No customer fee when driver has not moved toward pickup for 3+ minutes or is moving away (GPS evidence). Active Kwiqdo Pass waives up to 2 fee-bearing customer cancellations per IST month (passWaiver snapshot recorded; third+ charged normally).',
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
    notes: 'Built from the immutable locked fare snapshot, persisted payment facts and any refund snapshot; carries provider dev/test disclosure and personalQrWarning. Kwiqdo Pass receipts use the same pure builder (RidePassReceiptDto on RidePassStatusDto.latestReceipt).',
  },

  // -------------------------------------------------------------------------
  // Customer combined Ride + Parcel (P2.2) - customer JWT only
  // -------------------------------------------------------------------------
  {
    method: 'POST', path: `${CUSTOMER}/combined/quote`, tag: 'rides-combined', auth: 'customerBearer',
    operationId: 'ridesCustomerCombinedQuote', summary: 'Bundle a ride quote and parcel delivery quote with combined fare breakdown and policy',
    requestDto: 'RideCombinedQuoteRequestDto', responseDto: 'RideCombinedQuoteResponseDto',
    successStatus: 200, idempotency: 'none', featureFlag: 'RIDES_COMBINED_PARCEL_ENABLED',
    notes: 'P2.2: combined trip eligibility requires a car class with boot capacity (CAB_ECONOMY/MINI/PRIME/SUV: 10/12/20/35 kg; cold-chain rejected). Parcel pickup shares ride pickup; parcel drop defaults to ride drop. Combined total = exact locked ride payable + locked parcel quote total (no combined surcharge).',
  },
  {
    method: 'POST', path: `${CUSTOMER}/combined`, tag: 'rides-combined', auth: 'customerBearer',
    operationId: 'ridesCustomerCombinedCreate', summary: 'Create linked passenger ride + prepaid parcel job as one combined trip and start combined dispatch',
    requestDto: 'RideCombinedCreateRequestDto', responseDto: 'RideCombinedDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_COMBINED_PARCEL_ENABLED',
    notes: 'P2.2: consumes both quote tokens, creates ride (dispatch deferred) + parcel job (wave dispatch deferred), links combined_bookings, starts ride dispatch whose offer snapshot carries the combined parcel summary and combined payout preview. One pilot is bound to both legs on ride accept.',
  },
  {
    method: 'GET', path: `${CUSTOMER}/{id}/combined`, tag: 'rides-combined', auth: 'customerBearer',
    operationId: 'ridesCustomerCombinedGet', summary: 'Get combined status (derived from both legs), sequential steps, fare breakdown, policy and parcel tracking',
    responseDto: 'RideCombinedDto', successStatus: 200, idempotency: 'none',
    notes: 'P2.2: booking customer only; status derives from ride + delivery job statuses (completed only when both legs verified: ride completed AND parcel delivered); partial failure states follow the published policy.',
  },
  {
    method: 'POST', path: `${CUSTOMER}/{id}/combined/cancel`, tag: 'rides-combined', auth: 'customerBearer',
    operationId: 'ridesCustomerCombinedCancel', summary: 'Cancel a combined Ride + Parcel before pickup (both legs cancelled under combined policy)',
    responseDto: 'RideCombinedDto', successStatus: 200, idempotency: 'required', featureFlag: 'RIDES_COMBINED_PARCEL_ENABLED',
    notes: 'P2.2: pre-pickup only; cancels parcel leg (no charge before pickup) and ride leg via standard cancellation policy; once started returns 409 RIDE_COMBINED_ALREADY_STARTED with partial-failure policy.',
  },

  // -------------------------------------------------------------------------
  // Customer split fare (P2.1) - customer JWT only, RIDES_SPLIT_FARE_ENABLED
  // -------------------------------------------------------------------------
  {
    method: 'POST', path: `${CUSTOMER}/{id}/split`, tag: 'rides-split', auth: 'customerBearer',
    operationId: 'ridesCustomerSplitCreate', summary: 'Create a split-fare plan dividing the locked ride payable into invitee shares + inviter remainder',
    requestDto: 'RideSplitCreateRequestDto', responseDto: 'RideSplitPlanDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_SPLIT_FARE_ENABLED',
    notes: 'P2.1: ride must be payment_pending and unpaid; invites are hashed phone numbers (SHA-256 only) with per-invite HMAC capability tokens; each share gets its own server-priced gateway order; inviter remainder gets its own order. Total shares = locked payable; no raw phone stored/returned.',
  },
  {
    method: 'GET', path: `${CUSTOMER}/{id}/split`, tag: 'rides-split', auth: 'customerBearer',
    operationId: 'ridesCustomerSplitGet', summary: 'Get the ride split-fare plan status, invites, share payment status and refunds',
    responseDto: 'RideSplitPlanDto', successStatus: 200, idempotency: 'none',
    notes: 'P2.1: ride owner only; expires unpaid invites past expiresAt (inviter-covers policy shifts unpaid share to inviter, lazily creating a top-up order).',
  },
  {
    method: 'POST', path: `${CUSTOMER}/{id}/split/invites/{inviteId}/pay`, tag: 'rides-split', auth: 'customerBearer',
    operationId: 'ridesCustomerSplitInvitePay', summary: 'Create or reuse a gateway payment order for an invitee share',
    requestDto: 'RideSplitPayRequestDto', responseDto: 'RideSplitInvitePaymentDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_SPLIT_FARE_ENABLED',
    notes: 'P2.1: authorized by ride owner JWT, matching invitee phone hash, or valid signed inviteToken capability; returns checkout metadata; activation only on a verified split capture webhook.',
  },
  {
    method: 'GET', path: `${CUSTOMER}/{id}/split/invites/{inviteId}`, tag: 'rides-split', auth: 'customerBearer',
    operationId: 'ridesCustomerSplitInviteGet', summary: 'Get an invitee share payment status by invite token or matching account',
    responseDto: 'RideSplitInvitePaymentDto', successStatus: 200, idempotency: 'none',
    notes: 'P2.1: scoped invite status/payment order; invite token in query; 403 RIDE_FORBIDDEN without access.',
  },
  {
    method: 'POST', path: `${CUSTOMER}/{id}/split/inviter/pay`, tag: 'rides-split', auth: 'customerBearer',
    operationId: 'ridesCustomerSplitInviterPay', summary: 'Create or reuse a gateway payment order for the inviter share remainder/top-up',
    responseDto: 'RideSplitInvitePaymentDto', successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_SPLIT_FARE_ENABLED',
    notes: 'P2.1: ride owner only; covers current outstanding inviter share including shares shifted by expired/failed invites.',
  },
  {
    method: 'POST', path: `${CUSTOMER}/{id}/split/cancel`, tag: 'rides-split', auth: 'customerBearer',
    operationId: 'ridesCustomerSplitCancel', summary: 'Cancel a pending split-fare plan and refund captured shares to each payer',
    responseDto: 'RideSplitPlanDto', successStatus: 200, idempotency: 'required', featureFlag: 'RIDES_SPLIT_FARE_ENABLED',
    notes: 'P2.1: ride owner only; pending invites cancelled, captured share payments refunded in full per payer via provider; fully paid splits return 409 RIDE_SPLIT_ALREADY_PAID.',
  },

  // -------------------------------------------------------------------------
  // Customer Kwiqdo Pass (4) - customer JWT only
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: PASS, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesPassGet', summary: 'Get current Kwiqdo Pass status, entitlements and usage',
    responseDto: 'RidePassStatusDto', successStatus: 200, idempotency: 'none',
    notes: 'Active pass period/status/autoRenew, pending gateway payment order, plan config, per-IST-calendar-month usage counters and benefit limits/remaining; expired/pending/refunded mapped honestly; never fabricates active entitlement.',
  },
  {
    method: 'POST', path: `${PASS}/subscribe`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesPassSubscribe', summary: 'Purchase or renew the monthly Kwiqdo Pass (Rs 99) or claim the one-time trial',
    requestDto: 'RidePassSubscribeRequestDto', responseDto: 'RidePassStatusDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_PASS_ENABLED',
    notes: 'Creates a server-priced gateway order via the shared payment provider (dev non-prod no-op / Razorpay; prod fail-closed); pass activates/renews only on verified payment webhook; active renewal extends periodEnd from current periodEnd and appends a receipt. P1.5: plan=trial claims the one-time lifetime trial (default 7 days, Rs 1 or Rs 0 configurable; same Pass benefits; idempotent; Rs 0 activates immediately with no receipt) and auto-converts only via a verified autopay charge; otherwise it expires.',
  },
  {
    method: 'POST', path: `${PASS}/cancel`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesPassCancel', summary: 'Cancel Pass auto-renew at period end',
    responseDto: 'RidePassStatusDto', successStatus: 200, idempotency: 'required',
    notes: 'Sets autoRenew=false and status cancelled_at_period_end while entitlement remains active until periodEnd (then expires); pending renewal order cancelled locally; audited.',
  },
  {
    method: 'GET', path: `${PASS}/receipts`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesPassReceipts', summary: 'List deterministic Kwiqdo Pass receipts from verified payments',
    responseDto: 'RidePassReceiptDto[]', successStatus: 200, idempotency: 'none',
    notes: 'Each receipt is built from verified gateway payment facts (purchase/renewal/autopay charge/refund state); no tips or hidden fees.',
  },
  {
    method: 'GET', path: `${PASS}/autopay`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesPassAutopayGet', summary: 'Get Kwiqdo Pass UPI autopay mandate status, retry/grace state and verified charges',
    responseDto: 'RidePassAutopayDto', successStatus: 200, idempotency: 'none',
    notes: 'P1.5: mandate activates only on a verified provider webhook; renewal charges appear only after verified charge webhooks and are linked to receipts; disclosure copy is server-driven.',
  },
  {
    method: 'POST', path: `${PASS}/autopay/start`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesPassAutopayStart', summary: 'Start a UPI autopay mandate for the monthly Kwiqdo Pass (pending authorization)',
    responseDto: 'RidePassAutopayDto', successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_PASS_AUTOPAY_ENABLED',
    notes: 'P1.5: creates a provider mandate/subscription (dev simulated / Razorpay monthly plan+subscription) pending customer authorization; no charge occurs here; returns authorization payload. Idempotent while a pending/active mandate exists.',
  },
  {
    method: 'POST', path: `${PASS}/autopay/cancel`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesPassAutopayCancel', summary: 'Cancel Kwiqdo Pass UPI autopay at period end (benefits continue to period end)',
    responseDto: 'RidePassAutopayDto', successStatus: 200, idempotency: 'required',
    notes: 'P1.5: sets cancelAtPeriodEnd, best-effort provider cancel, blocks further charges (late charge webhooks are ignored), keeps pass entitlement until periodEnd; idempotent.',
  },

  // -------------------------------------------------------------------------
  // Customer monthly cashback rewards (Phase 4) - customer JWT only
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: REWARDS, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesCustomerRewardsGet', summary: 'Get monthly customer cashback progress, current/next tier, active wallet and saved/used totals',
    responseDto: 'RideCustomerRewardsDto', successStatus: 200, idempotency: 'none',
    notes: 'Phase 4: counts completed rides in the IST calendar month with per-ride fare and pass-active snapshots; resolves the locked tier matrix (Pass/No-pass x value/any fare), idempotently unlocks the monthly wallet + grant, and reports honest saved/used/settled totals and asOf.',
  },
  {
    method: 'GET', path: `${REWARDS}/cashback`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesCustomerCashbackHistory', summary: 'List customer monthly cashback wallet history (installments, used and settled amounts)',
    queryDto: 'PageQueryDto', responseDto: 'RideCustomerCashbackHistoryDto', successStatus: 200, idempotency: 'none',
    notes: 'Phase 4: newest month first; month-end settlement (assured remainder) and expiry are applied before listing; tenant/customer scoped from the customer bearer.',
  },
  {
    method: 'GET', path: `${REWARDS}/loyalty`, tag: 'rides-loyalty', auth: 'customerBearer',
    operationId: 'ridesCustomerRewardsLoyaltyGet', summary: 'Get customer loyalty streak status (IST weekly/monthly), tier progress, perks and deduped milestone badge grants',
    responseDto: 'RideLoyaltySnapshotDto', successStatus: 200, idempotency: 'none',
    featureFlag: 'RIDES_LOYALTY_STREAKS_ENABLED',
    notes: 'P2.5: streaks computed from completed customer rides in IST Monday-start weeks/months; current open period grace-preserved then deterministic reset; badges/tier milestones issued once via reward_grants deterministic lifetime grants (highest achieved badge only, no retroactive backfill); tier perks exposed from tier definitions.',
  },
  {
    method: 'GET', path: `${REWARDS}/discounts`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesCustomerDiscountsGet', summary: 'Get current month customer instant ride-discount snapshot (eligibility, caps, next ride, recent entries)',
    responseDto: 'RideCustomerDiscountSnapshotDto', successStatus: 200, idempotency: 'none',
    notes: 'v3: no-pass 5% on rides 1/3/5; Pass 10% every ride; caps ₹30/₹50 per ride and ₹199/₹399 per month.',
  },
  {
    method: 'GET', path: `${REWARDS}/discounts/history`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesCustomerDiscountHistory', summary: 'List customer instant ride-discount history (reserved/applied/reversed)',
    queryDto: 'PageQueryDto', responseDto: 'RideCustomerDiscountHistoryDto', successStatus: 200, idempotency: 'none',
    notes: 'v3: paginated discount entries across IST months; tenant/customer scoped from the customer bearer.',
  },
  {
    method: 'GET', path: `${REWARDS}/referrals`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesCustomerReferralsGet', summary: 'Get my customer referral code, share payload, invited counts and event statuses (lazy qualification)',
    responseDto: 'RideReferralSummaryDto',
    successStatus: 200, idempotency: 'none', featureFlag: 'RIDES_REFERRALS_ENABLED',
    notes: 'P1.2: code auto-created per customer; customer referee qualifies after first completed paid ride; customer rewards credit as ride-discount balances drawn by the v3 discount engine.',
  },
  {
    method: 'POST', path: `${REWARDS}/referrals/apply`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesCustomerReferralsApply', summary: 'Apply a referrer code as a new customer (joining bonus pending first paid ride)',
    requestDto: 'RideReferralApplyRequestDto', responseDto: 'RideReferralEventDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_REFERRALS_ENABLED',
    notes: 'P1.2: blocks self-referral, duplicate referee/device/phone hashes and referrer monthly cap; device/phone stored only as SHA-256 hashes; duplicate apply returns the existing event.',
  },
  {
    method: 'POST', path: `${REWARDS}/referrals/share`, tag: 'rides-pass', auth: 'customerBearer',
    operationId: 'ridesCustomerReferralsShare', summary: 'Get customer referral share payload with wheelhouse://invite deep link',
    responseDto: 'RideReferralShareDto',
    successStatus: 200, idempotency: 'none', featureFlag: 'RIDES_REFERRALS_ENABLED',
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
    method: 'GET', path: `${RIDER}/heatmap`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderDemandHeatmap', summary: 'Coarse demand heatmap cells from recent ride requests in the driver company',
    responseDto: 'RiderDemandHeatmapDto', successStatus: 200, idempotency: 'none',
    notes: 'Aggregated ~1.1 km grid cells (counts + bounding polygons only; no customer identifiers or exact pickup coordinates). P1.3: k-anonymity suppression (RIDE_HEATMAP_MIN_CELL_COUNT), projected-earnings tercile bands, zone summaries, in-process cache (RIDE_HEATMAP_CACHE_TTL_SECONDS).',
  },
  {
    method: 'GET', path: `${RIDER}/scheduled`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderScheduledList', summary: 'List upcoming scheduled rides in my company (labels only, no customer PII)',
    responseDto: 'RideScheduledPreviewDto[]', successStatus: 200, idempotency: 'none',
    notes: 'P1.3: scheduled rides dispatch automatically at promotion lead time (RIDE_SCHEDULED_PROMOTE_LEAD_MINUTES); pilots still receive normal offers after promotion — no separate claim step.',
  },
  {
    method: 'GET', path: `${RIDER}/shift/suggestions`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderShiftSuggestions', summary: 'Ranked shift-window suggestions from 28-day IST demand and net-earnings history',
    responseDto: 'RideShiftSuggestionsDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/shift/plan`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderShiftPlanGet', summary: 'Get my saved weekly shift plan and reminder toggle',
    responseDto: 'RideShiftPlanDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'PUT', path: `${RIDER}/shift/plan`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderShiftPlanSave', summary: 'Save my weekly shift plan (windows + window-start reminders)',
    requestDto: 'RideShiftPlanUpsertDto', responseDto: 'RideShiftPlanDto',
    successStatus: 200, idempotency: 'required', featureFlag: 'RIDES_SCHEDULED_ENABLED',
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
    method: 'GET', path: `${RIDER}/finance/statement`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderFinanceStatement', summary: 'Earnings statement for a date range (json entries/totals or csv export) reconciled to the append-only ledger',
    queryDto: 'RideStatementQueryDto', responseDto: 'RideStatementDto',
    successStatus: 200, idempotency: 'none',
    notes: 'P1.1: from inclusive / to exclusive (defaults current IST month to tomorrow IST, max 366 days); opening balance = ledger sum before from, closing = opening + range entries; totals.breakdown from immutable ride financials (gross, commission, free-day saved, slab savings vs flat 15%, bonuses/penalties/adjustments, payout fees/payouts); format=csv returns audited RideStatementDto csv payload.',
  },
  {
    method: 'GET', path: `${RIDER}/finance/payouts`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderFinancePayoutsList', summary: 'List instant payout requests with available balance, pending reservation, estimated fee, blockers and schedule',
    queryDto: 'PageQueryDto', responseDto: 'RidePayoutListDto',
    successStatus: 200, idempotency: 'none',
    notes: 'P1.1: availablePaise = settled ledger payable minus requested/processing payout reservations; estimatedFeePaise from the locked instant fee/free-instant quote for the available amount.',
  },
  {
    method: 'POST', path: `${RIDER}/finance/payouts/instant`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderFinancePayoutInstant', summary: 'Withdraw settled payable balance instantly to the verified linked account (idempotent)',
    requestDto: 'RidePayoutInstantRequestDto', responseDto: 'RidePayoutRequestDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_INSTANT_PAYOUT_ENABLED',
    notes: 'P1.1: Idempotency-Key required; same key+payload returns the same payout. Amount defaults to full available balance; min/max/per-day velocity via RIDE_PAYOUT_* env; fee/free-instant via Phase 5.4 policy; requires live verified linked account; ledger payout+payout_fee debits post exactly once only when provider/webhook/reconciler reports paid; blocked attempts persist a failed row and return 422 RIDE_PAYOUT_BLOCKED.',
  },
  {
    method: 'POST', path: `${RIDER}/finance/payouts/schedule`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderFinancePayoutSchedule', summary: 'Set automatic payout schedule (manual/daily/weekly IST)',
    requestDto: 'RidePayoutScheduleRequestDto', responseDto: 'RidePayoutScheduleDto',
    successStatus: 200, idempotency: 'required',
    notes: 'P1.1: daily runs next IST 00:05, weekly on weeklyDay (0=Sunday IST) 00:05; executable only while RIDES_INSTANT_PAYOUT_ENABLED + provider/KYC gates pass; deterministic schedule-period idempotency prevents double payment; audited rider.payout.schedule_changed.',
  },
  // -------------------------------------------------------------------------
  // Support SLA & ticketing (P2.4) - customer/rider/admin, RIDES_SUPPORT_SLA_ENABLED
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: `${CUSTOMER}/support/tickets`, tag: 'rides-support', auth: 'customerBearer',
    operationId: 'ridesCustomerSupportTicketsList', summary: 'List my support tickets with SLA status',
    queryDto: 'RideSupportListQueryDto', responseDto: 'RideSupportTicketSummaryDto[]',
    successStatus: 200, idempotency: 'none', featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: requester-owned (companyId+customerId) tickets; filters status/category/rideId; SLA state derived from priority targets and pause policy.',
  },
  {
    method: 'POST', path: `${CUSTOMER}/support/tickets`, tag: 'rides-support', auth: 'customerBearer',
    operationId: 'ridesCustomerSupportTicketCreate', summary: 'Create a support ticket with category/priority/optional ride link and scanned attachments',
    requestDto: 'RideSupportCreateTicketRequestDto', responseDto: 'RideSupportTicketDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: ticketId unique; priority-based first-response/resolution SLA due dates; optional rideId must belong to requester; attachments limited (RIDE_SUPPORT_ATTACHMENT_*), MIME/ext/magic validated, malware scanned, private signed URLs; audited rides.support.ticket_created.',
  },
  {
    method: 'GET', path: `${CUSTOMER}/support/tickets/{id}`, tag: 'rides-support', auth: 'customerBearer',
    operationId: 'ridesCustomerSupportTicketGet', summary: 'Get my support ticket timeline, messages, SLA state and attachment links',
    responseDto: 'RideSupportTicketDto', successStatus: 200, idempotency: 'none',
    featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: requester-owned only (cross-customer/tenant returns 404); attachment URLs are signed and expiring; no raw base64 persisted.',
  },
  {
    method: 'POST', path: `${CUSTOMER}/support/tickets/{id}/messages`, tag: 'rides-support', auth: 'customerBearer',
    operationId: 'ridesCustomerSupportTicketMessage', summary: 'Reply on my support ticket with optional scanned attachments',
    requestDto: 'RideSupportMessageRequestDto', responseDto: 'RideSupportTicketDto',
    successStatus: 200, idempotency: 'required', featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: closed ticket 409 RIDE_SUPPORT_TICKET_CLOSED; requester response resumes paused SLA per policy (due dates extended by paused duration) and moves waiting_on_customer -> open; resolved ticket reopens; audited rides.support.requester_message/sla_resumed.',
  },
  {
    method: 'GET', path: `${RIDER}/support/tickets`, tag: 'rides-support', auth: 'riderBearer',
    operationId: 'ridesRiderSupportTicketsList', summary: 'List my pilot support tickets with SLA status',
    queryDto: 'RideSupportListQueryDto', responseDto: 'RideSupportTicketSummaryDto[]',
    successStatus: 200, idempotency: 'none', featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: requester-owned (companyId+riderId) tickets; filters status/category/rideId.',
  },
  {
    method: 'POST', path: `${RIDER}/support/tickets`, tag: 'rides-support', auth: 'riderBearer',
    operationId: 'ridesRiderSupportTicketCreate', summary: 'Create a pilot support ticket with category/priority/optional ride link and scanned attachments',
    requestDto: 'RideSupportCreateTicketRequestDto', responseDto: 'RideSupportTicketDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: same SLA/attachment/audit contract as customer tickets; optional rideId must be assigned to the rider.',
  },
  {
    method: 'GET', path: `${RIDER}/support/tickets/{id}`, tag: 'rides-support', auth: 'riderBearer',
    operationId: 'ridesRiderSupportTicketGet', summary: 'Get my pilot support ticket timeline, messages, SLA state and attachment links',
    responseDto: 'RideSupportTicketDto', successStatus: 200, idempotency: 'none',
    featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: requester-owned only (cross-rider/tenant returns 404).',
  },
  {
    method: 'POST', path: `${RIDER}/support/tickets/{id}/messages`, tag: 'rides-support', auth: 'riderBearer',
    operationId: 'ridesRiderSupportTicketMessage', summary: 'Reply on my pilot support ticket with optional scanned attachments',
    requestDto: 'RideSupportMessageRequestDto', responseDto: 'RideSupportTicketDto',
    successStatus: 200, idempotency: 'required', featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: requester response resumes paused SLA per policy and reopens waiting_on_customer/resolved; audited.',
  },
  {
    method: 'GET', path: `${ADMIN}/support/tickets`, tag: 'rides-support', auth: 'bearerAuth',
    operationId: 'ridesAdminSupportTicketsList', summary: 'List tenant support queue with SLA badges, assignee and breach filters',
    queryDto: 'RideSupportAdminQueueQueryDto', responseDto: 'RideSupportTicketSummaryDto[]',
    successStatus: 200, idempotency: 'none', featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: rides.support.manage + tenant-scoped; filters status/category/priority/assignee (incl. unassigned)/requester/ride/breached; SLA state derived.',
  },
  {
    method: 'GET', path: `${ADMIN}/support/metrics`, tag: 'rides-support', auth: 'bearerAuth',
    operationId: 'ridesAdminSupportMetrics', summary: 'Support SLA metrics by tenant and category (totals, breaches, averages)',
    responseDto: 'RideSupportMetricsDto', successStatus: 200, idempotency: 'none',
    featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: rides.support.manage; tenant admin scoped to own companyId, platform superadmin may group all tenants or filter companyId query; breakdown by all categories and tenant with breach/pause/avg response/resolution metrics.',
  },
  {
    method: 'GET', path: `${ADMIN}/support/tickets/{id}`, tag: 'rides-support', auth: 'bearerAuth',
    operationId: 'ridesAdminSupportTicketGet', summary: 'Get tenant support ticket detail, timeline, messages, SLA and signed attachments',
    responseDto: 'RideSupportTicketDto', successStatus: 200, idempotency: 'none',
    featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: rides.support.manage + tenant scoped; cross-tenant returns 404.',
  },
  {
    method: 'PATCH', path: `${ADMIN}/support/tickets/{id}`, tag: 'rides-support', auth: 'bearerAuth',
    operationId: 'ridesAdminSupportTicketUpdate', summary: 'Assign/update status or priority of a support ticket (SLA pause/resume + first response/resolution events audited)',
    requestDto: 'RideSupportUpdateTicketRequestDto', responseDto: 'RideSupportTicketDto',
    successStatus: 200, idempotency: 'required', featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: locked status transitions (409 RIDE_SUPPORT_INVALID_TRANSITION); waiting_on_customer pauses SLA per policy; leaving/reopening resumes and extends due dates; first support response stamps firstRespondedAt; assignment/priority changes audited.',
  },
  {
    method: 'POST', path: `${ADMIN}/support/tickets/{id}/messages`, tag: 'rides-support', auth: 'bearerAuth',
    operationId: 'ridesAdminSupportTicketReply', summary: 'Staff reply on a support ticket with optional scanned attachments and optional waiting_on_customer request',
    requestDto: 'RideSupportMessageRequestDto', responseDto: 'RideSupportTicketDto',
    successStatus: 200, idempotency: 'required', featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: first staff reply stamps first_response/breach; requestCustomerInfo places waiting_on_customer and pauses SLA per policy; resolved/closed handling; attachments scanned/size-limited; audited.',
  },
  {
    method: 'POST', path: `${ADMIN}/support/tickets/{id}/escalate`, tag: 'rides-support', auth: 'bearerAuth',
    operationId: 'ridesAdminSupportTicketEscalate', summary: 'Escalate a support ticket with reason (level 1..3, resumes paused SLA)',
    requestDto: 'RideSupportEscalateRequestDto', responseDto: 'RideSupportTicketDto',
    successStatus: 200, idempotency: 'required', featureFlag: 'RIDES_SUPPORT_SLA_ENABLED',
    notes: 'P2.4: resolved/closed tickets 409 RIDE_SUPPORT_INVALID_TRANSITION TICKET_ALREADY_RESOLVED; increments escalationLevel capped 3, sets escalated status/actor/reason, appends timeline event, audited rides.support.escalated.',
  },

  {
    method: 'GET', path: `${RIDER}/loyalty`, tag: 'rides-loyalty', auth: 'riderBearer',
    operationId: 'ridesRiderLoyaltyGet', summary: 'Get pilot loyalty streak status (IST consecutive qualifying days), tier progress, perks and deduped milestone badge grants',
    responseDto: 'RideLoyaltySnapshotDto', successStatus: 200, idempotency: 'none',
    featureFlag: 'RIDES_LOYALTY_STREAKS_ENABLED',
    notes: 'P2.5: pilot streak counts consecutive IST days with >= RIDE_LOYALTY_CAPTAIN_DAILY_MIN_TRIPS completed rides + delivered jobs (default 12/day); tier/badges/grants deduped lifetime via reward_grants; current day grace-preserved.',
  },
  // -------------------------------------------------------------------------
  // Captain earnings-linked advances (P2.3) - rider JWT only, RIDES_RIDER_ADVANCES_ENABLED
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: `${RIDER}/advances`, tag: 'rides-advances', auth: 'riderBearer',
    operationId: 'ridesRiderAdvancesOverview', summary: 'Pilot advance eligibility preview, active advance and advance history with ledger reconciliation',
    responseDto: 'RideAdvanceOverviewDto', successStatus: 200, idempotency: 'none',
    featureFlag: 'RIDES_RIDER_ADVANCES_ENABLED',
    notes: 'P2.3: eligibility = lookback settled ride earnings (ride_fare + incentive credits) * earningsBps capped by min/max; blockers cover KYC/active/compliance/open advance/min eligibility; preview quote + transparent fee/disclosure terms; one open advance per captain.',
  },
  {
    method: 'POST', path: `${RIDER}/advances/offer`, tag: 'rides-advances', auth: 'riderBearer',
    operationId: 'ridesRiderAdvancesOfferCreate', summary: 'Create or replay a locked pilot advance offer with flat-fee terms, installment schedule preview and disclosures',
    requestDto: 'RideAdvanceCreateOfferRequestDto', responseDto: 'RideAdvanceDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_RIDER_ADVANCES_ENABLED',
    notes: 'P2.3: deterministic advance id from company+rider+Idempotency-Key; offer expires after offerTtlSeconds; amount defaults to max eligible and is capped by eligibility config; no consent needed to view offer; no provider/ledger side effects.',
  },
  {
    method: 'GET', path: `${RIDER}/advances/{advanceId}`, tag: 'rides-advances', auth: 'riderBearer',
    operationId: 'ridesRiderAdvancesGet', summary: 'Get one pilot advance with consent snapshot, installments, repayments and ledger reconciliation status',
    responseDto: 'RideAdvanceDto', successStatus: 200, idempotency: 'none',
    featureFlag: 'RIDES_RIDER_ADVANCES_ENABLED',
    notes: 'P2.3: tenant/rider scoped from rider JWT; lazy expiry marks stale offers expired; ledgerReconciled compares append-only advance entries (advance_disbursement/payout/advance_repayment) with schedule state.',
  },
  {
    method: 'POST', path: `${RIDER}/advances/{advanceId}/accept`, tag: 'rides-advances', auth: 'riderBearer',
    operationId: 'ridesRiderAdvancesAccept', summary: 'Accept a pilot advance offer with explicit consent, lender disbursement and repayment schedule activation',
    requestDto: 'RideAdvanceAcceptRequestDto', responseDto: 'RideAdvanceDto',
    successStatus: 200, idempotency: 'required', featureFlag: 'RIDES_RIDER_ADVANCES_ENABLED',
    notes: 'P2.3: consentGranted must be literal true (400 RIDE_ADVANCE_CONSENT_REQUIRED) and disclosure version must match current; atomic claim lock prevents double disbursement; provider fail-closed 503 RIDE_ADVANCE_PROVIDER_UNAVAILABLE with no state change; payout_deduction or upi_mandate rail; disbursement ledger pair nets to zero payable; schedule built on acceptance.',
  },
  {
    method: 'POST', path: `${RIDER}/advances/{advanceId}/repay`, tag: 'rides-advances', auth: 'riderBearer',
    operationId: 'ridesRiderAdvancesRepay', summary: 'Repay the next or a specific advance installment via payout deduction or UPI mandate',
    requestDto: 'RideAdvanceRepayRequestDto', responseDto: 'RideAdvanceDto',
    successStatus: 200, idempotency: 'required', featureFlag: 'RIDES_RIDER_ADVANCES_ENABLED',
    notes: 'P2.3: payout_deduction debits settled payable via append-only advance_repayment entry (422 RIDE_ADVANCE_INSUFFICIENT_BALANCE if payable insufficient); upi_mandate calls partner collection and records advance_repayment + neutral adjustment; per-installment ledger idempotency; full repayment sets status repaid and reconciles to ledger.',
  },
  {
    method: 'GET', path: `${RIDER}/referrals`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderReferralsGet', summary: 'Get my pilot referral code, share payload, invited counts and event statuses (lazy qualification)',
    responseDto: 'RideReferralSummaryDto',
    successStatus: 200, idempotency: 'none', featureFlag: 'RIDES_REFERRALS_ENABLED',
    notes: 'P1.2: code auto-created per pilot; pending events evaluate qualification on read (pilot referee: N trips within X days from config); rewards credit exactly once.',
  },
  {
    method: 'POST', path: `${RIDER}/referrals/apply`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderReferralsApply', summary: 'Apply a referrer code as a new pilot (joining bonus pending qualification)',
    requestDto: 'RideReferralApplyRequestDto', responseDto: 'RideReferralEventDto',
    successStatus: 201, idempotency: 'required', featureFlag: 'RIDES_REFERRALS_ENABLED',
    notes: 'P1.2: blocks self-referral, duplicate referee/device/phone hashes and referrer monthly cap; device/phone stored only as SHA-256 hashes; duplicate apply returns the existing event.',
  },
  {
    method: 'POST', path: `${RIDER}/referrals/share`, tag: 'rides-rider', auth: 'riderBearer',
    operationId: 'ridesRiderReferralsShare', summary: 'Get pilot referral share payload with wheelhouse-captain://invite deep link',
    responseDto: 'RideReferralShareDto',
    successStatus: 200, idempotency: 'none', featureFlag: 'RIDES_REFERRALS_ENABLED',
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
    operationId: 'ridesAdminPassConfigGet', summary: 'Get resolved Kwiqdo Pass plan config (environment-managed, read-only)',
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
