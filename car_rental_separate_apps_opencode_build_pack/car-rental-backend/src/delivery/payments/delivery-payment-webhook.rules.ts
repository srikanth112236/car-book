/**
 * Delivery payment webhook normalization rules (Chunk 8.1).
 *
 * Pure, no I/O. Supports both the flat dev-webhook payloads used by earlier
 * chunks and nested Razorpay webhook events (`payload.payment.entity`,
 * `payload.order.entity`, `payload.refund.entity`) so signature-verified live
 * events drive the same subscription and booking settlement paths.
 */

export const DELIVERY_WEBHOOK_SUCCESS_TYPES = new Set([
  'payment.captured',
  'payment.paid',
  'payment.success',
  'order.paid',
  'subscription.paid',
  'subscription.activated',
  'subscription.renewed',
  'renewal.paid',
]);

export const DELIVERY_WEBHOOK_FAILURE_TYPES = new Set([
  'payment.failed',
  'payment.failure',
  'subscription.payment_failed',
  'subscription.failed',
  'renewal.failed',
  'renewal.payment_failed',
]);

export type DeliveryWebhookEventKind = 'success' | 'failure' | 'ignored';

export function classifyDeliveryWebhookEvent(type: unknown): DeliveryWebhookEventKind {
  const value = String(type ?? '').trim().toLowerCase();
  if (!value) return 'ignored';
  if (DELIVERY_WEBHOOK_SUCCESS_TYPES.has(value) || (value.includes('captured') && !value.includes('fail'))) {
    return 'success';
  }
  if (DELIVERY_WEBHOOK_FAILURE_TYPES.has(value) || value.includes('fail')) return 'failure';
  return 'ignored';
}

export interface NormalizedDeliveryPaymentWebhook {
  eventType: string;
  eventKind: DeliveryWebhookEventKind;
  companyId: string;
  riderId: string;
  subscriptionId: string;
  providerOrderId: string;
  providerPaymentId: string;
  paymentReference: string;
  amountPaise?: number;
  currency: string;
  failureReason: string;
  providerPaymentStatus: string;
}

function objectOf(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {};
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return '';
}

/**
 * Extract routing/payment fields from flat or Razorpay-shaped payloads.
 * Amount is only read from provider amount fields (paise), never guessed from
 * an unlabelled root number.
 */
export function normalizeDeliveryPaymentWebhook(payload: unknown): NormalizedDeliveryPaymentWebhook {
  const root = objectOf(payload);
  const body = objectOf(root.payload);
  const paymentEntity = objectOf(objectOf(body.payment).entity);
  const orderEntity = objectOf(objectOf(body.order).entity);
  const subscriptionEntity = objectOf(objectOf(body.subscription).entity);
  const refundEntity = objectOf(objectOf(body.refund).entity);
  const notes = {
    ...objectOf(orderEntity.notes),
    ...objectOf(subscriptionEntity.notes),
    ...objectOf(paymentEntity.notes),
    ...objectOf(refundEntity.notes),
    ...objectOf(root.notes),
  };
  const eventType = firstText(root.event, root.type).toLowerCase();
  const providerOrderId = firstText(
    paymentEntity.order_id,
    refundEntity.order_id,
    orderEntity.id,
    root.providerOrderId,
    root.orderId,
    root.order_id,
    notes.providerOrderId,
    subscriptionEntity.order_id,
  );
  const providerPaymentId = firstText(
    paymentEntity.id,
    refundEntity.payment_id,
    root.paymentId,
    root.payment_id,
  );
  const paymentReference = firstText(root.paymentReference, providerPaymentId, providerOrderId);
  const rawAmount =
    paymentEntity.amount ??
    refundEntity.amount ??
    orderEntity.amount_paid ??
    orderEntity.amount ??
    root.amountPaise;
  const parsedAmount = rawAmount === undefined || rawAmount === null || rawAmount === '' ? NaN : Number(rawAmount);
  const amountPaise = Number.isFinite(parsedAmount) && parsedAmount >= 0 ? Math.round(parsedAmount) : undefined;
  const currency = firstText(
    paymentEntity.currency,
    refundEntity.currency,
    orderEntity.currency,
    root.currency,
  ).toUpperCase();
  const companyId = firstText(root.companyId, notes.companyId);
  const riderId = firstText(root.riderId, notes.riderId);
  const subscriptionId = firstText(root.subscriptionId, notes.subscriptionId, subscriptionEntity.id);
  const failureReason = firstText(
    root.failureReason,
    root.reason,
    paymentEntity.error_description,
    paymentEntity.error_reason,
    objectOf(paymentEntity.error).description,
    objectOf(paymentEntity.error).reason,
    objectOf(refundEntity.error).description,
    objectOf(refundEntity.error).reason,
    orderEntity.error_description,
    subscriptionEntity.error_description,
  ).slice(0, 300);
  const providerPaymentStatus = firstText(paymentEntity.status, refundEntity.status, orderEntity.status).toLowerCase();
  return {
    eventType,
    eventKind: classifyDeliveryWebhookEvent(eventType),
    companyId,
    riderId,
    subscriptionId,
    providerOrderId,
    providerPaymentId,
    paymentReference,
    ...(amountPaise !== undefined ? { amountPaise } : {}),
    currency,
    failureReason,
    providerPaymentStatus,
  };
}
