import { LatLng } from './geo.util';

export type OtpChannel = 'sms' | 'whatsapp';
export type PushTransportKind = 'webpush' | 'fcm' | 'apns';

export interface RouteRequest {
  origin: LatLng;
  destination: LatLng;
}

export interface RouteResult {
  distanceKm: number;
  durationMin: number;
  /** True only for dev/approximate adapters; production routing must be exact road distance (D2). */
  approximate: boolean;
  source: string;
  provider: string;
  /** Optional route geometry for map rendering/snapping (Chunk 4.4). */
  polyline?: LatLng[];
}

export interface RoutingProvider {
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  route(input: RouteRequest): Promise<RouteResult>;
}

export interface SendOtpInput {
  phone: string;
  code: string;
  channel: OtpChannel;
  purpose: string;
}

export interface SendOtpResult {
  delivered: boolean;
  provider: string;
  channel: OtpChannel;
  messageId: string;
  devMode: boolean;
  /** Dev adapter only: fixture code so local flows work without an SMS provider. */
  fixtureCode?: string;
}

export interface OtpProvider {
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  sendOtp(input: SendOtpInput): Promise<SendOtpResult>;
}

export interface PushMessageInput {
  endpoint: string;
  title: string;
  body?: string;
  event: string;
  notificationId: string;
  eventSeq?: number;
  /** Transport selected from the bound device platform (pwa/android/ios). */
  transport?: PushTransportKind;
  data?: Record<string, string>;
}

export interface PushMessageResult {
  delivered: boolean;
  provider: string;
  messageId: string;
  devMode: boolean;
  invalidToken?: boolean;
  transport?: PushTransportKind;
}

export interface PushProvider {
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  send(input: PushMessageInput): Promise<PushMessageResult>;
}

/**
 * Per-transport push provider interfaces (Chunk 4.5): Web Push, FCM and APNs
 * share one contract so the delivery notification dispatcher can route by
 * bound device platform while production stays fail-closed until Track 8.4.
 */
export interface PushTransportInput {
  token: string;
  title: string;
  body?: string;
  event: string;
  notificationId: string;
  eventSeq?: number;
  priority?: 'normal' | 'high' | 'critical';
  ttlSec?: number;
  sound?: boolean;
  dataOnly?: boolean;
  data?: Record<string, string>;
}

export interface PushTransportResult {
  delivered: boolean;
  transport: PushTransportKind;
  provider: string;
  messageId: string;
  devMode: boolean;
  invalidToken?: boolean;
}

export interface PushTransport {
  readonly kind: PushTransportKind;
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  send(input: PushTransportInput): Promise<PushTransportResult>;
}

export interface CreatePaymentOrderInput {
  amountPaise: number;
  currency: 'INR';
  receipt: string;
  notes?: Record<string, string>;
  idempotencyKey?: string;
}

export interface CreatePaymentOrderResult {
  orderId: string;
  amountPaise: number;
  currency: string;
  provider: string;
  devMode: boolean;
}

export interface VerifyWebhookInput {
  rawBody: string | Buffer;
  signature?: string;
  timestamp?: string;
  eventId?: string;
}

export interface VerifyWebhookResult {
  valid: boolean;
  eventId?: string;
  type?: string;
  reason?: string;
}

export interface RefundPaymentInput {
  paymentReference: string;
  amountPaise: number;
  currency: 'INR';
  receipt?: string;
  notes?: Record<string, string>;
  idempotencyKey?: string;
}

export interface RefundPaymentResult {
  refundId: string;
  paymentReference: string;
  amountPaise: number;
  currency: string;
  provider: string;
  status: 'processed' | 'pending' | 'failed';
  live: boolean;
  devMode: boolean;
  disclosure: string;
}

export interface CreateSubscriptionInput {
  amountPaise: number;
  currency: 'INR';
  planName: string;
  planDescription?: string;
  totalCount: number;
  notes?: Record<string, string>;
  idempotencyKey?: string;
}

export interface CreateSubscriptionResult {
  subscriptionId: string;
  shortUrl?: string;
  status: string;
  provider: string;
  devMode: boolean;
}

export interface CancelSubscriptionResult {
  subscriptionId: string;
  status: string;
}

export interface PaymentProvider {
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  createOrder(input: CreatePaymentOrderInput): Promise<CreatePaymentOrderResult>;
  verifyWebhook(input: VerifyWebhookInput): Promise<VerifyWebhookResult>;
  createRefund(input: RefundPaymentInput): Promise<RefundPaymentResult>;
  /** Optional subscription/mandate capability (P1.5 Pass UPI autopay; Razorpay adapter). */
  createSubscription?(input: CreateSubscriptionInput): Promise<CreateSubscriptionResult>;
  cancelSubscription?(subscriptionId: string): Promise<CancelSubscriptionResult>;
}

export interface VerifyDocumentInput {
  riderId: string;
  documentType: string;
  /** Raw number is only accepted at submission time; rechecks rely on providerReference/fileRef. */
  documentNumber: string;
  documentRef?: string;
  providerReference?: string;
}

export interface VerifyDocumentResult {
  status: 'verified' | 'rejected' | 'manual_review';
  provider: string;
  reasonCode?: string;
  checkedAt: string;
  devMode: boolean;
  manualReview?: boolean;
  /** Opaque provider-side reference for later rechecks (never a raw document number). */
  providerReference?: string;
}

export interface VerifySelfieInput {
  riderId: string;
  selfieReference: string;
  challengeNonce: string;
  deviceId?: string;
}

export interface VerifySelfieResult {
  verified: boolean;
  status: 'verified' | 'rejected' | 'manual_review';
  provider: string;
  reasonCode?: string;
  checkedAt: string;
  devMode: boolean;
  manualReview?: boolean;
  providerReference?: string;
}

export interface KycProvider {
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  verifyDocument(input: VerifyDocumentInput): Promise<VerifyDocumentResult>;
  verifySelfie(input: VerifySelfieInput): Promise<VerifySelfieResult>;
  verifyWebhook(input: VerifyWebhookInput): Promise<VerifyWebhookResult>;
}

export interface MapTileConfig {
  provider: string;
  styleUrl: string | null;
  /** Raster/vector tile URL template when the provider is tile-based (e.g. OSM). */
  tileUrl?: string;
  attribution: string;
  offlinePlaceholder: boolean;
  devMode: boolean;
}

export interface MapTileProvider {
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  config(): MapTileConfig;
}

export interface GeocodeInput {
  query: string;
  limit?: number;
  proximity?: LatLng;
}

export interface GeocodeResultItem {
  lat: number;
  lng: number;
  label: string;
  confidence?: number;
  source: string;
  approximate: boolean;
}

export interface GeocodeResult {
  provider: string;
  live: boolean;
  devMode: boolean;
  results: GeocodeResultItem[];
}

export interface GeocodingProvider {
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  geocode(input: GeocodeInput): Promise<GeocodeResult>;
}
