import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import {
  RIDES_HEADERS,
} from '../contracts/ride-contract-headers';

/**
 * Local Rides payment webhook rules (Phase 4.3).
 *
 * Pure verification/normalization helpers:
 *  - raw-body HMAC verification for Razorpay (`X-Razorpay-Signature`) and the
 *    internal/dev timestamped HMAC (`X-Rides-Signature` over
 *    `${X-Rides-Timestamp}.${rawBody}`, +/- tolerance);
 *  - provider-agnostic normalization of flat dev payloads and Razorpay nested
 *    entities (`payload.payment.entity`, `payload.order.entity`,
 *    `payload.refund.entity`);
 *  - retry/DLQ policy clamping for the persistent webhook queue.
 *
 * Signatures are always verified over the exact raw bytes before JSON parsing;
 * secrets are never logged or returned.
 */

export const RIDE_WEBHOOK_DEFAULT_TOLERANCE_SEC = 300;
export const RIDE_WEBHOOK_MIN_TOLERANCE_SEC = 30;
export const RIDE_WEBHOOK_MAX_TOLERANCE_SEC = 3600;
export const RIDE_WEBHOOK_DEFAULT_MAX_ATTEMPTS = 5;
export const RIDE_WEBHOOK_MIN_MAX_ATTEMPTS = 1;
export const RIDE_WEBHOOK_MAX_MAX_ATTEMPTS = 10;
export const RIDE_WEBHOOK_DEFAULT_RETRY_BASE_MS = 2000;
export const RIDE_WEBHOOK_MIN_RETRY_BASE_MS = 100;
export const RIDE_WEBHOOK_MAX_RETRY_BASE_MS = 60000;
export const RIDE_WEBHOOK_DEFAULT_DEFER_MS = 2000;
export const RIDE_WEBHOOK_MIN_DEFER_MS = 100;
export const RIDE_WEBHOOK_MAX_DEFER_MS = 60000;
export const RIDE_WEBHOOK_DEFAULT_LOCK_TIMEOUT_MS = 60000;
export const RIDE_WEBHOOK_MIN_LOCK_TIMEOUT_MS = 5000;
export const RIDE_WEBHOOK_MAX_LOCK_TIMEOUT_MS = 600000;

export const RIDE_WEBHOOK_DEV_SECRET_FALLBACK = 'rides-dev-webhook-secret';
export const RIDE_WEBHOOK_EVENT_STATUSES = [
  'queued',
  'processing',
  'processed',
  'ignored',
  'failed',
  'deferred',
  'dead',
] as const;
export type RideWebhookEventStatus = (typeof RIDE_WEBHOOK_EVENT_STATUSES)[number];

export const RIDE_WEBHOOK_TRANSFER_EVENT_KINDS = [
  'transfer_created',
  'transfer_processing',
  'transfer_processed',
  'transfer_failed',
  'transfer_reversed',
  'transfer_cancelled',
] as const;
export type RideWebhookTransferEventKind = (typeof RIDE_WEBHOOK_TRANSFER_EVENT_KINDS)[number];

export const RIDE_WEBHOOK_EVENT_KINDS = [
  'captured',
  'failed',
  'refunded',
  'autopay_authorized',
  'autopay_charged',
  'autopay_failed',
  'autopay_cancelled',
  'autopay_revoked',
  'ignored',
  ...RIDE_WEBHOOK_TRANSFER_EVENT_KINDS,
] as const;
export type RideWebhookEventKind = (typeof RIDE_WEBHOOK_EVENT_KINDS)[number];

export function isRideWebhookTransferEventKind(value: unknown): value is RideWebhookTransferEventKind {
  return (
    typeof value === 'string' &&
    (RIDE_WEBHOOK_TRANSFER_EVENT_KINDS as readonly string[]).includes(value)
  );
}

export const RIDE_WEBHOOK_CAPTURED_TYPES = new Set([
  'payment.captured',
  'payment.paid',
  'payment.success',
  'order.paid',
  'qr_code.credited',
  'qr_code.paid',
  'payment_captured',
  'payment_success',
]);

export const RIDE_WEBHOOK_FAILED_TYPES = new Set([
  'payment.failed',
  'payment.failure',
  'payment_failed',
  'order.payment_failed',
  'qr_code.failed',
]);

export const RIDE_WEBHOOK_REFUNDED_TYPES = new Set([
  'refund.created',
  'refund.processed',
  'refund.settled',
  'payment.refunded',
  'payment.refund',
  'chargeback.created',
  'chargeback.accepted',
]);

export function classifyRidePaymentWebhookEvent(type: unknown): RideWebhookEventKind {
  const value = String(type ?? '').trim().toLowerCase();
  if (!value) return 'ignored';
  // P1.5: Pass autopay mandate / subscription events are classified before
  // transfer/paid/refund substring rules (`subscription.charged` is an
  // autopay charge, `subscription.cancelled` is not a payment refund).
  if (value.includes('subscription') || value.includes('mandate') || value.includes('autopay')) {
    if (value.includes('cancel')) return 'autopay_cancelled';
    if (value.includes('revoke')) return 'autopay_revoked';
    if (
      value.includes('fail') ||
      value.includes('halt') ||
      value.includes('declin') ||
      value.includes('expire')
    ) {
      return 'autopay_failed';
    }
    if (value.includes('charged') || value.includes('charge')) return 'autopay_charged';
    if (
      value.includes('authenticated') ||
      value.includes('activated') ||
      value.includes('authorized') ||
      value.includes('confirmed') ||
      value.includes('active')
    ) {
      return 'autopay_authorized';
    }
    return 'ignored';
  }
  // Phase 5.3: Route/settlement transfer events must be classified before the
  // payment substring rules (e.g. `transfer.processed` is not a payment
  // capture and `transfer.reversed` is not a customer payment refund).
  if (
    value.includes('transfer') ||
    value.includes('settlement') ||
    value.startsWith('route.')
  ) {
    if (value.includes('cancel')) return 'transfer_cancelled';
    if (
      value.includes('revers') ||
      value.includes('refund') ||
      value.includes('chargeback')
    ) {
      return 'transfer_reversed';
    }
    if (value.includes('fail') || value.includes('reject') || value.includes('declin')) {
      return 'transfer_failed';
    }
    if (
      value.includes('processing') ||
      value.includes('in_transit') ||
      value.includes('initiated') ||
      value.includes('released')
    ) {
      return 'transfer_processing';
    }
    if (
      value.includes('process') ||
      value.includes('settled') ||
      value.includes('settle') ||
      value.includes('paid') ||
      value.includes('complet') ||
      value.includes('success')
    ) {
      return 'transfer_processed';
    }
    if (value.includes('creat') || value.includes('hold') || value.includes('initiat')) {
      return 'transfer_created';
    }
    return 'ignored';
  }
  if (RIDE_WEBHOOK_FAILED_TYPES.has(value) || value.includes('fail')) return 'failed';
  if (
    RIDE_WEBHOOK_REFUNDED_TYPES.has(value) ||
    value.includes('refund') ||
    value.includes('chargeback')
  ) {
    return value.includes('fail') ? 'failed' : 'refunded';
  }
  if (
    RIDE_WEBHOOK_CAPTURED_TYPES.has(value) ||
    value.includes('captured') ||
    value.includes('paid') ||
    value.includes('success') ||
    value.includes('credited')
  ) {
    return 'captured';
  }
  return 'ignored';
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    if (value === undefined || value === null) continue;
    const text = clean(value);
    if (text) return text;
  }
  return '';
}

function objectOf(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {};
}

function isProduction(env: NodeJS.ProcessEnv): boolean {
  return String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function isPlaceholderSecret(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    !value ||
    lower.includes('change-me') ||
    lower.includes('change_me') ||
    lower.includes('placeholder') ||
    lower.includes('replace-with') ||
    lower === 'dev-secret'
  );
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function envInt(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? clampInt(parsed, min, max) : fallback;
}

export function resolveRideWebhookToleranceSeconds(env: NodeJS.ProcessEnv = process.env): number {
  return envInt(
    env,
    'RIDE_WEBHOOK_TOLERANCE_SEC',
    RIDE_WEBHOOK_DEFAULT_TOLERANCE_SEC,
    RIDE_WEBHOOK_MIN_TOLERANCE_SEC,
    RIDE_WEBHOOK_MAX_TOLERANCE_SEC,
  );
}

export interface RideWebhookRetryPolicy {
  maxAttempts: number;
  retryBaseMs: number;
  deferMs: number;
  lockTimeoutMs: number;
}

export function resolveRideWebhookRetryPolicy(env: NodeJS.ProcessEnv = process.env): RideWebhookRetryPolicy {
  return {
    maxAttempts: envInt(
      env,
      'RIDE_WEBHOOK_MAX_ATTEMPTS',
      RIDE_WEBHOOK_DEFAULT_MAX_ATTEMPTS,
      RIDE_WEBHOOK_MIN_MAX_ATTEMPTS,
      RIDE_WEBHOOK_MAX_MAX_ATTEMPTS,
    ),
    retryBaseMs: envInt(
      env,
      'RIDE_WEBHOOK_RETRY_BASE_MS',
      RIDE_WEBHOOK_DEFAULT_RETRY_BASE_MS,
      RIDE_WEBHOOK_MIN_RETRY_BASE_MS,
      RIDE_WEBHOOK_MAX_RETRY_BASE_MS,
    ),
    deferMs: envInt(
      env,
      'RIDE_WEBHOOK_DEFER_MS',
      RIDE_WEBHOOK_DEFAULT_DEFER_MS,
      RIDE_WEBHOOK_MIN_DEFER_MS,
      RIDE_WEBHOOK_MAX_DEFER_MS,
    ),
    lockTimeoutMs: envInt(
      env,
      'RIDE_WEBHOOK_LOCK_TIMEOUT_MS',
      RIDE_WEBHOOK_DEFAULT_LOCK_TIMEOUT_MS,
      RIDE_WEBHOOK_MIN_LOCK_TIMEOUT_MS,
      RIDE_WEBHOOK_MAX_LOCK_TIMEOUT_MS,
    ),
  };
}

export function computeRideWebhookBackoffMs(attempts: number, policy: RideWebhookRetryPolicy): number {
  const exponent = Math.max(0, Math.min(6, Math.trunc(Number(attempts) || 1) - 1));
  return Math.min(300000, policy.retryBaseMs * 2 ** exponent);
}

export function hashRideWebhookRawBody(rawBody: string | Buffer): string {
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  return createHash('sha256').update(body).digest('hex');
}

export type RideWebhookSignatureScheme = 'razorpay' | 'rides_hmac';

export interface RideWebhookSignatureHeaders {
  rawBody: string | Buffer;
  razorpaySignature?: string;
  ridesSignature?: string;
  timestamp?: string;
  eventId?: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RideWebhookSignatureResult {
  ok: boolean;
  scheme?: RideWebhookSignatureScheme;
  eventIdHeader?: string;
  reason?: string;
  configError?: boolean;
  missingEnv?: string[];
  statusCode?: number;
}

function secretCandidates(env: NodeJS.ProcessEnv, scheme: RideWebhookSignatureScheme): string[] {
  const prod = isProduction(env);
  const out: string[] = [];
  const add = (value: string) => {
    const text = clean(value);
    if (!text) return;
    if (prod && isPlaceholderSecret(text)) return;
    if (!out.includes(text)) out.push(text);
  };
  if (scheme === 'rides_hmac') {
    add(env?.RIDES_WEBHOOK_SECRET || '');
    add(env?.RAZORPAY_WEBHOOK_SECRET || '');
  } else {
    add(env?.RAZORPAY_WEBHOOK_SECRET || '');
    add(env?.RIDES_WEBHOOK_SECRET || '');
  }
  if (!prod) {
    add(env?.DELIVERY_DEV_WEBHOOK_SECRET || '');
    add(RIDE_WEBHOOK_DEV_SECRET_FALLBACK);
    add('dev-delivery-webhook-secret');
  }
  return out;
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(String(a || '').toLowerCase(), 'utf8');
  const right = Buffer.from(String(b || '').toLowerCase(), 'utf8');
  if (!left.length || left.length !== right.length) return false;
  try {
    return timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

function parseTimestampMs(value: unknown): number | null {
  const raw = clean(value);
  if (!raw) return null;
  if (!/^\d+(\.\d+)?$/.test(raw)) {
    const parsed = new Date(raw);
    return Number.isFinite(parsed.getTime()) ? parsed.getTime() : null;
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return num > 1e12 ? num : num * 1000;
}

/**
 * Verify the raw-body HMAC. Razorpay signs the body bytes directly; the
 * internal/dev scheme signs `${timestamp}.${rawBody}` with a timestamp within
 * the replay tolerance window.
 */
export function verifyRideWebhookSignature(
  input: RideWebhookSignatureHeaders,
): RideWebhookSignatureResult {
  if (!input || typeof input !== 'object') {
    return { ok: false, reason: 'MISSING_SIGNATURE_HEADERS', statusCode: 400 };
  }
  const env = input.env ?? process.env;
  const body = Buffer.isBuffer(input.rawBody)
    ? input.rawBody
    : Buffer.from(String(input.rawBody ?? ''), 'utf8');
  const razorpay = clean(input.razorpaySignature);
  const ridesSignature = clean(input.ridesSignature);
  if (!razorpay && !ridesSignature) {
    return { ok: false, reason: 'MISSING_SIGNATURE_HEADERS', statusCode: 400 };
  }
  const scheme: RideWebhookSignatureScheme = razorpay ? 'razorpay' : 'rides_hmac';
  const candidates = secretCandidates(env, scheme);
  if (!candidates.length) {
    return {
      ok: false,
      reason: 'WEBHOOK_SECRET_NOT_CONFIGURED',
      configError: true,
      statusCode: 503,
      missingEnv: scheme === 'razorpay' ? ['RAZORPAY_WEBHOOK_SECRET'] : ['RIDES_WEBHOOK_SECRET'],
    };
  }
  const eventIdHeader = clean(input.eventId);

  if (scheme === 'razorpay') {
    const given = razorpay.toLowerCase();
    const matched = candidates.some((secret) => {
      const expected = createHmac('sha256', secret).update(body).digest('hex');
      return safeEqualHex(expected, given);
    });
    return matched
      ? { ok: true, scheme, ...(eventIdHeader ? { eventIdHeader } : {}) }
      : { ok: false, reason: 'INVALID_SIGNATURE', statusCode: 400 };
  }

  const timestamp = clean(input.timestamp);
  if (!timestamp) {
    return { ok: false, reason: 'MISSING_SIGNATURE_HEADERS', statusCode: 400 };
  }
  const tsMs = parseTimestampMs(timestamp);
  if (tsMs === null) {
    return { ok: false, reason: 'INVALID_TIMESTAMP', statusCode: 400 };
  }
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const toleranceSec = resolveRideWebhookToleranceSeconds(env);
  if (Math.abs(now.getTime() - tsMs) > toleranceSec * 1000) {
    return { ok: false, reason: 'STALE_TIMESTAMP', statusCode: 400 };
  }
  const signed = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), body]);
  const given = ridesSignature.toLowerCase();
  const matched = candidates.some((secret) => {
    const expected = createHmac('sha256', secret).update(signed).digest('hex');
    return safeEqualHex(expected, given);
  });
  return matched
    ? { ok: true, scheme, ...(eventIdHeader ? { eventIdHeader } : {}) }
    : { ok: false, reason: 'INVALID_SIGNATURE', statusCode: 400 };
}

export function assertRideWebhookSignature(input: RideWebhookSignatureHeaders): RideWebhookSignatureResult {
  const result = verifyRideWebhookSignature(input);
  if (result.ok) return result;
  if (result.configError) {
    throw new ServiceUnavailableException({
      code: 'RIDE_PROVIDER_NOT_CONFIGURED',
      reasonCode: result.reason || 'WEBHOOK_SECRET_NOT_CONFIGURED',
      message: 'Webhook verification is not configured',
      ...(result.missingEnv?.length ? { missingEnv: result.missingEnv } : {}),
    });
  }
  throw new BadRequestException({
    code: 'RIDE_WEBHOOK_SIGNATURE_INVALID',
    reasonCode: result.reason || 'INVALID_SIGNATURE',
    message: 'Webhook signature is missing or invalid',
  });
}

export function parseRideWebhookJson(rawBody: string | Buffer): Record<string, any> {
  const text = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody ?? '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new BadRequestException({
      code: 'RIDE_WEBHOOK_PAYLOAD_INVALID',
      reasonCode: 'INVALID_JSON',
      message: 'Webhook payload is not valid JSON',
    });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new BadRequestException({
      code: 'RIDE_WEBHOOK_PAYLOAD_INVALID',
      reasonCode: 'OBJECT_REQUIRED',
      message: 'Webhook payload must be a JSON object',
    });
  }
  return parsed as Record<string, any>;
}

export interface NormalizedRidePaymentWebhook {
  eventId: string;
  eventType: string;
  eventKind: RideWebhookEventKind;
  companyId: string;
  rideId: string;
  passId: string;
  customerId: string;
  planId: string;
  autopayId: string;
  providerSubscriptionId: string;
  splitId: string;
  splitInviteId: string;
  providerOrderId: string;
  paymentId: string;
  providerPaymentId: string;
  qrId: string;
  refundId: string;
  transferId: string;
  providerReference: string;
  amountPaise?: number;
  currency: string;
  failureReason: string;
  mode: string;
  providerPaymentStatus: string;
}

function parseAmountPaise(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  if (!Number.isFinite(num) || !Number.isSafeInteger(num)) return undefined;
  return num;
}

export function normalizeRidePaymentWebhook(
  payload: Record<string, any>,
  options: { eventIdHeader?: string; rawBodyHash?: string; now?: Date } = {},
): NormalizedRidePaymentWebhook {
  const root = objectOf(payload);
  const body = objectOf(root.payload);
  const paymentEntity = objectOf(objectOf(body.payment).entity);
  const orderEntity = objectOf(objectOf(body.order).entity);
  const refundEntity = objectOf(objectOf(body.refund).entity);
  const qrEntity = objectOf(objectOf(body.qr_code).entity || objectOf(body.qr).entity);
  const transferEntity = objectOf(objectOf(body.transfer).entity);
  const settlementEntity = objectOf(objectOf(body.settlement).entity);
  const subscriptionEntity = objectOf(objectOf(body.subscription).entity);
  const mandateEntity = objectOf(objectOf(body.mandate).entity || objectOf(body.token).entity);
  const notes = {
    ...objectOf(orderEntity.notes),
    ...objectOf(paymentEntity.notes),
    ...objectOf(refundEntity.notes),
    ...objectOf(qrEntity.notes),
    ...objectOf(transferEntity.notes),
    ...objectOf(settlementEntity.notes),
    ...objectOf(subscriptionEntity.notes),
    ...objectOf(mandateEntity.notes),
    ...objectOf(root.notes),
  };
  const eventType = firstText(root.event, root.type, root.eventType, root.event_type).toLowerCase();
  const eventKind = classifyRidePaymentWebhookEvent(eventType);
  const eventId =
    firstText(
      options.eventIdHeader,
      root.id,
      root.eventId,
      root.event_id,
      body.eventId,
    ) ||
    `evt_${(options.rawBodyHash ||
      createHash('sha256').update(JSON.stringify(root)).digest('hex')
    ).slice(0, 32)}`;
  const companyId = firstText(root.companyId, root.company_id, notes.companyId, notes.company_id);
  const rideId = firstText(root.rideId, root.ride_id, notes.rideId, notes.ride_id);
  const passId = firstText(
    root.passId,
    root.pass_id,
    notes.passId,
    notes.pass_id,
    body.passId,
    body.pass_id,
  );
  const customerId = firstText(
    root.customerId,
    root.customer_id,
    notes.customerId,
    notes.customer_id,
    body.customerId,
    body.customer_id,
  );
  const planId = firstText(root.planId, root.plan_id, notes.planId, notes.plan_id, body.planId, body.plan_id);
  const autopayId = firstText(
    root.autopayId,
    root.autopay_id,
    notes.autopayId,
    notes.autopay_id,
    body.autopayId,
    body.autopay_id,
  );
  const splitId = firstText(
    root.splitId,
    root.split_id,
    notes.splitId,
    notes.split_id,
    body.splitId,
    body.split_id,
  );
  const splitInviteId = firstText(
    root.splitInviteId,
    root.split_invite_id,
    root.inviteId,
    root.invite_id,
    notes.splitInviteId,
    notes.split_invite_id,
    notes.inviteId,
    notes.invite_id,
    body.splitInviteId,
    body.inviteId,
  );
  const providerSubscriptionId = firstText(
    subscriptionEntity.id,
    paymentEntity.subscription_id,
    mandateEntity.id,
    root.providerSubscriptionId,
    root.provider_subscription_id,
    notes.providerSubscriptionId,
    notes.provider_subscription_id,
  );
  const providerOrderId = firstText(
    paymentEntity.order_id,
    refundEntity.order_id,
    orderEntity.id,
    root.providerOrderId,
    root.provider_order_id,
    root.orderId,
    root.order_id,
    notes.providerOrderId,
    qrEntity.order_id,
  );
  const providerPaymentId = firstText(
    paymentEntity.id,
    refundEntity.payment_id,
    root.providerPaymentId,
    root.provider_payment_id,
    root.paymentId,
    root.payment_id,
    qrEntity.payment_id,
    qrEntity.paymentId,
    objectOf(Array.isArray(qrEntity.payments) ? qrEntity.payments[0] : undefined).payment_id,
    objectOf(Array.isArray(qrEntity.payments) ? qrEntity.payments[0] : undefined).id,
  );
  // Internal merchant payment id (carried in Razorpay notes for ride orders)
  // stays separate from the provider payment id. Flat dev payloads may only
  // carry `paymentId`, so fall back to the provider id there.
  const paymentId = firstText(
    notes.paymentId,
    notes.payment_id,
    root.paymentId,
    root.payment_id,
    paymentEntity.id,
    refundEntity.payment_id,
    qrEntity.payment_id,
    qrEntity.paymentId,
    objectOf(Array.isArray(qrEntity.payments) ? qrEntity.payments[0] : undefined).payment_id,
    objectOf(Array.isArray(qrEntity.payments) ? qrEntity.payments[0] : undefined).id,
  );
  const qrId = firstText(root.qrId, root.qr_id, qrEntity.id, notes.qrId, notes.qr_id);
  const refundId = firstText(
    refundEntity.id,
    root.refundId,
    root.refund_id,
    refundEntity.refund_id,
    body.refundId,
  );
  const transferId = firstText(
    notes.transferId,
    notes.transfer_id,
    root.transferId,
    root.transfer_id,
    transferEntity.transferId,
  );
  const providerReference = firstText(
    transferEntity.id,
    settlementEntity.transfer_id,
    root.providerReference,
    root.provider_reference,
    root.transferReference,
    root.transfer_reference,
  );
  const isTransferKind = isRideWebhookTransferEventKind(eventKind);
  const rawAmount =
    eventKind === 'refunded'
      ? refundEntity.amount ?? root.refundAmountPaise ?? root.refund_amount_paise ?? root.amountPaise ?? root.amount
      : isTransferKind
        ? transferEntity.amount ??
          settlementEntity.amount ??
          root.amountPaise ??
          root.amount
        : paymentEntity.amount ??
          refundEntity.amount ??
          orderEntity.amount_paid ??
          orderEntity.amount ??
          qrEntity.payment_amount ??
          qrEntity.payments_amount_received ??
          qrEntity.amount ??
          root.amountPaise ??
          root.amount;
  const amountPaise = parseAmountPaise(rawAmount);
  const currency = firstText(
    refundEntity.currency,
    transferEntity.currency,
    settlementEntity.currency,
    paymentEntity.currency,
    orderEntity.currency,
    qrEntity.currency,
    root.currency,
  ).toUpperCase();
  const failureReason = firstText(
    root.failureReason,
    root.failure_reason,
    transferEntity.failureReason,
    transferEntity.failure_reason,
    settlementEntity.failureReason,
    settlementEntity.failure_reason,
    root.reason,
    paymentEntity.error_description,
    paymentEntity.error_reason,
    transferEntity.error_description,
    transferEntity.error_reason,
    objectOf(transferEntity.error).description,
    objectOf(transferEntity.error).reason,
    objectOf(paymentEntity.error).description,
    objectOf(paymentEntity.error).reason,
    objectOf(subscriptionEntity.error).description,
  ).slice(0, 300);
  const mode = firstText(root.mode, notes.mode).toLowerCase();
  const providerPaymentStatus = firstText(
    isTransferKind ? transferEntity.status : undefined,
    isTransferKind ? settlementEntity.status : undefined,
    isTransferKind ? root.transferStatus : undefined,
    paymentEntity.status,
    refundEntity.status,
    orderEntity.status,
    qrEntity.status,
  ).toLowerCase();
  return {
    eventId,
    eventType,
    eventKind,
    companyId,
    rideId,
    passId,
    customerId,
    planId,
    autopayId,
    providerSubscriptionId,
    splitId,
    splitInviteId,
    providerOrderId,
    paymentId,
    providerPaymentId,
    qrId,
    refundId,
    transferId,
    providerReference,
    ...(amountPaise !== undefined ? { amountPaise } : {}),
    currency,
    failureReason,
    mode,
    providerPaymentStatus,
  };
}

export function buildRideWebhookDedupeKey(
  scheme: RideWebhookSignatureScheme | string,
  eventId: string,
): string {
  return `${String(scheme || 'unknown').trim().toLowerCase()}:${String(eventId || '').trim()}`;
}

/**
 * Permanent (never retried) processing failures: retrying cannot change the
 * outcome because the payload conflicts with the locked ride/payment state.
 */
const RIDE_WEBHOOK_PERMANENT_ERROR_CODES = new Set([
  'RIDE_PAYMENT_AMOUNT_MISMATCH',
  'RIDE_PAYMENT_MODE_NOT_ALLOWED',
  'RIDE_PAYMENT_ALREADY_PAID',
  'RIDE_WEBHOOK_PAYLOAD_INVALID',
  'RIDE_WEBHOOK_SIGNATURE_INVALID',
  'RIDE_FORBIDDEN',
  'RIDE_SETTLEMENT_TRANSFER_INVALID',
]);

/**
 * Out-of-order reasons: the referenced ride/intent exists but has not reached
 * the state this event needs yet (e.g. captured before `payment_pending`,
 * refund before capture), so the event is deferred and retried later.
 */
const RIDE_WEBHOOK_DEFER_REASON_CODES = new Set([
  'PAYMENT_NOT_PENDING',
  'PAYMENT_INTENT_NOT_FOUND',
  'PAYMENT_NOT_CAPTURED',
  'RIDE_CHANGED',
  'TRANSFER_NOT_FOUND',
  'RIDE_SETTLEMENT_TRANSFER_NOT_FOUND',
  'PASS_NOT_FOUND',
  'PASS_PAYMENT_NOT_CAPTURED',
  'PASS_CHANGED',
  'AUTOPAY_NOT_FOUND',
  'AUTOPAY_NOT_AUTHORIZED',
  'AUTOPAY_CHANGED',
  'SPLIT_NOT_FOUND',
  'SPLIT_CHANGED',
  'SPLIT_PAYMENT_NOT_FOUND',
]);

export interface RideWebhookErrorClassification {
  reasonCode: string;
  /** Do not retry; dead-letter immediately. */
  permanent: boolean;
  /** Out-of-order event; retry after the short defer window. */
  defer: boolean;
  statusCode?: number;
}

/**
 * Classify a processor error so the durable queue can decide between
 * dead-lettering, a short defer (out-of-order) and normal backoff retry.
 */
export function classifyRideWebhookProcessingError(error: any): RideWebhookErrorClassification {
  const response = error?.getResponse?.() ?? {};
  const code = String(response?.code ?? error?.code ?? '').trim();
  const reasonCode = String(response?.reasonCode ?? response?.reason ?? '').trim();
  const status = Number(error?.getStatus?.() ?? response?.statusCode ?? 0);
  if (status === 404 || code === 'RIDE_NOT_FOUND' || reasonCode === 'PAYMENT_INTENT_NOT_FOUND') {
    return { reasonCode: reasonCode || code || 'RIDE_NOT_FOUND', permanent: false, defer: true, statusCode: status };
  }
  if (RIDE_WEBHOOK_PERMANENT_ERROR_CODES.has(code)) {
    return { reasonCode: reasonCode || code, permanent: true, defer: false, statusCode: status };
  }
  if (RIDE_WEBHOOK_DEFER_REASON_CODES.has(reasonCode)) {
    return { reasonCode, permanent: false, defer: true, statusCode: status };
  }
  return {
    reasonCode: reasonCode || code || 'PROCESSING_ERROR',
    permanent: false,
    defer: false,
    statusCode: status,
  };
}

/**
 * Key pattern for sensitive card/bank/PII fields in provider webhook payloads.
 * Stored events keep only normalized safe facts; any matching field is
 * redacted before persistence so card/bank identifiers and contact PII are
 * never stored in the rides database.
 */
const RIDE_WEBHOOK_SENSITIVE_FIELD_PATTERN =
  /(card|bank|account|ifsc|vpa|upi|wallet|email|contact|phone|mobile|aadhaar|pan_number|token|rrn|auth_code|last4|cardholder)/i;

function containsSensitiveWebhookField(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((entry) => containsSensitiveWebhookField(entry));
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (RIDE_WEBHOOK_SENSITIVE_FIELD_PATTERN.test(key)) return true;
    if (containsSensitiveWebhookField(child)) return true;
  }
  return false;
}

function redactWebhookPayload(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => redactWebhookPayload(entry));
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    out[key] = RIDE_WEBHOOK_SENSITIVE_FIELD_PATTERN.test(key)
      ? '[REDACTED]'
      : redactWebhookPayload(child);
  }
  return out;
}

/** Keep stored payloads bounded; never persist secrets, card/bank data or PII. */
export function sanitizeRideWebhookPayload(
  payload: Record<string, any>,
  rawBodyHash: string,
  maxBytes = 32000,
): Record<string, any> {
  try {
    const serialized = JSON.stringify(payload);
    if (serialized.length <= maxBytes) {
      return containsSensitiveWebhookField(payload)
        ? (redactWebhookPayload(payload) as Record<string, any>)
        : payload;
    }
  } catch {
    /* fall through to the bounded summary */
  }
  return {
    truncated: true,
    rawBodyHash,
    event: payload?.event ?? payload?.type ?? null,
    id: payload?.id ?? payload?.eventId ?? null,
  };
}

export { RIDES_HEADERS };
