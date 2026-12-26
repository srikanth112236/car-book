import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { RidePaymentIntentService } from '../finance/ride-payment-intent.service';
import { RidePaymentService } from '../finance/ride-payment.service';
import { RideSettlementTransferService } from '../finance/ride-settlement-transfer.service';
import { RidePayoutRequestService } from '../finance/ride-payout-request.service';
import { RidePassService } from '../pass/ride-pass.service';
import { RideSplitFareService } from '../split/ride-split-fare.service';
import {
  createDoc,
  findOneAndUpdateLean,
  findOneLean,
  updateOneModel,
} from '../rides/ride-store.utils';
import {
  assertRideWebhookSignature,
  buildRideWebhookDedupeKey,
  classifyRideWebhookProcessingError,
  computeRideWebhookBackoffMs,
  hashRideWebhookRawBody,
  isRideWebhookTransferEventKind,
  normalizeRidePaymentWebhook,
  parseRideWebhookJson,
  resolveRideWebhookRetryPolicy,
  sanitizeRideWebhookPayload,
  type NormalizedRidePaymentWebhook,
  type RideWebhookRetryPolicy,
  type RideWebhookSignatureResult,
} from './ride-webhook.rules';
import {
  RideWebhookEvent,
  type RideWebhookEventDocument,
} from './schemas/ride-webhook-event.schema';

/**
 * Local Rides payment webhook pipeline (Phase 4.3).
 *
 * Ingest path (controller, fast 202):
 *  1. verify the provider signature over the exact raw body bytes
 *     (`X-Razorpay-Signature` or timestamped `X-Rides-Signature`);
 *  2. parse + normalize the payload (order/dynamic QR/refund shapes);
 *  3. insert one durable dedupe row keyed by `scheme:eventId`
 *     (`ride_webhook_events`); duplicates return the stored status without
 *     reprocessing;
 *  4. return immediately; the row is claimed and processed asynchronously.
 *
 * Processor (idempotent, out-of-order safe):
 *  - captured -> `RidePaymentService.confirmOnlinePayment` (amount/order/
 *    currency/ride/intent validation, ledger + ride payment state once);
 *  - failed   -> `recordPaymentFailure` (ignored if already captured);
 *  - refunded -> `recordPaymentRefund` (deferred until the capture exists,
 *    ledger reversals stay owned by the Phase 3.5 refund flow);
 *  - transient failures retry with exponential backoff; out-of-order events
 *    defer on a short window; permanent validation failures and exhausted
 *    attempts move to the dead-letter state (`status: 'dead'`) for replay.
 */

export interface RideWebhookServiceOptions {
  env?: NodeJS.ProcessEnv;
}

export interface RideWebhookAck {
  received: true;
  duplicate: boolean;
  eventId: string;
  eventKind: string;
  status: string;
  reason?: string;
}

export interface RideWebhookIngestInput {
  rawBody: string | Buffer;
  razorpaySignature?: string;
  ridesSignature?: string;
  timestamp?: string;
  eventId?: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RideWebhookIngestOptions {
  /** Test hook: set false to inspect the queued row before draining. */
  process?: boolean;
  now?: Date;
}

export interface RideWebhookDrainResult {
  processed: number;
  failed: number;
  deferred: number;
  ignored: number;
  dead: number;
}

interface RideWebhookProcessOutcome {
  status: 'processed' | 'ignored' | 'deferred' | 'failed' | 'dead';
  reason?: string;
  result?: Record<string, any>;
  companyId?: string;
  rideId?: string;
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

function normalizeNow(value: unknown): Date {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  return new Date();
}

@Injectable()
export class RidePaymentWebhookService {
  private readonly logger = new Logger(RidePaymentWebhookService.name);
  private draining = false;

  constructor(
    @InjectModel(RideWebhookEvent.name)
    private readonly events: Model<RideWebhookEventDocument>,
    @Optional() private readonly payments?: RidePaymentService,
    @Optional() private readonly intents?: RidePaymentIntentService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly options: RideWebhookServiceOptions = {},
    @Optional() private readonly settlement?: RideSettlementTransferService,
    @Optional() private readonly passes?: RidePassService,
    @Optional() private readonly payouts?: RidePayoutRequestService,
    @Optional() private readonly splitFare?: RideSplitFareService,
  ) {}

  private env(inputEnv?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return inputEnv ?? this.options?.env ?? process.env;
  }

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort */
    }
  }

  private ackFor(row: any, duplicate: boolean): RideWebhookAck {
    return {
      received: true,
      duplicate,
      eventId: String(row?.eventId ?? ''),
      eventKind: String(row?.eventKind ?? 'ignored'),
      status: String(row?.status ?? 'queued'),
      ...(row?.lastError ? { reason: String(row.lastError).slice(0, 300) } : {}),
    };
  }

  private async findExisting(dedupeKey: string): Promise<any | null> {
    return findOneLean(this.events, { dedupeKey });
  }

  /**
   * Verify + dedupe + enqueue one webhook delivery. Returns the fast
   * acknowledgement; processing runs asynchronously (or is drained explicitly
   * by tests / the replay tool).
   */
  async ingest(
    input: RideWebhookIngestInput,
    ingestOptions: RideWebhookIngestOptions = {},
  ): Promise<RideWebhookAck> {
    const env = this.env(input?.env);
    const now = normalizeNow(ingestOptions.now ?? input?.now);
    const verified: RideWebhookSignatureResult = assertRideWebhookSignature({
      rawBody: input?.rawBody,
      razorpaySignature: input?.razorpaySignature,
      ridesSignature: input?.ridesSignature,
      timestamp: input?.timestamp,
      eventId: input?.eventId,
      env,
      now,
    });
    const payload = parseRideWebhookJson(input.rawBody);
    const rawBodyHash = hashRideWebhookRawBody(input.rawBody);
    const normalized = normalizeRidePaymentWebhook(payload, {
      eventIdHeader: verified.eventIdHeader ?? input?.eventId,
      rawBodyHash,
      now,
    });
    const scheme = String(verified.scheme ?? 'unknown');
    const dedupeKey = buildRideWebhookDedupeKey(scheme, normalized.eventId);

    const existing = await this.findExisting(dedupeKey);
    if (existing) return this.ackFor(existing, true);

    const policy = resolveRideWebhookRetryPolicy(env);
    try {
      const created = await createDoc(this.events, {
        dedupeKey,
        eventId: normalized.eventId,
        signatureScheme: scheme,
        eventType: normalized.eventType || 'unknown',
        eventKind: normalized.eventKind,
        status: 'queued',
        companyId: normalized.companyId || undefined,
        rideId: normalized.rideId || undefined,
        passId: normalized.passId || undefined,
        customerId: normalized.customerId || undefined,
        planId: normalized.planId || undefined,
        autopayId: normalized.autopayId || undefined,
        providerSubscriptionId: normalized.providerSubscriptionId || undefined,
        splitId: normalized.splitId || undefined,
        splitInviteId: normalized.splitInviteId || undefined,
        providerOrderId: normalized.providerOrderId || undefined,
        paymentId: normalized.paymentId || undefined,
        providerPaymentId: normalized.providerPaymentId || undefined,
        qrId: normalized.qrId || undefined,
        refundId: normalized.refundId || undefined,
        transferId: normalized.transferId || undefined,
        providerReference: normalized.providerReference || undefined,
        mode: normalized.mode || undefined,
        amountPaise: normalized.amountPaise,
        currency: normalized.currency || undefined,
        failureReason: normalized.failureReason || undefined,
        providerPaymentStatus: normalized.providerPaymentStatus || undefined,
        rawBodyHash,
        payload: sanitizeRideWebhookPayload(payload, rawBodyHash),
        attempts: 0,
        maxAttempts: policy.maxAttempts,
        nextAttemptAt: now,
        receivedAt: now,
        replayCount: 0,
      });
      if (ingestOptions.process !== false) {
        void this.drain({ env, now }).catch((error) =>
          this.logger.warn(`ride webhook drain failed: ${error?.message ?? error}`),
        );
      }
      return this.ackFor(created, false);
    } catch (error) {
      if (isDuplicateKey(error)) {
        const racing = await this.findExisting(dedupeKey);
        if (racing) return this.ackFor(racing, true);
      }
      throw error;
    }
  }

  private async claimNext(now: Date, lockTimeoutMs: number): Promise<any | null> {
    const staleBefore = new Date(now.getTime() - lockTimeoutMs);
    const filter = {
      $and: [
        { status: { $in: ['queued', 'failed', 'deferred', 'processing'] } },
        { $or: [{ nextAttemptAt: { $exists: false } }, { nextAttemptAt: { $lte: now } }] },
        { $or: [{ lockedAt: { $exists: false } }, { lockedAt: { $lte: staleBefore } }] },
      ],
    };
    return findOneAndUpdateLean(
      this.events,
      filter,
      { $set: { status: 'processing', lockedAt: now }, $inc: { attempts: 1 } },
      { new: true, sort: { createdAt: 1 } },
    );
  }

  /** Process due rows from the durable queue (idempotent; safe to call often). */
  async drain(
    options: { limit?: number; env?: NodeJS.ProcessEnv; now?: Date | (() => Date); policy?: RideWebhookRetryPolicy } = {},
  ): Promise<RideWebhookDrainResult> {
    const summary: RideWebhookDrainResult = {
      processed: 0,
      failed: 0,
      deferred: 0,
      ignored: 0,
      dead: 0,
    };
    if (this.draining) return summary;
    this.draining = true;
    try {
      const env = this.env(options.env);
      const policy = options.policy ?? resolveRideWebhookRetryPolicy(env);
      const limit = Math.max(1, Math.min(200, Number(options.limit) || 25));
      for (let index = 0; index < limit; index += 1) {
        const now =
          typeof options.now === 'function'
            ? options.now()
            : options.now instanceof Date
              ? options.now
              : new Date();
        const row = await this.claimNext(now, policy.lockTimeoutMs);
        if (!row) break;
        const outcome = await this.processClaimed(row, now, env);
        await this.finish(row, outcome, now, policy);
        if (outcome.status === 'processed') summary.processed += 1;
        else if (outcome.status === 'ignored') summary.ignored += 1;
        else if (outcome.status === 'deferred') summary.deferred += 1;
        else if (outcome.status === 'dead') summary.dead += 1;
        else summary.failed += 1;
      }
    } finally {
      this.draining = false;
    }
    return summary;
  }

  private async finish(
    row: any,
    outcome: RideWebhookProcessOutcome,
    now: Date,
    policy: RideWebhookRetryPolicy,
  ): Promise<void> {
    const attempts = Number(row.attempts) || 1;
    const maxAttempts = Number(row.maxAttempts) || policy.maxAttempts;
    const status = outcome.status;
    const set: Record<string, any> = {
      status,
      result: outcome.result ?? {},
      ...(outcome.companyId ? { companyId: outcome.companyId } : {}),
      ...(outcome.rideId ? { rideId: outcome.rideId } : {}),
    };
    const unset: Record<string, string> = { lockedAt: '' };
    if (outcome.reason) set.lastError = String(outcome.reason).slice(0, 500);
    else unset.lastError = '';

    if (status === 'processed' || status === 'ignored' || status === 'dead') {
      set.processedAt = now;
      set.deadLetteredAt = status === 'dead' ? now : undefined;
      if (set.deadLetteredAt === undefined) delete set.deadLetteredAt;
      unset.nextAttemptAt = '';
    } else if (status === 'deferred') {
      set.deadLetteredAt = undefined;
      delete set.deadLetteredAt;
      if (attempts >= maxAttempts) {
        set.status = 'dead';
        set.deadLetteredAt = now;
        set.processedAt = now;
        unset.nextAttemptAt = '';
      } else {
        set.nextAttemptAt = new Date(now.getTime() + policy.deferMs);
      }
    } else {
      // failed -> exponential backoff or dead-letter on exhausted attempts
      if (attempts >= maxAttempts) {
        set.status = 'dead';
        set.deadLetteredAt = now;
        set.processedAt = now;
        unset.nextAttemptAt = '';
      } else {
        set.nextAttemptAt = new Date(now.getTime() + computeRideWebhookBackoffMs(attempts, policy));
      }
    }
    await updateOneModel(
      this.events,
      { dedupeKey: row.dedupeKey },
      { $set: set, $unset: unset },
    );
  }

  private async processClaimed(
    row: any,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<RideWebhookProcessOutcome> {
    try {
      return await this.processEvent(row, now, env);
    } catch (error: any) {
      const classification = classifyRideWebhookProcessingError(error);
      const attempts = Number(row.attempts) || 1;
      const maxAttempts = Number(row.maxAttempts) || resolveRideWebhookRetryPolicy(env).maxAttempts;
      const message = String(
        error?.getResponse?.()?.message ?? error?.message ?? classification.reasonCode,
      ).slice(0, 500);
      if (classification.permanent || attempts >= maxAttempts) {
        return { status: 'dead', reason: `${classification.reasonCode}: ${message}` };
      }
      if (classification.defer) {
        return { status: 'deferred', reason: `${classification.reasonCode}: ${message}` };
      }
      return { status: 'failed', reason: `${classification.reasonCode}: ${message}` };
    }
  }

  private async resolveTarget(row: any): Promise<{
    companyId: string;
    rideId: string;
    mode: string;
  }> {
    let companyId = String(row?.companyId ?? '').trim();
    let rideId = String(row?.rideId ?? '').trim();
    let mode = String(row?.mode ?? '').trim();
    if ((!companyId || !rideId) && this.intents && row?.providerOrderId) {
      const intent = await this.intents.findByProviderOrderId(String(row.providerOrderId));
      if (intent) {
        companyId = companyId || String(intent.companyId ?? '').trim();
        rideId = rideId || String(intent.rideId ?? '').trim();
        mode = mode || String(intent.mode ?? '').trim();
      }
    }
    return { companyId, rideId, mode };
  }

  private async processEvent(
    row: any,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<RideWebhookProcessOutcome> {
    if (row.eventKind === 'ignored') {
      return { status: 'ignored', reason: 'EVENT_TYPE_IGNORED' };
    }
    // P1.5: Kwiqdo Pass autopay mandate/subscription webhooks route to the
    // pass service (event kind autopay_* or payment.failed carrying autopay ids).
    const autopayEventKind = String(row.eventKind ?? '').trim().toLowerCase();
    const rowAutopayId = String(row.autopayId ?? '').trim();
    const rowProviderSubscriptionId = String(row.providerSubscriptionId ?? '').trim();
    if (
      autopayEventKind.startsWith('autopay_') ||
      rowAutopayId ||
      (autopayEventKind === 'failed' && rowProviderSubscriptionId)
    ) {
      if (!this.passes) {
        return { status: 'deferred', reason: 'AUTOPAY_SERVICE_UNAVAILABLE' };
      }
      const outcome = await this.passes.handleAutopayWebhook({
        eventKind: autopayEventKind,
        ...(rowAutopayId ? { autopayId: rowAutopayId } : {}),
        ...(rowProviderSubscriptionId ? { providerSubscriptionId: rowProviderSubscriptionId } : {}),
        ...(String(row.providerPaymentId ?? '').trim()
          ? { providerPaymentId: String(row.providerPaymentId).trim() }
          : {}),
        ...(row.amountPaise !== undefined && row.amountPaise !== null
          ? { amountPaise: Number(row.amountPaise) }
          : {}),
        ...(String(row.currency ?? '').trim() ? { currency: String(row.currency).trim() } : {}),
        ...(String(row.failureReason ?? '').trim()
          ? { failureReason: String(row.failureReason).trim() }
          : {}),
        eventId: String(row.eventId ?? ''),
        now,
        env,
      });
      if (outcome.status === 'deferred') {
        return {
          ...(outcome.companyId ? { companyId: outcome.companyId } : {}),
          status: 'deferred',
          reason: outcome.reason || 'AUTOPAY_NOT_FOUND',
        };
      }
      if (outcome.status === 'ignored') {
        return {
          ...(outcome.companyId ? { companyId: outcome.companyId } : {}),
          status: 'ignored',
          ...(outcome.reason ? { reason: outcome.reason } : {}),
          result: outcome.result ?? {},
        };
      }
      return {
        ...(outcome.companyId ? { companyId: outcome.companyId } : {}),
        status: 'processed',
        ...(outcome.reason ? { reason: outcome.reason } : {}),
        result: {
          ...(outcome.result ?? {}),
          replayed: outcome.status === 'replayed' || Boolean(outcome.result?.replayed),
        },
      };
    }
    // P2.1: split-fare share payment webhooks route to the split fare service
    // (notes carry splitId + optional inviteId/paymentId).
    const rowSplitId = String(row.splitId ?? '').trim();
    if (rowSplitId) {
      if (!this.splitFare) {
        return { status: 'deferred', reason: 'SPLIT_SERVICE_UNAVAILABLE' };
      }
      const splitOutcome = await this.splitFare.handleSplitWebhook({
        eventKind: String(row.eventKind ?? ''),
        splitId: rowSplitId,
        ...(String(row.splitInviteId ?? '').trim()
          ? { splitInviteId: String(row.splitInviteId).trim() }
          : {}),
        ...(String(row.rideId ?? '').trim() ? { rideId: String(row.rideId).trim() } : {}),
        ...(String(row.paymentId ?? '').trim() ? { paymentId: String(row.paymentId).trim() } : {}),
        ...(String(row.providerOrderId ?? '').trim()
          ? { providerOrderId: String(row.providerOrderId).trim() }
          : {}),
        ...(String(row.providerPaymentId ?? '').trim()
          ? { providerPaymentId: String(row.providerPaymentId).trim() }
          : {}),
        ...(row.amountPaise !== undefined && row.amountPaise !== null
          ? { amountPaise: Number(row.amountPaise) }
          : {}),
        ...(String(row.currency ?? '').trim() ? { currency: String(row.currency).trim() } : {}),
        ...(String(row.failureReason ?? '').trim()
          ? { failureReason: String(row.failureReason).trim() }
          : {}),
        ...(String(row.refundId ?? '').trim() ? { refundId: String(row.refundId).trim() } : {}),
        eventId: String(row.eventId ?? ''),
        now,
        env,
        actorId: 'payment_webhook',
      });
      if (splitOutcome.status === 'deferred') {
        return {
          ...(splitOutcome.companyId ? { companyId: splitOutcome.companyId } : {}),
          ...(splitOutcome.rideId ? { rideId: splitOutcome.rideId } : {}),
          status: 'deferred',
          reason: splitOutcome.reason || 'SPLIT_NOT_FOUND',
        };
      }
      if (splitOutcome.status === 'ignored') {
        return {
          ...(splitOutcome.companyId ? { companyId: splitOutcome.companyId } : {}),
          ...(splitOutcome.rideId ? { rideId: splitOutcome.rideId } : {}),
          status: 'ignored',
          ...(splitOutcome.reason ? { reason: splitOutcome.reason } : {}),
          result: splitOutcome.result ?? {},
        };
      }
      return {
        ...(splitOutcome.companyId ? { companyId: splitOutcome.companyId } : {}),
        ...(splitOutcome.rideId ? { rideId: splitOutcome.rideId } : {}),
        status: 'processed',
        ...(splitOutcome.reason ? { reason: splitOutcome.reason } : {}),
        result: {
          ...(splitOutcome.result ?? {}),
          replayed: splitOutcome.status === 'replayed' || Boolean(splitOutcome.result?.replayed),
        },
      };
    }
    if (isRideWebhookTransferEventKind(row.eventKind)) {
      // P1.1 rider instant payouts use transferId = payoutId; try them first.
      if (this.payouts) {
        const payoutOutcome = await this.payouts.applyPayoutWebhook({
          ...(String(row.companyId ?? '').trim() ? { companyId: String(row.companyId).trim() } : {}),
          ...(String(row.transferId ?? '').trim() ? { transferId: String(row.transferId).trim() } : {}),
          ...(String(row.providerReference ?? '').trim()
            ? { providerReference: String(row.providerReference).trim() }
            : {}),
          eventId: String(row.eventId ?? ''),
          eventKind: String(row.eventKind),
          ...(String(row.providerPaymentStatus ?? '').trim()
            ? { providerStatus: String(row.providerPaymentStatus).trim() }
            : {}),
          ...(row.amountPaise !== undefined && row.amountPaise !== null
            ? { amountPaise: Number(row.amountPaise) }
            : {}),
          ...(row.failureReason ? { failureReason: String(row.failureReason) } : {}),
          actorId: 'payout_webhook',
          now,
          env,
        });
        if (payoutOutcome.status !== 'not_found') {
          return {
            status: payoutOutcome.status === 'processed' ? 'processed' : payoutOutcome.status === 'replayed' ? 'processed' : 'ignored',
            ...(payoutOutcome.reason ? { reason: payoutOutcome.reason } : {}),
            result: {
              payoutStatus: payoutOutcome.payout?.status ?? null,
              payoutId: payoutOutcome.payout?.payoutId ?? null,
              replayed: payoutOutcome.status === 'replayed',
            },
          };
        }
      }
      if (!this.settlement) {
        throw new Error('RideSettlementTransferService is not available');
      }
      const outcome = await this.settlement.applyTransferWebhook({
        ...(String(row.companyId ?? '').trim() ? { companyId: String(row.companyId).trim() } : {}),
        ...(String(row.rideId ?? '').trim() ? { rideId: String(row.rideId).trim() } : {}),
        ...(String(row.transferId ?? '').trim() ? { transferId: String(row.transferId).trim() } : {}),
        ...(String(row.providerReference ?? '').trim()
          ? { providerReference: String(row.providerReference).trim() }
          : {}),
        eventId: String(row.eventId ?? ''),
        eventType: String(row.eventType ?? ''),
        eventKind: String(row.eventKind),
        ...(String(row.providerPaymentStatus ?? '').trim()
          ? { providerStatus: String(row.providerPaymentStatus).trim() }
          : {}),
        ...(row.amountPaise !== undefined && row.amountPaise !== null
          ? { amountPaise: Number(row.amountPaise) }
          : {}),
        ...(row.failureReason ? { failureReason: String(row.failureReason) } : {}),
        actorId: 'settlement_webhook',
        now,
        env,
      });
      const common = {
        ...(outcome.companyId ? { companyId: outcome.companyId } : {}),
        ...(outcome.rideId ? { rideId: outcome.rideId } : {}),
      };
      if (outcome.status === 'deferred') {
        return {
          ...common,
          status: 'deferred',
          reason: outcome.reason || 'TRANSFER_NOT_FOUND',
        };
      }
      if (outcome.status === 'ignored') {
        return {
          ...common,
          status: 'ignored',
          ...(outcome.reason ? { reason: outcome.reason } : {}),
          result: outcome.result ?? {},
        };
      }
      return {
        ...common,
        status: 'processed',
        ...(outcome.reason ? { reason: outcome.reason } : {}),
        result: {
          ...(outcome.result ?? {}),
          replayed: outcome.status === 'replayed',
          transferStatus: outcome.transfer?.status ?? outcome.result?.transferStatus ?? null,
        },
      };
    }
    // Phase 6.1: Kwiqdo Pass purchase/renewal/refund webhooks route to the
    // pass service (notes carry passId/customerId/planId). Only verified
    // webhook payment facts may activate/renew/refund a pass.
    const passIdRaw = String(row.passId ?? '').trim();
    const providerOrderIdRaw = String(row.providerOrderId ?? '').trim();
    const paymentIdRaw = String(row.paymentId ?? '').trim();
    if (
      this.passes &&
      (passIdRaw || (!String(row.rideId ?? '').trim() && (providerOrderIdRaw || paymentIdRaw)))
    ) {
      const passRow = await this.passes.findPassForWebhook({
        ...(passIdRaw ? { passId: passIdRaw } : {}),
        ...(paymentIdRaw ? { paymentId: paymentIdRaw } : {}),
        ...(providerOrderIdRaw ? { providerOrderId: providerOrderIdRaw } : {}),
      });
      if (passRow || passIdRaw) {
        const mapPassOutcome = (outcome: Awaited<ReturnType<RidePassService['confirmPassPayment']>>): RideWebhookProcessOutcome => {
          const common = {
            ...(outcome.companyId || row.companyId
              ? { companyId: String(outcome.companyId || row.companyId) }
              : {}),
            ...(outcome.passId || passIdRaw
              ? { result: { passId: String(outcome.passId || passIdRaw) } }
              : {}),
          };
          const result: Record<string, any> = {
            ...(common.result ?? {}),
            ...(outcome.result ?? {}),
          };
          if (outcome.status === 'deferred') {
            return { ...(outcome.companyId ? { companyId: outcome.companyId } : {}), status: 'deferred', reason: outcome.reason || 'PASS_NOT_FOUND' };
          }
          if (outcome.status === 'ignored') {
            return {
              ...(outcome.companyId ? { companyId: outcome.companyId } : {}),
              status: 'ignored',
              ...(outcome.reason ? { reason: outcome.reason } : {}),
              result,
            };
          }
          return {
            ...(outcome.companyId ? { companyId: outcome.companyId } : {}),
            status: 'processed',
            ...(outcome.reason ? { reason: outcome.reason } : {}),
            result: {
              ...result,
              replayed: outcome.status === 'replayed' || Boolean(result.replayed),
            },
          };
        };
        if (row.eventKind === 'captured') {
          if (!Number.isSafeInteger(Number(row.amountPaise)) || Number(row.amountPaise) <= 0) {
            return { status: 'dead', reason: 'AMOUNT_REQUIRED' };
          }
          const outcome = await this.passes.confirmPassPayment({
            ...(passIdRaw ? { passId: passIdRaw } : {}),
            ...(paymentIdRaw ? { paymentId: paymentIdRaw } : {}),
            ...(providerOrderIdRaw ? { providerOrderId: providerOrderIdRaw } : {}),
            ...(row.providerPaymentId ? { providerPaymentId: String(row.providerPaymentId) } : {}),
            amountPaise: Number(row.amountPaise),
            ...(row.currency ? { currency: String(row.currency) } : {}),
            eventId: String(row.eventId ?? ''),
            actorId: 'payment_webhook',
            now,
            env,
          });
          return mapPassOutcome(outcome);
        }
        if (row.eventKind === 'failed') {
          const outcome = await this.passes.recordPassPaymentFailure({
            ...(passIdRaw ? { passId: passIdRaw } : {}),
            ...(paymentIdRaw ? { paymentId: paymentIdRaw } : {}),
            ...(providerOrderIdRaw ? { providerOrderId: providerOrderIdRaw } : {}),
            reason: String(row.failureReason ?? ''),
            eventId: String(row.eventId ?? ''),
            actorId: 'payment_webhook',
            now,
            env,
          });
          return mapPassOutcome(outcome);
        }
        if (row.eventKind === 'refunded') {
          const outcome = await this.passes.recordPassPaymentRefund({
            ...(passIdRaw ? { passId: passIdRaw } : {}),
            ...(paymentIdRaw ? { paymentId: paymentIdRaw } : {}),
            ...(providerOrderIdRaw ? { providerOrderId: providerOrderIdRaw } : {}),
            refundId: String(row.refundId || row.eventId || ''),
            ...(row.amountPaise !== undefined && row.amountPaise !== null
              ? { amountPaise: Number(row.amountPaise) }
              : {}),
            ...(row.providerPaymentId ? { providerPaymentId: String(row.providerPaymentId) } : {}),
            ...(row.providerPaymentStatus ? { providerStatus: String(row.providerPaymentStatus) } : {}),
            eventId: String(row.eventId ?? ''),
            actorId: 'payment_webhook',
            now,
            env,
          });
          return mapPassOutcome(outcome);
        }
        return { status: 'ignored', reason: 'EVENT_TYPE_IGNORED' };
      }
    }
    const target = await this.resolveTarget(row);
    if (!target.companyId || !target.rideId) {
      const hasProviderRef = Boolean(row.providerOrderId || row.paymentId || row.qrId);
      if (hasProviderRef) {
        return {
          status: 'deferred',
          reason: 'PAYMENT_INTENT_NOT_FOUND',
          companyId: target.companyId || undefined,
          rideId: target.rideId || undefined,
        };
      }
      return { status: 'dead', reason: 'WEBHOOK_TARGET_UNRESOLVED' };
    }
    const base = { companyId: target.companyId, rideId: target.rideId };
    if (!this.payments) {
      throw new Error('RidePaymentService is not available');
    }
    if (row.eventKind === 'captured') {
      if (!Number.isSafeInteger(Number(row.amountPaise)) || Number(row.amountPaise) <= 0) {
        return { ...base, status: 'dead', reason: 'AMOUNT_REQUIRED' };
      }
      const result = await this.payments.confirmOnlinePayment({
        companyId: target.companyId,
        rideId: target.rideId,
        amountPaise: Number(row.amountPaise),
        currency: row.currency || 'INR',
        ...(target.mode ? { mode: target.mode } : {}),
        ...(row.providerOrderId ? { providerOrderId: String(row.providerOrderId) } : {}),
        ...(row.providerPaymentId ? { providerPaymentId: String(row.providerPaymentId) } : {}),
        ...(row.paymentId ? { paymentId: String(row.paymentId) } : {}),
        actorId: 'payment_webhook',
        now,
        env,
      });
      return {
        ...base,
        status: 'processed',
        result: {
          replayed: Boolean(result?.replayed),
          completed: Boolean(result?.completed),
          paymentStatus: result?.paymentStatus ?? result?.status ?? null,
          rideStatus: result?.ride?.status ?? result?.status ?? null,
        },
      };
    }
    if (row.eventKind === 'failed') {
      const result = await this.payments.recordPaymentFailure({
        companyId: target.companyId,
        rideId: target.rideId,
        ...(row.providerOrderId ? { providerOrderId: String(row.providerOrderId) } : {}),
        ...(row.providerPaymentId ? { providerPaymentId: String(row.providerPaymentId) } : {}),
        ...(row.paymentId ? { paymentId: String(row.paymentId) } : {}),
        ...(row.amountPaise !== undefined ? { amountPaise: Number(row.amountPaise) } : {}),
        reason: row.failureReason,
        actorId: 'payment_webhook',
        now,
        env,
      });
      if (result?.status === 'ignored') {
        return { ...base, status: 'ignored', reason: result.reason || 'PAYMENT_FAILURE_IGNORED' };
      }
      return { ...base, status: 'processed', result: { recorded: true } };
    }
    if (row.eventKind === 'refunded') {
      const result = await this.payments.recordPaymentRefund({
        companyId: target.companyId,
        rideId: target.rideId,
        refundId: String(row.refundId || row.eventId),
        ...(row.amountPaise !== undefined ? { amountPaise: Number(row.amountPaise) } : {}),
        ...(row.providerPaymentId ? { providerPaymentId: String(row.providerPaymentId) } : {}),
        ...(row.providerPaymentStatus ? { providerStatus: String(row.providerPaymentStatus) } : {}),
        actorId: 'payment_webhook',
        now,
        env,
      });
      if (result?.status === 'deferred') {
        return { ...base, status: 'deferred', reason: result.reason || 'PAYMENT_NOT_CAPTURED' };
      }
      if (result?.status === 'ignored') {
        return { ...base, status: 'ignored', reason: result.reason || 'REFUND_IGNORED' };
      }
      if (this.splitFare) {
        try {
          await this.splitFare.applyRideRefundForRide({
            companyId: target.companyId,
            rideId: target.rideId,
            ...(row.amountPaise !== undefined && row.amountPaise !== null
              ? { refundPaise: Number(row.amountPaise) }
              : {}),
            refundId: String(row.refundId || row.eventId),
            now,
            env,
            actorId: 'payment_webhook',
          });
        } catch {
          /* split refund allocation is best-effort; ride refund already recorded */
        }
      }
      return { ...base, status: 'processed', result: { recorded: true } };
    }
    return { ...base, status: 'ignored', reason: 'EVENT_TYPE_IGNORED' };
  }

  /**
   * Dead-letter replay: reset a dead/failed/ignored event back to `queued`
   * with attempts cleared so it is claimed again. Safe to call repeatedly.
   */
  async replay(input: {
    dedupeKey?: string;
    eventId?: string;
    actorId?: string;
    now?: Date;
    process?: boolean;
    env?: NodeJS.ProcessEnv;
  }): Promise<{ event: any; duplicateReplay: boolean }> {
    const dedupeKey = String(input?.dedupeKey ?? '').trim();
    const eventId = String(input?.eventId ?? '').trim();
    if (!dedupeKey && !eventId) {
      throw new NotFoundException({
        code: 'RIDE_WEBHOOK_EVENT_NOT_FOUND',
        message: 'dedupeKey or eventId is required',
      });
    }
    const row = await findOneLean(
      this.events,
      dedupeKey ? { dedupeKey } : { eventId },
    );
    if (!row) {
      throw new NotFoundException({
        code: 'RIDE_WEBHOOK_EVENT_NOT_FOUND',
        message: 'Webhook event not found',
        ...(dedupeKey ? { dedupeKey } : { eventId }),
      });
    }
    const now = normalizeNow(input.now);
    const replayCount = Number(row.replayCount ?? 0);
    const updated = await findOneAndUpdateLean(
      this.events,
      { dedupeKey: row.dedupeKey },
      {
        $set: {
          status: 'queued',
          attempts: 0,
          maxAttempts: Number(row.maxAttempts) || resolveRideWebhookRetryPolicy(this.env(input.env)).maxAttempts,
          nextAttemptAt: now,
        },
        $unset: { lockedAt: '', deadLetteredAt: '', lastError: '', processedAt: '' },
        $inc: { replayCount: 1 },
      },
      { new: true },
    );
    await this.writeAudit({
      companyId: String(row.companyId ?? row.dedupeKey ?? 'platform'),
      actorId: input.actorId ?? 'webhook_replay_tool',
      action: 'rides.webhook.replayed',
      entity: 'rides.webhook',
      entityId: row.dedupeKey,
      after: { eventId: row.eventId, eventKind: row.eventKind, previousStatus: row.status, replayCount: replayCount + 1 },
    });
    if (input.process !== false) {
      void this.drain({ env: this.env(input.env), now }).catch((error) =>
        this.logger.warn(`ride webhook replay drain failed: ${error?.message ?? error}`),
      );
    }
    return { event: updated ?? row, duplicateReplay: row.status === 'queued' };
  }
}
