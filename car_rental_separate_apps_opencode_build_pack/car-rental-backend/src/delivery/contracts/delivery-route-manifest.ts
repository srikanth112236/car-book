import { DELIVERY_API_PREFIX } from './contract-headers';

export type DeliveryHttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export type DeliveryRouteTag =
  | 'delivery-public'
  | 'delivery-customer'
  | 'delivery-rider-auth'
  | 'delivery-rider'
  | 'delivery-admin'
  | 'delivery-seller'
  | 'delivery-webhook';

export type DeliveryRouteAuth = 'public' | 'riderBearer' | 'bearerAuth' | 'webhookSignature' | 'customerBearer';

export interface DeliveryRouteContract {
  method: DeliveryHttpMethod;
  /** Full path including the /api/v1 prefix (webhooks are outside it). */
  path: string;
  tag: DeliveryRouteTag;
  auth: DeliveryRouteAuth;
  operationId: string;
  summary: string;
  requestDto?: string;
  queryDto?: string;
  responseDto: string;
  /** Defaults to application/json; SSE routes use text/event-stream frames. */
  responseContentType?: 'application/json' | 'text/event-stream';
  successStatus: number;
  idempotency?: 'required' | 'optional' | 'none';
  rateLimit?: string;
  featureFlag?: string;
  notes?: string;
}

const PUB = `${DELIVERY_API_PREFIX}/public/marketplace/delivery`;
const PORTAL_AUTH = `${DELIVERY_API_PREFIX}/portal/auth`;
const PORTAL_CUSTOMER = `${DELIVERY_API_PREFIX}/portal/marketplace/delivery`;
const RIDER_AUTH = `${DELIVERY_API_PREFIX}/rider/auth`;
const RIDER = `${DELIVERY_API_PREFIX}/rider`;
const ADMIN_DELIVERY = `${DELIVERY_API_PREFIX}/admin/delivery`;
const ADMIN = `${DELIVERY_API_PREFIX}/admin`;
const SELLER = `${DELIVERY_API_PREFIX}/seller/delivery`;

/**
 * Canonical route contract for the delivery + rider platform (Plan Section 11).
 * Later chunks implement controllers to satisfy this manifest; the contract lint
 * script and specs fail if a route is dropped or loses its idempotency/security
 * metadata.
 */
export const DELIVERY_ROUTES: DeliveryRouteContract[] = [
  // -------------------------------------------------------------------------
  // Public / customer delivery APIs (Section 11.1)
  // -------------------------------------------------------------------------
  {
    method: 'POST', path: `${PUB}/serviceability`, tag: 'delivery-public', auth: 'public',
    operationId: 'deliveryPublicServiceability', summary: 'Check 40 km road serviceability, zones, ETA and vehicle classes',
    requestDto: 'DeliveryServiceabilityRequestDto', responseDto: 'DeliveryServiceabilityResponseDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${PUB}/quote`, tag: 'delivery-public', auth: 'public',
    operationId: 'deliveryPublicQuote', summary: 'Transparent itemized quote with signed 5-minute token',
    requestDto: 'DeliveryQuoteRequestDto', responseDto: 'DeliveryQuoteResponseDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${PUB}/bookings/lookup`, tag: 'delivery-public', auth: 'public',
    operationId: 'deliveryPublicLookup', summary: 'Legacy guest lookup of a delivery booking by reference + phone',
    requestDto: 'DeliveryBookingLookupDto', responseDto: 'DeliveryBookingResponseDto', successStatus: 200, idempotency: 'none',
  },
  // -------------------------------------------------------------------------
  // Customer portal auth + authenticated delivery booking (Phase 2 login-to-book)
  // -------------------------------------------------------------------------
  {
    method: 'POST', path: `${PORTAL_AUTH}/register`, tag: 'delivery-customer', auth: 'public',
    operationId: 'customerAuthRegister', summary: 'Self-serve customer signup (email verification required before login)',
    requestDto: 'CustomerRegisterDto', responseDto: 'CustomerRegisterAckDto', successStatus: 201, idempotency: 'none',
    rateLimit: '10/min',
  },
  {
    method: 'POST', path: `${PORTAL_AUTH}/resend-verification`, tag: 'delivery-customer', auth: 'public',
    operationId: 'customerAuthResendVerification', summary: 'Resend customer email verification link (generic response)',
    requestDto: 'CustomerResendVerificationDto', responseDto: 'CustomerRegisterAckDto', successStatus: 200, idempotency: 'none',
    rateLimit: '5/min',
  },
  {
    method: 'GET', path: `${PORTAL_AUTH}/dev/verification`, tag: 'delivery-customer', auth: 'public',
    operationId: 'customerAuthDevVerification', summary: 'Dev/test-only outbox reader for customer verification email (404 in production)',
    responseDto: 'CustomerDevVerificationDto', successStatus: 200, idempotency: 'none',
    notes: 'Non-production only. Reads the dev outbox row written when no email provider is configured; production always returns 404.',
  },
  {
    method: 'GET', path: `${PORTAL_CUSTOMER}/me`, tag: 'delivery-customer', auth: 'customerBearer',
    operationId: 'deliveryCustomerMe', summary: 'Authenticated customer profile for delivery booking/contact prefill',
    responseDto: 'DeliveryCustomerProfileDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${PORTAL_CUSTOMER}/book`, tag: 'delivery-customer', auth: 'customerBearer',
    operationId: 'deliveryCustomerBook', summary: 'Create a delivery booking linked to the authenticated customer account',
    requestDto: 'DeliveryBookRequestDto', responseDto: 'DeliveryBookingResponseDto', successStatus: 201, idempotency: 'required',
    rateLimit: '20/min',
  },
  {
    method: 'GET', path: `${PORTAL_CUSTOMER}/bookings`, tag: 'delivery-customer', auth: 'customerBearer',
    operationId: 'deliveryCustomerBookingsList', summary: 'List the authenticated customer\u2019s own delivery bookings',
    queryDto: 'PageQueryDto', responseDto: 'DeliveryCustomerBookingListDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${PORTAL_CUSTOMER}/bookings/{id}`, tag: 'delivery-customer', auth: 'customerBearer',
    operationId: 'deliveryCustomerBookingDetail', summary: 'Get one own delivery booking with safe timeline (404 for other customers)',
    responseDto: 'DeliveryCustomerBookingDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${PUB}/bookings/{id}/cancel`, tag: 'delivery-public', auth: 'public',
    operationId: 'deliveryPublicCancel', summary: 'Cancel a booking with policy fee/refund snapshot',
    requestDto: 'DeliveryCancelDto', responseDto: 'DeliveryBookingResponseDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${PUB}/track/{token}`, tag: 'delivery-public', auth: 'public',
    operationId: 'deliveryPublicTrack', summary: 'Track a booking by job-scoped expiring tracking token',
    responseDto: 'DeliveryTrackResponseDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${PUB}/track/{token}/stream`, tag: 'delivery-public', auth: 'public',
    operationId: 'deliveryPublicTrackStream', summary: 'Resume/subscribe to job events via Server-Sent Events (replay from lastSeq)',
    queryDto: 'DeliveryTrackResumeQueryDto', responseDto: 'DeliveryRealtimeEnvelopeDto',
    responseContentType: 'text/event-stream', successStatus: 200, idempotency: 'none',
    notes: 'SSE stream: named realtime:ready event then default data frames carrying DeliveryRealtimeEnvelopeDto JSON; comment heartbeat every 15s.',
  },
  {
    method: 'GET', path: `${PUB}/track/{token}/events`, tag: 'delivery-public', auth: 'public',
    operationId: 'deliveryPublicTrackEvents', summary: 'Poll/resume missed job events from the per-stream sequence buffer after lastSeq',
    queryDto: 'DeliveryTrackResumeQueryDto', responseDto: 'DeliveryTrackPollResponseDto',
    successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${PUB}/bookings/{id}/proof/verify`, tag: 'delivery-public', auth: 'public',
    operationId: 'deliveryPublicProofVerify', summary: 'Verify pickup/drop handover OTP with customer proof context',
    requestDto: 'DeliveryProofVerifyDto', responseDto: 'DeliveryProofVerifyResultDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${PUB}/bookings/{id}/dispute`, tag: 'delivery-public', auth: 'public',
    operationId: 'deliveryPublicDispute', summary: 'Open a dispute with evidence references (tracking token required)',
    requestDto: 'DeliveryDisputeDto', responseDto: 'DeliveryActionAckDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'POST', path: `${PUB}/disputes/{id}/evidence`, tag: 'delivery-public', auth: 'public',
    operationId: 'deliveryPublicDisputeEvidence', summary: 'Upload customer dispute evidence image (tracking token required, private storage)',
    requestDto: 'DisputeEvidenceUploadDto', responseDto: 'DisputeEvidenceDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'POST', path: `${PUB}/bookings/{id}/rate`, tag: 'delivery-public', auth: 'public',
    operationId: 'deliveryPublicRate', summary: 'Rate a completed delivery',
    requestDto: 'DeliveryRateDto', responseDto: 'DeliveryActionAckDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'POST', path: `${PUB}/bookings/{id}/cod/upi-confirm`, tag: 'delivery-public', auth: 'public',
    operationId: 'deliveryPublicCodUpiConfirm', summary: 'Confirm COD UPI QR fallback payment (DELIVERY_COD_ENABLED)',
    requestDto: 'CodUpiConfirmDto', responseDto: 'DeliveryActionAckDto', successStatus: 200, idempotency: 'required', featureFlag: 'DELIVERY_COD_ENABLED',
  },

  // -------------------------------------------------------------------------
  // Rider auth namespace (Section 11.2) - separate cookies/tokens from staff
  // -------------------------------------------------------------------------
  {
    method: 'POST', path: `${RIDER_AUTH}/otp/request`, tag: 'delivery-rider-auth', auth: 'public',
    operationId: 'riderAuthOtpRequest', summary: 'Request rider login OTP on SMS or WhatsApp',
    requestDto: 'RiderOtpRequestDto', responseDto: 'RiderOtpRequestResultDto', successStatus: 200, idempotency: 'none', rateLimit: 'otp-strict',
  },
  {
    method: 'POST', path: `${RIDER_AUTH}/otp/verify`, tag: 'delivery-rider-auth', auth: 'public',
    operationId: 'riderAuthOtpVerify', summary: 'Verify OTP and bind device session; returns rotating refresh token',
    requestDto: 'RiderOtpVerifyDto', responseDto: 'RiderAuthSessionDto', successStatus: 200, idempotency: 'required', rateLimit: 'otp-strict',
  },
  {
    method: 'POST', path: `${RIDER_AUTH}/refresh`, tag: 'delivery-rider-auth', auth: 'public',
    operationId: 'riderAuthRefresh', summary: 'Rotate refresh token for the bound rider device',
    requestDto: 'RiderRefreshDto', responseDto: 'RiderAuthSessionDto', successStatus: 200, idempotency: 'none', rateLimit: 'auth',
  },
  {
    method: 'POST', path: `${RIDER_AUTH}/logout`, tag: 'delivery-rider-auth', auth: 'riderBearer',
    operationId: 'riderAuthLogout', summary: 'Logout current device or all devices',
    requestDto: 'RiderLogoutDto', responseDto: 'DeliveryActionAckDto', successStatus: 200, idempotency: 'none',
  },

  // -------------------------------------------------------------------------
  // Rider profile / docs / vehicles
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: `${RIDER}/me`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderMeGet', summary: 'Get rider profile, onboarding and shift readiness',
    responseDto: 'RiderMeDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'PATCH', path: `${RIDER}/me`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderMeUpdate', summary: 'Update rider profile and emergency contact',
    requestDto: 'RiderProfileUpdateDto', responseDto: 'RiderMeDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/documents`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderDocumentsCreate', summary: 'Submit a KYC / vehicle document reference',
    requestDto: 'RiderDocumentUploadDto', responseDto: 'RiderDocumentDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'GET', path: `${RIDER}/documents`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderDocumentsList', summary: 'List rider documents with masked identifiers',
    responseDto: 'RiderDocumentDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/vehicles`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderVehiclesCreate', summary: 'Register a delivery vehicle with capacity and documents',
    requestDto: 'RiderVehicleCreateDto', responseDto: 'RiderVehicleDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'GET', path: `${RIDER}/vehicles`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderVehiclesList', summary: 'List rider vehicles',
    responseDto: 'RiderVehicleDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'PATCH', path: `${RIDER}/vehicles/{vehicleId}`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderVehiclesUpdate', summary: 'Update vehicle weight/volume capacity (CBM) and details',
    requestDto: 'RiderVehicleUpdateDto', responseDto: 'RiderVehicleDto', successStatus: 200, idempotency: 'required',
  },

  // -------------------------------------------------------------------------
  // Rider availability / location / shift / selfie
  // -------------------------------------------------------------------------
  {
    method: 'POST', path: `${RIDER}/availability/online`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderAvailabilityOnline', summary: 'Go online after all onboarding/plan/shift checklist gates pass',
    requestDto: 'RiderAvailabilityActionDto', responseDto: 'RiderAvailabilityStateDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/availability/offline`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderAvailabilityOffline', summary: 'Go offline (blocked while an active job is in progress)',
    requestDto: 'RiderAvailabilityActionDto', responseDto: 'RiderAvailabilityStateDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/availability/pause`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderAvailabilityPause', summary: 'Pause new offers without dropping an active job',
    requestDto: 'RiderAvailabilityActionDto', responseDto: 'RiderAvailabilityStateDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/location`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderLocationPing', summary: 'Ingest a GPS ping with accuracy/spoof/sequence validation',
    requestDto: 'RiderLocationPingDto', responseDto: 'RiderLocationAckDto', successStatus: 202, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/shift/selfie-verify`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderShiftSelfieVerify', summary: 'Shift-start randomised selfie/liveness check hook',
    requestDto: 'RiderSelfieVerifyDto', responseDto: 'RiderSelfieResultDto', successStatus: 200, idempotency: 'required',
  },

  // -------------------------------------------------------------------------
  // Rider offers / active jobs
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: `${RIDER}/offers`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderOffersList', summary: 'List active job offers with upfront area/km/earnings/payment card',
    responseDto: 'RiderOfferDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/offers/{id}/accept`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderOfferAccept', summary: 'Atomically accept an offer (Redis lock + DB guard + lease issue)',
    responseDto: 'RiderOfferAcceptResultDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/offers/{id}/decline`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderOfferDecline', summary: 'Decline an offer with reason',
    requestDto: 'RiderOfferDeclineDto', responseDto: 'DeliveryActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${RIDER}/jobs/active`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderActiveJobGet', summary: 'Get the single active job and lease state',
    responseDto: 'RiderJobDetailDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/jobs`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobHistoryList', summary: 'List rider delivery job history (newest first)',
    queryDto: 'PageQueryDto', responseDto: 'RiderJobHistoryItemDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/documents/upload`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderDocumentFileUpload', summary: 'Upload a rider KYC document file (multipart)',
    responseDto: 'RiderDocumentFileUploadDto', successStatus: 201, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/dev/kyc-approve`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderDevKycApprove', summary: 'Dev/test-only KYC auto-approval (404 in production)',
    responseDto: 'RiderMeDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/jobs/{id}`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobGet', summary: 'Get rider job detail (lease-scoped)',
    responseDto: 'RiderJobDetailDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/arrived-pickup`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobArrivedPickup', summary: 'Mark arrived at pickup (<=100 m geofence enforced)',
    requestDto: 'RiderArriveDto', responseDto: 'RiderJobActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/pickup-verify`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobPickupVerify', summary: 'Verify pickup OTP and upload parcel/seal photos',
    requestDto: 'RiderPickupVerifyDto', responseDto: 'RiderJobActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/arrived-drop`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobArrivedDrop', summary: 'Mark arrived at drop (<=100 m geofence enforced)',
    requestDto: 'RiderArriveDto', responseDto: 'RiderJobActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/deliver-verify`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobDeliverVerify', summary: 'Verify drop OTP and capture delivery proof',
    requestDto: 'RiderDeliverVerifyDto', responseDto: 'RiderJobActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/otp/resend`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobOtpResend', summary: 'Resend pickup/drop handover OTP to the customer via SMS or WhatsApp (cooldown + max resends)',
    requestDto: 'RiderHandoverOtpResendDto', responseDto: 'DeliveryActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/proof/media`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderProofMediaUpload', summary: 'Upload a watermarked, hashed proof photo or signature for a job stage',
    requestDto: 'ProofMediaUploadDto', responseDto: 'ProofMediaDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'GET', path: `${RIDER}/jobs/{id}/proof/media`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderProofMediaList', summary: 'List proof media for the assigned rider job (role-scoped)',
    queryDto: 'PageQueryDto', responseDto: 'ProofMediaDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/jobs/{id}/proof/media/{mediaId}`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderProofMediaGet', summary: 'Get one proof media item for the assigned rider job (cross-job denied)',
    responseDto: 'ProofMediaDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/cod/confirm`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderCodConfirm', summary: 'Confirm COD collection (cash or UPI QR) with handover OTP',
    requestDto: 'CodCollectDto', responseDto: 'CodCollectionDto', successStatus: 200, idempotency: 'required', featureFlag: 'DELIVERY_COD_ENABLED',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/cod/upi-qr`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderCodUpiQr', summary: 'Create UPI QR fallback payment QR for a COD job',
    responseDto: 'CodUpiQrDto', successStatus: 200, idempotency: 'required', featureFlag: 'DELIVERY_COD_ENABLED',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/fail`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobFail', summary: 'Report job failure (prohibited/oversized/unsafe/breakdown)',
    requestDto: 'RiderFailJobDto', responseDto: 'RiderJobActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/rto`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobRto', summary: 'Start/complete documented return-to-origin flow',
    requestDto: 'RiderRtoDto', responseDto: 'RiderJobActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${RIDER}/jobs/{id}/rto`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobRtoGet', summary: 'Get active/historical RTO or waiting-timer case for an assigned rider job',
    responseDto: 'RtoCaseDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/waiting-timer/start`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderWaitingTimerStart', summary: 'Start customer-unreachable/wrong-address waiting timer with masked call/chat attempts',
    requestDto: 'RiderWaitingTimerStartDto', responseDto: 'RtoActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/waiting-timer/attempts`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderWaitingTimerAttempts', summary: 'Append masked call/chat attempts to an active waiting timer',
    requestDto: 'RiderWaitingTimerAttemptsDto', responseDto: 'RtoActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/waiting-timer/expire`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderWaitingTimerExpire', summary: 'Expire a due waiting timer into no-show (pickup) or RTO with return OTP (drop)',
    requestDto: 'RiderWaitingTimerExpireDto', responseDto: 'RtoActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/rto/otp/resend`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderRtoOtpResend', summary: 'Resend RTO return OTP to the customer via SMS/WhatsApp (cooldown, hash-only)',
    requestDto: 'RiderRtoOtpResendDto', responseDto: 'RtoActionAckDto', successStatus: 200, idempotency: 'required',
  },

  // -------------------------------------------------------------------------
  // Rider safety / inbox / devices
  // -------------------------------------------------------------------------
  {
    method: 'POST', path: `${RIDER}/sos`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderSos', summary: 'Raise SOS with live location alert and evidence record',
    requestDto: 'RiderSosDto', responseDto: 'DeliveryActionAckDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'GET', path: `${RIDER}/notifications`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderNotificationsList', summary: 'List rider in-app notifications (dedupe/ordering aware)',
    queryDto: 'PageQueryDto', responseDto: 'RiderNotificationDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/notifications/read-all`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderNotificationsReadAll', summary: 'Mark all rider in-app notifications read',
    responseDto: 'DeliveryActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/notifications/{id}/read`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderNotificationRead', summary: 'Mark one rider in-app notification read',
    responseDto: 'DeliveryActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/devices`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderDevicesRegister', summary: 'Bind a device and push subscription token to the rider',
    requestDto: 'RiderDeviceRegisterDto', responseDto: 'DeliveryActionAckDto', successStatus: 201, idempotency: 'required',
  },

  // -------------------------------------------------------------------------
  // Rider subscriptions / earnings
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: `${RIDER}/subscription/plans`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderSubPlansList', summary: 'List available Daily/Weekly/Monthly rider plans',
    responseDto: 'RiderPlanDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/subscription/plans/{code}/purchase`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderSubPurchase', summary: 'Purchase/renew a plan; starts rolling duration from activation',
    requestDto: 'RiderPlanPurchaseDto', responseDto: 'RiderSubscriptionDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'GET', path: `${RIDER}/subscription/current`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderSubCurrent', summary: 'Get current subscription, expiry and fair-use usage',
    responseDto: 'RiderSubscriptionDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/subscription/cancel`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderSubCancel', summary: 'Cancel auto-renew / plan at period end',
    requestDto: 'RiderSubscriptionCancelDto', responseDto: 'RiderSubscriptionDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${RIDER}/subscription/invoices`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderSubInvoices', summary: 'List rider plan invoices',
    queryDto: 'PageQueryDto', responseDto: 'RiderInvoiceDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/earnings/summary`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderEarningsSummary', summary: 'Today/week/month earnings, jobs, rating, plan and doc reminders',
    responseDto: 'RiderEarningsSummaryDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/milestones`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderMilestonesGet', summary: 'Real rider milestone progress and achieved badges from actual delivery counters',
    responseDto: 'RiderMilestonesDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/rewards`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderRewardsGet', summary: 'Pilot rewards snapshot: commission slab, rule progress, next targets, free days, recent grants and totals',
    responseDto: 'RiderRewardsSnapshotDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/rewards/history`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderRewardsHistoryList', summary: 'Paginated pilot reward grant history (bonuses and free-day credits)',
    queryDto: 'PageQueryDto', responseDto: 'RewardGrantListDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/rewards/free-days`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderRewardsFreeDaysGet', summary: 'Commission-free day credit wallet, active day, history and total savings',
    responseDto: 'FreeDayWalletDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/rewards/free-day/activate`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderRewardsFreeDayActivate', summary: 'Activate one commission-free day credit for today IST (same-day retro refunds)',
    responseDto: 'FreeDayActivationResultDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${RIDER}/commission/current`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderCommissionCurrentGet', summary: 'Today IST qualifying trip count, current slab/rate, next threshold and free-day state',
    responseDto: 'RiderCommissionCurrentDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/incentives`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderIncentivesList', summary: 'List real admin-credited incentive ledger entries for the rider (paginated)',
    queryDto: 'PageQueryDto', responseDto: 'RiderLedgerEntryDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/ledger`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderLedgerList', summary: 'List append-only rider ledger entries',
    queryDto: 'PageQueryDto', responseDto: 'RiderLedgerEntryDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/payouts`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderPayoutsList', summary: 'List rider payouts and batch references',
    queryDto: 'PageQueryDto', responseDto: 'RiderPayoutDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${RIDER}/penalties`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderPenaltiesList', summary: 'List rider penalties and appeal status',
    queryDto: 'PageQueryDto', responseDto: 'RiderPenaltyDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/penalties/{id}/appeal`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderPenaltyAppeal', summary: 'File an appeal against an applied rider penalty',
    requestDto: 'RiderPenaltyAppealDto', responseDto: 'RiderPenaltyDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/dispute/evidence`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobDisputeEvidence', summary: 'Upload assigned-rider dispute evidence image for the job dispute (private storage)',
    requestDto: 'DisputeEvidenceUploadDto', responseDto: 'DisputeEvidenceDto', successStatus: 201, idempotency: 'required',
  },

  // -------------------------------------------------------------------------
  // Rider masked chat / call session
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: `${RIDER}/jobs/{id}/chat`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobChatGet', summary: 'Get masked job chat thread',
    responseDto: 'RiderChatThreadDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/chat`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobChatSend', summary: 'Send masked in-app chat message',
    requestDto: 'RiderChatMessageDto', responseDto: 'RiderChatMessageDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'POST', path: `${RIDER}/jobs/{id}/call-session`, tag: 'delivery-rider', auth: 'riderBearer',
    operationId: 'riderJobCallSession', summary: 'Create a masked call session (number never exposed)',
    requestDto: 'RiderCallSessionDto', responseDto: 'RiderCallSessionResultDto', successStatus: 201, idempotency: 'required',
  },

  // -------------------------------------------------------------------------
  // Admin delivery / ops APIs (Section 11.3)
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/zones`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryZonesList', summary: 'List service zones',
    responseDto: 'ServiceZoneDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN_DELIVERY}/zones`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryZonesCreate', summary: 'Create a service zone (<=40 km, pincodes, polygon, classes)',
    requestDto: 'ServiceZoneCreateDto', responseDto: 'ServiceZoneDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/zones/{id}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryZonesGet', summary: 'Get a service zone',
    responseDto: 'ServiceZoneDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'PATCH', path: `${ADMIN_DELIVERY}/zones/{id}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryZonesUpdate', summary: 'Update a service zone',
    requestDto: 'ServiceZoneUpdateDto', responseDto: 'ServiceZoneDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/pricing-rules`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryPricingRulesList', summary: 'List delivery pricing rules',
    queryDto: 'AdminListQueryDto', responseDto: 'DeliveryPricingRuleDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN_DELIVERY}/pricing-rules`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryPricingRulesCreate', summary: 'Create a delivery pricing rule',
    requestDto: 'DeliveryPricingRuleUpsertDto', responseDto: 'DeliveryPricingRuleDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'PATCH', path: `${ADMIN_DELIVERY}/pricing-rules/{id}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryPricingRulesUpdate', summary: 'Update a delivery pricing rule',
    requestDto: 'DeliveryPricingRuleUpsertDto', responseDto: 'DeliveryPricingRuleDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/slots`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliverySlotsList', summary: 'List delivery slots and capacity',
    queryDto: 'AdminListQueryDto', responseDto: 'DeliverySlotDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN_DELIVERY}/slots`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliverySlotsCreate', summary: 'Create a delivery slot capacity row',
    requestDto: 'DeliverySlotCreateDto', responseDto: 'DeliverySlotDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'PATCH', path: `${ADMIN_DELIVERY}/slots/{id}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliverySlotsUpdate', summary: 'Update slot capacity / cutoff',
    requestDto: 'DeliverySlotCreateDto', responseDto: 'DeliverySlotDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/jobs`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryJobsList', summary: 'List delivery jobs with filters',
    queryDto: 'AdminListQueryDto', responseDto: 'DeliveryJobSummaryDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/jobs/{id}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryJobsGet', summary: 'Job detail with timeline, assignments, offers and proof',
    responseDto: 'DeliveryJobDetailDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN_DELIVERY}/jobs/{id}/reassign`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryJobsReassign', summary: 'Manual reassign with lease revoke, reason and audit',
    requestDto: 'ReassignJobDto', responseDto: 'DeliveryJobDetailDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/jobs/{id}/candidates`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryJobCandidates', summary: 'Preview eligible/excluded dispatch candidates for manual reassign or redispatch',
    queryDto: 'DeliveryCandidatesQueryDto', responseDto: 'DeliveryCandidateListDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN_DELIVERY}/jobs/{id}/redispatch`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryJobRedispatch', summary: 'Admin candidate re-dispatch controls with exclusion/reset wave/reason/audit',
    requestDto: 'RedispatchJobDto', responseDto: 'DeliveryRedispatchResultDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/ops/live`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryOpsLive', summary: 'Live ops board: riders, pending jobs, SLA timers, stale GPS alerts',
    responseDto: 'DeliveryOpsLiveDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/observability`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryObservability', summary: 'Delivery observability dashboard: SLOs, alerts, metrics, traces, queue/ledger health, runbooks',
    responseDto: 'DeliveryObservabilityDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/fraud/blacklist`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryFraudBlacklistList', summary: 'List tenant fraud blacklist entries (masked identifiers)',
    queryDto: 'FraudBlacklistListQueryDto', responseDto: 'FraudBlacklistEntryDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN_DELIVERY}/fraud/blacklist`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryFraudBlacklistCreate', summary: 'Add/reactivate a tenant fraud blacklist entry (HMAC hash + mask, never raw)',
    requestDto: 'FraudBlacklistCreateDto', responseDto: 'FraudBlacklistEntryDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'POST', path: `${ADMIN_DELIVERY}/fraud/blacklist/{id}/revoke`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryFraudBlacklistRevoke', summary: 'Revoke a tenant fraud blacklist entry with audit reason',
    requestDto: 'FraudBlacklistRevokeDto', responseDto: 'FraudBlacklistEntryDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/fraud/events`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryFraudEventsList', summary: 'List tenant fraud/risk events with risk flags and masked metadata',
    queryDto: 'FraudEventListQueryDto', responseDto: 'FraudRiskEventDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/disputes`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryDisputesList', summary: 'List delivery disputes with SLA deadlines',
    queryDto: 'AdminListQueryDto', responseDto: 'DeliveryDisputeViewDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/disputes/{id}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryDisputesGet', summary: 'Get delivery dispute detail with evidence, SLA timer and resolution/refund/reserve quote',
    responseDto: 'DeliveryDisputeViewDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'PATCH', path: `${ADMIN_DELIVERY}/disputes/{id}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryDisputesResolve', summary: 'Resolve a dispute with refund/reserve/penalty decision',
    requestDto: 'ResolveDisputeDto', responseDto: 'DeliveryDisputeViewDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${ADMIN_DELIVERY}/disputes/{id}/evidence`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryDisputesEvidence', summary: 'Upload admin/support dispute evidence image (private storage)',
    requestDto: 'DisputeEvidenceUploadDto', responseDto: 'DisputeEvidenceDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/jobs/{id}/proof/media`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryProofMediaList', summary: 'List proof media for a tenant delivery job (role-scoped)',
    queryDto: 'PageQueryDto', responseDto: 'ProofMediaDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/jobs/{id}/proof/media/{mediaId}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryProofMediaGet', summary: 'Get one proof media item for a tenant delivery job',
    responseDto: 'ProofMediaDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN_DELIVERY}/proof-media/cleanup`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryProofMediaCleanup', summary: 'Purge orphaned proof media files after orphan TTL (legal hold respected)',
    requestDto: 'ProofMediaCleanupDto', responseDto: 'ProofMediaCleanupResultDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/rto`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryRtoList', summary: 'List RTO/no-show cases',
    queryDto: 'AdminListQueryDto', responseDto: 'RtoCaseDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/rto/{id}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryRtoGet', summary: 'Get RTO/no-show case detail with attempts, proof, fare/refund quote and return OTP state',
    responseDto: 'RtoCaseDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN_DELIVERY}/rto/{id}/override`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryRtoOverride', summary: 'Apply audited admin override to an RTO/no-show/waiting-timer case',
    requestDto: 'AdminRtoOverrideDto', responseDto: 'RtoActionAckDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/cod/collections`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryCodCollectionsList', summary: 'List COD collection ledger rows (DELIVERY_COD_ENABLED)',
    queryDto: 'AdminListQueryDto', responseDto: 'CodCollectionDto[]', successStatus: 200, idempotency: 'none', featureFlag: 'DELIVERY_COD_ENABLED',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/cod/variance`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryCodVarianceReport', summary: 'COD collection/remittance reconciliation variance report',
    queryDto: 'AdminListQueryDto', responseDto: 'CodVarianceReportDto', successStatus: 200, idempotency: 'none', featureFlag: 'DELIVERY_COD_ENABLED',
  },
  {
    method: 'GET', path: `${ADMIN_DELIVERY}/cod/remittance`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryCodRemittanceList', summary: 'List COD remittance batches and variances (DELIVERY_COD_ENABLED)',
    queryDto: 'AdminListQueryDto', responseDto: 'CodRemittanceDto[]', successStatus: 200, idempotency: 'none', featureFlag: 'DELIVERY_COD_ENABLED',
  },
  {
    method: 'POST', path: `${ADMIN_DELIVERY}/cod/remittance`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminDeliveryCodRemittanceCreate', summary: 'Record a COD remittance batch reconciled against the collection ledger',
    requestDto: 'CodRemittanceCreateDto', responseDto: 'CodRemittanceDto', successStatus: 201, idempotency: 'required', featureFlag: 'DELIVERY_COD_ENABLED',
  },

  // -------------------------------------------------------------------------
  // Admin riders / plans / payouts
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: `${ADMIN}/riders`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRidersList', summary: 'List riders (masked PII)',
    queryDto: 'AdminListQueryDto', responseDto: 'AdminRiderSummaryDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN}/riders/{id}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRidersGet', summary: 'Rider detail: KYC/docs/vehicles/subscription/devices/penalties',
    responseDto: 'AdminRiderDetailDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN}/riders/{id}/verify`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRidersVerify', summary: 'Approve/reject/request-more-info rider KYC',
    requestDto: 'VerifyRiderDto', responseDto: 'AdminRiderDetailDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${ADMIN}/riders/{id}/suspend`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRidersSuspend', summary: 'Suspend or reinstate a rider with audit reason',
    requestDto: 'SuspendRiderDto', responseDto: 'AdminRiderDetailDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN}/riders/{id}/subscriptions`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRiderSubscriptionsList', summary: 'List a rider subscription history',
    responseDto: 'RiderSubscriptionDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN}/riders/{id}/penalties`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRiderPenaltiesList', summary: 'List rider penalties and appeal status',
    responseDto: 'RiderPenaltyDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN}/riders/{id}/penalties`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRiderPenaltiesCreate', summary: 'Create a rider penalty via ledger reversal (never a direct edit)',
    requestDto: 'RiderPenaltyCreateDto', responseDto: 'RiderPenaltyDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'POST', path: `${ADMIN}/riders/{id}/penalties/{penaltyId}/resolve`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRiderPenaltyResolve', summary: 'Resolve a rider penalty appeal (uphold or waive via reversal)',
    requestDto: 'RiderPenaltyResolveDto', responseDto: 'RiderPenaltyDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${ADMIN}/riders/{id}/incentives`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRiderIncentivesCreate', summary: 'Credit a zone/streak/peak incentive via append-only ledger',
    requestDto: 'RiderIncentiveCreateDto', responseDto: 'RiderLedgerEntryDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN}/rider-plans`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRiderPlansList', summary: 'List Daily/Weekly/Monthly rider plans',
    responseDto: 'RiderPlanDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN}/rider-plans`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRiderPlansCreate', summary: 'Create a rider plan (duration, GST, quota, commission, priority weight)',
    requestDto: 'RiderPlanUpsertDto', responseDto: 'RiderPlanDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'PATCH', path: `${ADMIN}/rider-plans/{id}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRiderPlansUpdate', summary: 'Update a rider plan',
    requestDto: 'RiderPlanUpsertDto', responseDto: 'RiderPlanDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN}/rider-payouts`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRiderPayoutsList', summary: 'List rider payout batches',
    queryDto: 'AdminListQueryDto', responseDto: 'RiderPayoutBatchDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN}/rider-payouts`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRiderPayoutsCreate', summary: 'Create a rider payout batch for a period',
    requestDto: 'RiderPayoutBatchCreateDto', responseDto: 'RiderPayoutBatchDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN}/rider-payouts/reconciliation`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRiderPayoutsReconciliation', summary: 'Reconcile payout batches against append-only ledger entries',
    queryDto: 'AdminListQueryDto', responseDto: 'RiderPayoutReconciliationDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN}/rider-payouts/{id}/csv`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRiderPayoutsCsv', summary: 'Export a rider payout batch as CSV',
    responseDto: 'RiderPayoutCsvDto', successStatus: 200, idempotency: 'none',
  },

  // -------------------------------------------------------------------------
  // Rewards program configuration (Phase 1: captain slabs + rules + cashback)
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: `${ADMIN}/rewards/programs`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRewardsProgramsList', summary: 'List reward programs for the tenant',
    responseDto: 'RewardProgramDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN}/rewards/programs`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRewardsProgramsCreate', summary: 'Create a reward program',
    requestDto: 'RewardProgramUpsertDto', responseDto: 'RewardProgramDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'PATCH', path: `${ADMIN}/rewards/programs/{id}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRewardsProgramsUpdate', summary: 'Update reward program status, schedule and budget cap',
    requestDto: 'RewardProgramUpsertDto', responseDto: 'RewardProgramDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN}/rewards/programs/{id}/rules`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRewardsRulesList', summary: 'List captain/customer reward rules for a program',
    responseDto: 'RewardRuleDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN}/rewards/programs/{id}/rules`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRewardsRulesCreate', summary: 'Create a reward rule',
    requestDto: 'RewardRuleUpsertDto', responseDto: 'RewardRuleDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'PATCH', path: `${ADMIN}/rewards/programs/{id}/rules/{ruleId}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRewardsRulesUpdate', summary: 'Update a reward rule',
    requestDto: 'RewardRuleUpsertDto', responseDto: 'RewardRuleDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'GET', path: `${ADMIN}/rewards/commission-slabs`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRewardsCommissionSlabsList', summary: 'List versioned commission slab configs for the tenant',
    responseDto: 'CommissionSlabConfigDto[]', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN}/rewards/commission-slabs`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRewardsCommissionSlabsPublish', summary: 'Publish a new versioned commission slab config',
    requestDto: 'CommissionSlabConfigCreateDto', responseDto: 'CommissionSlabConfigDto', successStatus: 201, idempotency: 'required',
  },
  {
    method: 'PATCH', path: `${ADMIN}/rewards/commission-slabs/{id}`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRewardsCommissionSlabsUpdate', summary: 'Update commission slab config status/effectiveTo/notes',
    requestDto: 'CommissionSlabConfigPatchDto', responseDto: 'CommissionSlabConfigDto', successStatus: 200, idempotency: 'required',
  },
  {
    method: 'POST', path: `${ADMIN}/rewards/simulate`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRewardsSimulate', summary: 'Simulate pilot rewards or customer cashback for sample metrics',
    requestDto: 'RewardSimulateDto', responseDto: 'RewardSimulationDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN}/rewards/budget`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRewardsBudgetGet', summary: 'Monthly reward budget usage for the tenant',
    queryDto: 'RewardBudgetQueryDto', responseDto: 'RewardBudgetDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'GET', path: `${ADMIN}/rewards/grants`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRewardsGrantsList', summary: 'List reward grants for the tenant',
    queryDto: 'RewardGrantsQueryDto', responseDto: 'RewardGrantListDto', successStatus: 200, idempotency: 'none',
  },
  {
    method: 'POST', path: `${ADMIN}/rewards/grants/{id}/revoke`, tag: 'delivery-admin', auth: 'bearerAuth',
    operationId: 'adminRewardsGrantRevoke', summary: 'Revoke a pending/credited/issued reward grant with audit reason',
    requestDto: 'RewardRevokeGrantDto', responseDto: 'RewardGrantDto', successStatus: 200, idempotency: 'required',
  },

  // -------------------------------------------------------------------------
  // Seller delivery jobs (seller-owned fleet participation)
  // -------------------------------------------------------------------------
  {
    method: 'GET', path: `${SELLER}/jobs`, tag: 'delivery-seller', auth: 'bearerAuth',
    operationId: 'sellerDeliveryJobsList', summary: 'List delivery jobs for the seller-owned fleet',
    queryDto: 'AdminListQueryDto', responseDto: 'DeliveryJobSummaryDto[]', successStatus: 200, idempotency: 'none',
  },

  // -------------------------------------------------------------------------
  // Webhooks (HMAC signature + timestamp + event-id replay protection)
  // -------------------------------------------------------------------------
  {
    method: 'POST', path: '/webhook/delivery/payment', tag: 'delivery-webhook', auth: 'webhookSignature',
    operationId: 'webhookDeliveryPayment', summary: 'Signed payment/subscription webhook (idempotent replay protection)',
    responseDto: 'WebhookAckDto', successStatus: 200, idempotency: 'none', rateLimit: 'webhook',
  },
  {
    method: 'POST', path: '/webhook/delivery/kyc', tag: 'delivery-webhook', auth: 'webhookSignature',
    operationId: 'webhookDeliveryKyc', summary: 'Signed KYC verification result webhook',
    responseDto: 'WebhookAckDto', successStatus: 200, idempotency: 'none', rateLimit: 'webhook',
  },
];
