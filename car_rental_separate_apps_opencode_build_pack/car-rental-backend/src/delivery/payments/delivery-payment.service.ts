import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { ClientSession, Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { DeliveryPaymentIntent, DeliveryPaymentIntentDocument } from './schemas/delivery-payment-intent.schema';
import { DeliveryLedgerEntry, DeliveryLedgerEntryDocument } from './schemas/delivery-ledger-entry.schema';
import {
  CreatePaymentOrderResult,
  PaymentProvider,
  RefundPaymentResult,
  VerifyWebhookInput,
  VerifyWebhookResult,
} from '../providers/provider.interfaces';
import { DELIVERY_PAYMENT_PROVIDER } from '../providers/provider.tokens';
import { classifyDeliveryWebhookEvent } from './delivery-payment-webhook.rules';

export const DELIVERY_DEV_PAYMENT_DISCLOSURE =
  'Dev payment adapter (no-op): no real money was charged and no live payment gateway is connected.';
export const DELIVERY_LIVE_PAYMENT_DISCLOSURE =
  'Live payment gateway order created; capture is only confirmed by a verified payment webhook.';
export const DELIVERY_NON_LIVE_PAYMENT_DISCLOSURE =
  'Payment adapter returned a non-live order; no real money was charged.';

export interface CreateBookingPaymentIntentInput {
  companyId: string;
  quoteId: string;
  jobId: string;
  jobNumber: string;
  amount: number;
  currency?: string;
  idempotencyKey?: string;
}

export interface BookingPaymentIntentRecord {
  intentId: string;
  ledgerEntryId: string;
  companyId: string;
  quoteId: string;
  jobId: string;
  jobNumber: string;
  provider: string;
  providerOrderId: string;
  amountPaise: number;
  amount: number;
  currency: string;
  mode: string;
  status: string;
  devMode: boolean;
  live: boolean;
  disclosure: string;
  idempotencyKeyHash?: string;
  paymentReference?: string;
  paymentEventId?: string;
  paidAt?: Date | string;
  failedAt?: Date | string;
  failureReason?: string;
  createdAt?: Date | string;
}

export interface BookingPaymentWebhookSettlementInput {
  eventId: string;
  eventType: string;
  providerOrderId: string;
  paymentReference?: string;
  amountPaise?: number;
  currency?: string;
  companyId?: string;
  failureReason?: string;
  now?: Date;
}

export interface BookingPaymentWebhookSettlementResult {
  handled: boolean;
  duplicate: boolean;
  reason?: string;
  intentId?: string;
  paymentStatus?: string;
}

export interface RefundBookingPaymentInput {
  paymentReference: string;
  amount: number;
  currency?: string;
  receipt?: string;
  notes?: Record<string, string>;
  idempotencyKey?: string;
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

/**
 * Delivery payment abstraction for booking (Chunk 2.7).
 *
 * Wraps the `PaymentProvider` adapter (dev no-op outside production; live
 * providers/production fail closed via `UnavailablePaymentProvider`), records
 * one deterministic payment intent per quote and writes an append-only ledger
 * stub in the booking transaction. Never marks money as paid: dev mode carries
 * an explicit no-charge disclosure and `status: pending`.
 */
@Injectable()
export class DeliveryPaymentService {
  private readonly logger = new Logger(DeliveryPaymentService.name);

  constructor(
    @InjectModel(DeliveryPaymentIntent.name)
    private readonly intents: Model<DeliveryPaymentIntentDocument>,
    @InjectModel(DeliveryLedgerEntry.name)
    private readonly ledger: Model<DeliveryLedgerEntryDocument>,
    @Inject(DELIVERY_PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Optional() @InjectModel(DeliveryJob.name) private readonly jobs?: Model<DeliveryJobDocument>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  static intentIdFor(companyId: string, quoteId: string): string {
    const digest = createHash('sha256').update(`${companyId}:${quoteId}`).digest('hex').slice(0, 24);
    return `pi_${digest}`;
  }

  static ledgerEntryIdFor(jobId: string): string {
    const digest = createHash('sha256').update(`${jobId}:booking_payment`).digest('hex').slice(0, 24);
    return `dle_${digest}`;
  }

  private async findIntent(intentId: string): Promise<any> {
    const existing: any = await this.intents.findOne({ intentId }).lean();
    return existing ?? null;
  }

  async createBookingPaymentIntent(input: CreateBookingPaymentIntentInput): Promise<BookingPaymentIntentRecord> {
    if (!input || typeof input !== 'object') throw new BadRequestException('Payment intent input is required');
    const companyId = String(input.companyId || '').trim();
    const quoteId = String(input.quoteId || '').trim();
    const jobId = String(input.jobId || '').trim();
    const jobNumber = String(input.jobNumber || '').trim();
    if (!companyId || !quoteId || !jobId || !jobNumber) {
      throw new BadRequestException('companyId, quoteId, jobId and jobNumber are required for payment intent');
    }
    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      throw new BadRequestException('Payment amount must be a non-negative number');
    }
    const amountPaise = Math.round(amount * 100);
    if (amountPaise < 1) throw new BadRequestException('Payment amount must be greater than zero');
    const currency = String(input.currency || 'INR').toUpperCase();
    if (currency !== 'INR') throw new BadRequestException('Only INR payments are supported for delivery bookings');
    const intentId = DeliveryPaymentService.intentIdFor(companyId, quoteId);

    // Idempotent per quote: if the intent already exists, return it without
    // calling the provider again.
    const existing = await this.findIntent(intentId);
    if (existing) return existing as BookingPaymentIntentRecord;

    const idempotencyKey = String(input.idempotencyKey || `${companyId}:${quoteId}`);
    const idempotencyKeyHash = createHash('sha256').update(idempotencyKey).digest('hex');
    const order: CreatePaymentOrderResult = await this.provider.createOrder({
      amountPaise,
      currency: 'INR',
      receipt: jobNumber,
      notes: { companyId, quoteId, jobId },
      idempotencyKey,
    });
    const devMode = Boolean((this.provider as any).devMode || (order as any).devMode);
    const live = Boolean((this.provider as any).live) && !devMode;
    const disclosure = devMode
      ? DELIVERY_DEV_PAYMENT_DISCLOSURE
      : live
        ? DELIVERY_LIVE_PAYMENT_DISCLOSURE
        : DELIVERY_NON_LIVE_PAYMENT_DISCLOSURE;
    const doc: Record<string, any> = {
      intentId,
      ledgerEntryId: DeliveryPaymentService.ledgerEntryIdFor(jobId),
      companyId,
      quoteId,
      jobId,
      jobNumber,
      provider: String(order.provider || (this.provider as any).name || 'unknown'),
      providerOrderId: String(order.orderId),
      amountPaise,
      amount: Math.round((amountPaise / 100) * 100) / 100,
      currency,
      mode: 'prepaid',
      // Never 'paid' at intent creation: dev no-op or live capture confirmation
      // can only happen via a verified webhook (Track 8).
      status: 'pending',
      devMode,
      live,
      disclosure,
      idempotencyKeyHash,
    };
    try {
      const created = await this.intents.create(doc);
      return plain(created);
    } catch (err: any) {
      if (err?.code === 11000) {
        const raced = await this.findIntent(intentId);
        if (raced) return raced as BookingPaymentIntentRecord;
      }
      throw err;
    }
  }

  async getIntent(intentId: string): Promise<any> {
    const id = String(intentId || '').trim();
    if (!id) throw new BadRequestException('intentId is required');
    return this.findIntent(id);
  }

  /**
   * Append the booking payment ledger stub. Must be called inside the booking
   * transaction (pass `session`) so job + tracking + ledger commit atomically.
   * A duplicate `(jobId, type)` returns the existing immutable entry.
   */
  async createLedgerStub(
    intent: BookingPaymentIntentRecord,
    options: { session?: ClientSession; now?: Date } = {},
  ): Promise<any> {
    if (!intent || !intent.intentId || !intent.jobId) {
      throw new BadRequestException('Payment intent is required for ledger stub');
    }
    const entryId = intent.ledgerEntryId || DeliveryPaymentService.ledgerEntryIdFor(intent.jobId);
    const now = options.now instanceof Date ? options.now : new Date();
    const memo = intent.devMode
      ? 'Payment intent stub (dev no-op): no funds captured; not settled.'
      : 'Payment intent stub: awaiting verified payment webhook/capture before posting.';
    const doc: Record<string, any> = {
      entryId,
      companyId: intent.companyId,
      jobId: intent.jobId,
      jobNumber: intent.jobNumber,
      quoteId: intent.quoteId,
      intentId: intent.intentId,
      type: 'booking_payment',
      direction: 'debit',
      amount: intent.amount,
      currency: intent.currency,
      status: 'stub_pending',
      provider: intent.provider,
      providerOrderId: intent.providerOrderId,
      devMode: Boolean(intent.devMode),
      live: Boolean(intent.live),
      disclosure: intent.disclosure,
      memo,
      occurredAt: now,
    };
    try {
      const created = options.session
        ? await this.ledger.create(doc as any, { session: options.session } as any)
        : await this.ledger.create(doc as any);
      return plain(created);
    } catch (err: any) {
      if (err?.code === 11000) {
        const existing: any = await this.ledger.findOne({ jobId: intent.jobId, type: 'booking_payment' }).lean();
        if (existing) return existing;
      }
      throw err;
    }
  }

  private async ensureBookingLedgerPosted(
    intent: any,
    meta: { eventId: string; paymentReference: string; now: Date },
  ): Promise<void> {
    const entryId = String(intent.ledgerEntryId || DeliveryPaymentService.ledgerEntryIdFor(String(intent.jobId)));
    try {
      await this.ledger.updateOne(
        { companyId: String(intent.companyId), entryId, status: 'stub_pending' },
        {
          $set: {
            status: 'posted',
            postedAt: meta.now,
            paymentReference: meta.paymentReference,
            paymentEventId: meta.eventId,
          },
        },
      );
    } catch (error: any) {
      this.logger.warn(`payment ledger posting failed for ${intent.intentId}: ${error?.message || error}`);
    }
  }

  private async updateJobPaymentSnapshot(
    intent: any,
    fields: {
      status: string;
      paymentReference: string;
      eventId: string;
      paidAt?: Date;
      failedAt?: Date;
      failureReason?: string;
    },
  ): Promise<void> {
    if (!this.jobs) return;
    const setFields: Record<string, any> = {
      'payment.status': fields.status,
      'payment.paymentReference': fields.paymentReference,
      'payment.paymentEventId': fields.eventId,
      ...(fields.paidAt ? { 'payment.paidAt': fields.paidAt } : {}),
      ...(fields.failedAt ? { 'payment.failedAt': fields.failedAt } : {}),
      ...(fields.failureReason ? { 'payment.failureReason': fields.failureReason } : {}),
    };
    try {
      await this.jobs.updateOne(
        { companyId: String(intent.companyId), jobId: String(intent.jobId) },
        { $set: setFields },
      );
    } catch (error: any) {
      this.logger.warn(`payment job snapshot update failed for ${intent.jobId}: ${error?.message || error}`);
    }
  }

  private async writePaymentWebhookAudit(
    action: string,
    intent: any,
    meta: {
      eventId: string;
      eventType: string;
      paymentReference: string;
      now: Date;
      extra?: Record<string, any>;
    },
  ): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write({
        companyId: String(intent.companyId),
        actorId: 'payment_webhook',
        action,
        entity: 'delivery.paymentIntent',
        entityId: String(intent.intentId),
        after: {
          intentId: String(intent.intentId),
          jobId: String(intent.jobId),
          provider: String(intent.provider),
          providerOrderId: String(intent.providerOrderId),
          amountPaise: Number(intent.amountPaise),
          currency: String(intent.currency || 'INR'),
          eventId: meta.eventId,
          eventType: meta.eventType,
          paymentReference: meta.paymentReference,
          at: meta.now.toISOString(),
          ...(meta.extra || {}),
        },
      });
    } catch (error: any) {
      this.logger.warn(`payment webhook audit write failed for ${intent.intentId}: ${error?.message || error}`);
    }
  }

  /**
   * Apply a verified payment webhook to a booking payment intent (Chunk 8.1).
   * Dev/no-op intents are never marked paid. Success requires a non-dev intent
   * created by a real gateway adapter (Razorpay live or test-mode; production
   * config forbids test keys), matching company/order/amount/currency, and
   * atomically moves the intent `pending|created -> paid` and the ledger stub
   * `stub_pending -> posted`; replay is a handled no-op. Failure events mark
   * pending intents failed without posting funds.
   */
  async settleBookingPaymentFromWebhook(
    input: BookingPaymentWebhookSettlementInput,
  ): Promise<BookingPaymentWebhookSettlementResult> {
    const eventId = String(input?.eventId ?? '').trim();
    const providerOrderId = String(input?.providerOrderId ?? '').trim();
    if (!eventId || !providerOrderId) {
      return {
        handled: false,
        duplicate: false,
        reason: 'PAYMENT_WEBHOOK_REFERENCE_REQUIRED',
      };
    }
    const eventType = String(input?.eventType ?? '').trim().toLowerCase();
    const eventKind = classifyDeliveryWebhookEvent(eventType);
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    const intent: any = plain(await this.intents.findOne({ providerOrderId }).lean());
    if (!intent) {
      return { handled: false, duplicate: false, reason: 'PAYMENT_INTENT_NOT_FOUND' };
    }
    const intentId = String(intent.intentId);
    if (input.companyId && String(intent.companyId) !== String(input.companyId).trim()) {
      return { handled: false, duplicate: false, reason: 'PAYMENT_COMPANY_MISMATCH', intentId };
    }
    if (intent.devMode || ['dev-payment', 'payment-unavailable'].includes(String(intent.provider || ''))) {
      return {
        handled: false,
        duplicate: false,
        reason: 'DEV_PAYMENT_NOT_CAPTURABLE',
        intentId,
        paymentStatus: String(intent.status ?? 'pending'),
      };
    }
    if (eventKind === 'ignored') {
      return {
        handled: false,
        duplicate: false,
        reason: 'UNSUPPORTED_PAYMENT_EVENT',
        intentId,
        paymentStatus: String(intent.status ?? 'pending'),
      };
    }
    const paymentReference = String(
      input.paymentReference || intent.paymentReference || providerOrderId,
    )
      .trim()
      .slice(0, 120);
    const currency = String(input.currency || intent.currency || 'INR').trim().toUpperCase();
    const failureReason = String(input.failureReason || 'PAYMENT_FAILED').trim().slice(0, 300) || 'PAYMENT_FAILED';

    if (eventKind === 'success') {
      if (currency !== 'INR') {
        return {
          handled: false,
          duplicate: false,
          reason: 'PAYMENT_CURRENCY_MISMATCH',
          intentId,
          paymentStatus: String(intent.status ?? 'pending'),
        };
      }
      if (
        input.amountPaise !== undefined &&
        Math.round(Number(input.amountPaise)) !== Number(intent.amountPaise)
      ) {
        return {
          handled: false,
          duplicate: false,
          reason: 'PAYMENT_AMOUNT_MISMATCH',
          intentId,
          paymentStatus: String(intent.status ?? 'pending'),
        };
      }
      if (String(intent.status) === 'paid') {
        await this.ensureBookingLedgerPosted(intent, { eventId, paymentReference, now });
        return { handled: true, duplicate: true, intentId, paymentStatus: 'paid' };
      }
      if (['failed', 'cancelled'].includes(String(intent.status))) {
        return {
          handled: false,
          duplicate: false,
          reason: 'PAYMENT_INTENT_NOT_PENDING',
          intentId,
          paymentStatus: String(intent.status),
        };
      }
      const updated: any = plain(
        await this.intents.findOneAndUpdate(
          {
            companyId: String(intent.companyId),
            intentId,
            providerOrderId,
            status: { $in: ['pending', 'created'] },
          },
          {
            $set: {
              status: 'paid',
              paidAt: now,
              paymentReference,
              paymentEventId: eventId,
            },
          },
          { new: true },
        ),
      );
      if (!updated) {
        const raced = await this.findIntent(intentId);
        if (raced && String(raced.status) === 'paid') {
          await this.ensureBookingLedgerPosted(raced, { eventId, paymentReference, now });
          return { handled: true, duplicate: true, intentId, paymentStatus: 'paid' };
        }
        return {
          handled: false,
          duplicate: false,
          reason: 'PAYMENT_INTENT_STATE_CONFLICT',
          intentId,
          paymentStatus: String(raced?.status ?? intent.status ?? 'pending'),
        };
      }
      await this.ensureBookingLedgerPosted(updated, { eventId, paymentReference, now });
      await this.updateJobPaymentSnapshot(updated, {
        status: 'paid',
        paymentReference,
        eventId,
        paidAt: now,
      });
      await this.writePaymentWebhookAudit('delivery.payment.captured', updated, {
        eventId,
        eventType,
        paymentReference,
        now,
      });
      return { handled: true, duplicate: false, intentId, paymentStatus: 'paid' };
    }

    // Failure event (payment.failed etc.).
    if (String(intent.status) === 'paid') {
      return {
        handled: false,
        duplicate: true,
        reason: 'PAYMENT_ALREADY_PAID',
        intentId,
        paymentStatus: 'paid',
      };
    }
    if (String(intent.status) === 'failed') {
      return { handled: true, duplicate: true, intentId, paymentStatus: 'failed' };
    }
    const failed: any = plain(
      await this.intents.findOneAndUpdate(
        {
          companyId: String(intent.companyId),
          intentId,
          providerOrderId,
          status: { $in: ['pending', 'created'] },
        },
        {
          $set: {
            status: 'failed',
            failedAt: now,
            failureReason,
            paymentReference,
            paymentEventId: eventId,
          },
        },
        { new: true },
      ),
    );
    if (!failed) {
      const raced = await this.findIntent(intentId);
      if (raced && String(raced.status) === 'failed') {
        return { handled: true, duplicate: true, intentId, paymentStatus: 'failed' };
      }
      if (raced && String(raced.status) === 'paid') {
        return {
          handled: false,
          duplicate: true,
          reason: 'PAYMENT_ALREADY_PAID',
          intentId,
          paymentStatus: 'paid',
        };
      }
      return {
        handled: false,
        duplicate: false,
        reason: 'PAYMENT_INTENT_STATE_CONFLICT',
        intentId,
        paymentStatus: String(raced?.status ?? intent.status ?? 'pending'),
      };
    }
    await this.updateJobPaymentSnapshot(failed, {
      status: 'failed',
      paymentReference,
      eventId,
      failedAt: now,
      failureReason,
    });
    await this.writePaymentWebhookAudit('delivery.payment.failed', failed, {
      eventId,
      eventType,
      paymentReference,
      now,
      extra: { failureReason },
    });
    return { handled: true, duplicate: false, intentId, paymentStatus: 'failed' };
  }

  /**
   * Refund adapter entry point (Chunk 8.1). Validates the amount/currency and
   * delegates to the configured provider; dev returns an explicit no-op
   * fixture and production without a live provider fails closed. No admin
   * refund execution UI/route is wired yet (finance sign-off required).
   */
  async refundBookingPayment(input: RefundBookingPaymentInput): Promise<RefundPaymentResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('Refund input is required');
    }
    const paymentReference = String(input.paymentReference ?? '').trim();
    if (!paymentReference) {
      throw new BadRequestException({
        code: 'REFUND_PAYMENT_REFERENCE_REQUIRED',
        message: 'paymentReference is required',
      });
    }
    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException({
        code: 'REFUND_AMOUNT_INVALID',
        message: 'refund amount must be greater than zero',
      });
    }
    const amountPaise = Math.round(amount * 100);
    if (amountPaise < 1) {
      throw new BadRequestException({
        code: 'REFUND_AMOUNT_INVALID',
        message: 'refund amount must be at least 1 paise',
      });
    }
    const currency = String(input.currency || 'INR').trim().toUpperCase();
    if (currency !== 'INR') {
      throw new BadRequestException({
        code: 'REFUND_CURRENCY_UNSUPPORTED',
        message: 'Only INR refunds are supported',
      });
    }
    if (typeof (this.provider as any).createRefund !== 'function') {
      throw new ServiceUnavailableException({
        code: 'PAYMENT_PROVIDER_UNAVAILABLE',
        provider: 'payment',
        message: 'Payment provider does not support refunds',
      });
    }
    return this.provider.createRefund({
      paymentReference: paymentReference.slice(0, 120),
      amountPaise,
      currency: 'INR',
      ...(input.receipt !== undefined ? { receipt: String(input.receipt).trim().slice(0, 40) } : {}),
      ...(input.notes ? { notes: input.notes } : {}),
      ...(input.idempotencyKey ? { idempotencyKey: String(input.idempotencyKey).trim().slice(0, 120) } : {}),
    });
  }

  async verifyWebhook(input: VerifyWebhookInput): Promise<VerifyWebhookResult> {
    return this.provider.verifyWebhook(input);
  }
}
