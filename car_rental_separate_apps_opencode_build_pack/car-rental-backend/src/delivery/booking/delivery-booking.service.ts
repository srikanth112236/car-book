import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import {
  DeliveryBookRequestDto,
  DeliveryBookingLookupDto,
  DeliveryBookingResponseDto,
} from '../contracts/delivery.dto';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { DeliveryPaymentService, BookingPaymentIntentRecord } from '../payments/delivery-payment.service';
import { DeliveryQuoteService, type VerifiedDeliveryQuote } from '../quotes/delivery-quote.service';
import { DeliveryBookingLockService } from './delivery-booking-lock.service';
import {
  hashDeliveryIdempotencyKey,
  normalizeDeliveryIdempotencyKey,
} from '../idempotency/delivery-idempotency.service';
import { DeliveryTrackingTokenService } from '../tracking/delivery-tracking-token.service';
import { DeliveryCodService } from '../cod/delivery-cod.service';
import { DELIVERY_COD_DISCLOSURE, isDeliveryCodEnabled } from '../cod/cod.rules';
import { FraudAbuseService } from '../fraud/fraud-abuse.service';
import { WaveDispatchService } from '../dispatch/wave-dispatch.service';

export interface BookDeliveryOptions {
  companyId?: string;
  idempotencyKey?: string;
  /** CRM customer id (linked to the authenticated customer account). */
  actorId?: string;
  /** Authenticated customer portal user id (JWT subject). */
  actorUserId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  lockOptions?: { ttlMs?: number; waitMs?: number; pollMs?: number };
  /** P2.2: combined Ride + Parcel binds the parcel job to the ride captain instead of wave dispatch. */
  skipAutoDispatch?: boolean;
}

export interface LookupDeliveryOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

const PHONE_RE = /^[6-9][0-9]{9}$/;
const DELIVERY_BOOKING_OTP_REQUIRED = true;

function cleanContact(raw: any): { name: string; phone: string; email?: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('contact is required');
  }
  const name = String(raw.name ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 120) {
    throw new BadRequestException('contact.name must be 2-120 characters');
  }
  const phone = String(raw.phone ?? '').trim();
  if (!PHONE_RE.test(phone)) {
    throw new BadRequestException('contact.phone must be a 10-digit Indian mobile number');
  }
  const emailRaw = raw.email === undefined || raw.email === null ? '' : String(raw.email).trim();
  if (emailRaw && emailRaw.length > 160) {
    throw new BadRequestException('contact.email must be at most 160 characters');
  }
  return { name, phone, ...(emailRaw ? { email: emailRaw } : {}) };
}

function isoDate(value: any, fallback: Date = new Date()): string {
  const date = value instanceof Date ? value : value ? new Date(value) : fallback;
  return Number.isFinite(date.getTime()) ? date.toISOString() : fallback.toISOString();
}

/**
 * Delivery booking service (Chunk 2.7).
 *
 * Flow for `POST /api/v1/public/marketplace/delivery/book`:
 *  1. validate request (contact, termsAccepted, prepaid-only per D7) and
 *     Idempotency-Key format;
 *  2. read-only verify the signed quote token (tampered/expired/used rejected);
 *  3. take deterministic booking locks (quote + idempotency key + customer
 *     phone) and re-verify the quote inside the lock;
 *  4. create the idempotent payment intent via the PaymentProvider adapter
 *     (dev no-op outside production with explicit no-charge disclosure;
 *     production fails closed -> 503 PROVIDER_NOT_CONFIGURED);
 *  5. in one transaction: consume the quote token (one-use), create the job +
 *     stops + parcel + events/outbox, append the pending ledger stub;
 *  6. issue a job-scoped expiring tracking token (hash stored on job only).
 */
@Injectable()
export class DeliveryBookingService {
  constructor(
    private readonly quotes: DeliveryQuoteService,
    private readonly jobs: DeliveryJobStateMachineService,
    private readonly locks: DeliveryBookingLockService,
    private readonly payments: DeliveryPaymentService,
    private readonly tracking: DeliveryTrackingTokenService,
    @Optional() private readonly cod?: DeliveryCodService,
    @Optional() private readonly fraud?: FraudAbuseService,
    @Optional() private readonly waveDispatch?: WaveDispatchService,
  ) {}

  private jobIdFor(now: Date): string {
    return `job_${now.getTime().toString(36)}_${randomBytes(4).toString('hex')}`;
  }

  private jobNumberFor(now: Date): string {
    const day = now.toISOString().slice(0, 10).replace(/-/g, '');
    return `DEL-${day}-${randomBytes(3).toString('hex').toUpperCase()}`;
  }

  private idempotencyHash(companyId: string, idempotencyKey: string): string {
    // Hash with the delivery idempotency helper so the lock key correlates
    // with the interceptor's idempotency reservation without storing raw keys.
    return hashDeliveryIdempotencyKey(`delivery-book|${companyId}`, idempotencyKey);
  }

  private validateBookRequest(
    dto: DeliveryBookRequestDto | Record<string, any>,
    codEnabled = false,
  ) {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('Booking request body is required');
    }
    const quoteToken = String((dto as any).quoteToken ?? '').trim();
    if (quoteToken.length < 16 || quoteToken.length > 4096) {
      throw new BadRequestException('quoteToken is required');
    }
    const contact = cleanContact((dto as any).contact);
    if ((dto as any).termsAccepted !== true) {
      throw new BadRequestException('termsAccepted must be true');
    }
    const paymentMode = String((dto as any).paymentMode ?? 'prepaid').trim().toLowerCase();
    if (paymentMode === 'cod') {
      if (!codEnabled) {
        throw new BadRequestException(
          'paymentMode must be prepaid unless COD is enabled (DELIVERY_COD_ENABLED=true)',
        );
      }
    } else if (paymentMode !== 'prepaid') {
      throw new BadRequestException('paymentMode must be prepaid or cod');
    }
    const notesRaw = (dto as any).notes;
    let notes: string | undefined;
    if (notesRaw !== undefined && notesRaw !== null) {
      const value = String(notesRaw).trim();
      if (value.length > 120) throw new BadRequestException('notes must be at most 120 characters');
      if (value) notes = value;
    }
    return {
      quoteToken,
      contact,
      paymentMode: paymentMode as 'prepaid' | 'cod',
      ...(notes ? { notes } : {}),
    };
  }

  private buildBookingResponse(
    job: any,
    tracking: { token: string; trackingUrl: string },
    fallbackNow: Date = new Date(),
  ): DeliveryBookingResponseDto {
    const payment = job?.payment ?? {};
    const pricing = job?.pricingSnapshot ?? {};
    const payload: Record<string, any> = {
      jobId: String(job.jobId),
      jobNumber: String(job.jobNumber),
      status: String(job.status ?? 'booked'),
      quoteId: String(job.quoteId ?? pricing.quoteId ?? ''),
      total: Number(pricing.total ?? payment.amount ?? 0),
      paymentStatus: String(payment.status ?? 'pending'),
      pickupOtpRequired: DELIVERY_BOOKING_OTP_REQUIRED,
      dropOtpRequired: DELIVERY_BOOKING_OTP_REQUIRED,
      trackingToken: tracking.token,
      trackingUrl: tracking.trackingUrl,
      createdAt: isoDate(job.createdAt, fallbackNow),
      // Explicit payment disclosure (additive runtime fields; the fixed contract
      // DTO fields above remain unchanged and honest for dev no-op mode).
      paymentDisclosure: payment.disclosure,
      payment: {
        intentId: payment.intentId,
        provider: payment.provider,
        providerOrderId: payment.providerOrderId,
        amount: payment.amount ?? Number(pricing.total ?? 0),
        amountPaise: payment.amountPaise,
        currency: payment.currency ?? 'INR',
        mode: payment.mode ?? 'prepaid',
        status: payment.status ?? 'pending',
        devMode: Boolean(payment.devMode),
        live: Boolean(payment.live),
        disclosure: payment.disclosure,
      },
    };
    return payload as DeliveryBookingResponseDto;
  }

  async book(
    dto: DeliveryBookRequestDto | Record<string, any>,
    options: BookDeliveryOptions = {},
  ): Promise<DeliveryBookingResponseDto> {
    const env = options.env ?? process.env;
    const now = options.now instanceof Date ? options.now : new Date();
    const flagCodEnabled = isDeliveryCodEnabled(env);
    if (
      flagCodEnabled &&
      String((dto as any)?.paymentMode ?? '').trim().toLowerCase() === 'cod' &&
      !this.cod
    ) {
      throw new ServiceUnavailableException({
        code: 'COD_UNAVAILABLE',
        message: 'COD booking is temporarily unavailable',
      });
    }
    const input = this.validateBookRequest(dto, flagCodEnabled && Boolean(this.cod));
    // Validates/trims the key via the shared delivery helper (400 on bad format).
    const idempotencyKey = normalizeDeliveryIdempotencyKey(options.idempotencyKey);

    // Fail fast (and outside the lock) on tampered/expired/already-used tokens.
    // When no deterministic clock is injected, expiry is checked against the
    // wall clock again under the lock so a slow lock wait cannot consume a
    // quote that expired while waiting.
    const verifyNow = () => (options.now instanceof Date ? options.now : new Date());
    const preview = await this.quotes.verifyQuoteToken(input.quoteToken, { env, now: verifyNow() });
    if (options.companyId && String(options.companyId).trim() !== String(preview.companyId)) {
      throw new BadRequestException({
        code: 'QUOTE_COMPANY_MISMATCH',
        message: 'Quote does not belong to this company',
      });
    }
    const companyId = String(preview.companyId);
    const lockComponents = {
      companyId,
      quoteId: preview.quoteId,
      idempotencyKeyHash: this.idempotencyHash(companyId, idempotencyKey),
      customerPhone: input.contact.phone,
    };

    return this.locks.withBookingLock(
      lockComponents,
      async () => {
        // Re-verify under the lock: a concurrent request may have consumed the
        // quote or let it expire while we waited.
        const quote: VerifiedDeliveryQuote = await this.quotes.verifyQuoteToken(input.quoteToken, {
          env,
          now: verifyNow(),
        });
        if (String(quote.companyId) !== companyId) {
          throw new BadRequestException({
            code: 'QUOTE_COMPANY_MISMATCH',
            message: 'Quote does not belong to this company',
          });
        }

        // Chunk 7.4: tenant blacklist + phone velocity gate runs before any
        // quote consumption/payment/job creation so blocked requests have no
        // side effects and normal flows below thresholds are untouched.
        if (this.fraud) {
          await this.fraud.assertBookingAllowed({
            companyId,
            phone: input.contact.phone,
            ...(input.contact.email ? { email: input.contact.email } : {}),
            ...(options.actorId ? { customerId: options.actorId, actorId: options.actorId } : {}),
            now,
            env,
          });
        }

        const jobId = this.jobIdFor(now);
        const jobNumber = this.jobNumberFor(now);
        const codPayment = input.paymentMode === 'cod';
        let paymentIntent: BookingPaymentIntentRecord | undefined;
        let paymentSnapshot: Record<string, any>;
        if (codPayment) {
          paymentSnapshot = {
            mode: 'cod',
            status: 'cod_pending',
            provider: 'cod',
            amount: quote.total,
            amountPaise: Math.round(quote.total * 100),
            currency: 'INR',
            devMode: false,
            live: false,
            disclosure: DELIVERY_COD_DISCLOSURE,
          };
        } else {
          paymentIntent = await this.payments.createBookingPaymentIntent({
            companyId,
            quoteId: quote.quoteId,
            jobId,
            jobNumber,
            amount: quote.total,
            currency: 'INR',
            idempotencyKey: `delivery-booking:${companyId}:${quote.quoteId}`,
          });
          paymentSnapshot = {
            mode: 'prepaid',
            status: paymentIntent.status ?? 'pending',
            intentId: paymentIntent.intentId,
            provider: paymentIntent.provider,
            providerOrderId: paymentIntent.providerOrderId,
            amount: paymentIntent.amount,
            amountPaise: paymentIntent.amountPaise,
            currency: paymentIntent.currency,
            devMode: paymentIntent.devMode,
            live: paymentIntent.live,
            disclosure: paymentIntent.disclosure,
          };
        }

        const tracking = this.tracking.issue({ jobId, companyId, now, env });
        const jobTracking = {
          issuedAt: tracking.issuedAt,
          expiresAt: tracking.expiresAt,
          tokenHash: tracking.tokenHash,
          revokedAt: null,
        };
        const customerContact = { ...input.contact };
        const stopContact = { ...input.contact };
        const pricingSnapshot = {
          quoteId: quote.quoteId,
          vehicleClass: quote.vehicleClass,
          distanceKm: quote.distanceKm,
          durationMin: quote.durationMin,
          approximate: quote.approximate,
          distanceSource: quote.distanceSource,
          lineItems: quote.lineItems,
          subtotal: quote.subtotal,
          taxPct: quote.taxPct,
          tax: quote.tax,
          total: quote.total,
          payoutPreview: quote.payoutPreview,
          pricingRuleSnapshot: quote.pricingRuleSnapshot,
          cancellationSchedule: quote.cancellationSchedule,
          insurance: quote.insurance,
          capacityFitConfirmed: quote.capacityFitConfirmed,
          ...(quote.pickupSlotAt ? { pickupSlotAt: quote.pickupSlotAt } : {}),
        };

        let createdJob: any;
        try {
          createdJob = await this.locks.runInTransaction(async (session) => {
            const consumed = await this.quotes.consumeQuoteToken(input.quoteToken, {
              env,
              now: verifyNow(),
              bookingId: jobId,
              session,
            });
            const job = await this.jobs.createJob({
              jobId,
              jobNumber,
              companyId: consumed.companyId,
              ...(options.actorId !== undefined ? { customerId: String(options.actorId) } : {}),
              ...(options.actorUserId !== undefined
                ? { customerUserId: String(options.actorUserId) }
                : {}),
              quoteId: consumed.quoteId,
              status: 'booked',
              pickup: consumed.pickup,
              drop: consumed.drop,
              stops: [
                {
                  type: 'pickup',
                  sequence: 1,
                  address: consumed.pickup,
                  geo: (consumed.pickup as any)?.geo,
                  contact: stopContact,
                },
                {
                  type: 'drop',
                  sequence: 2,
                  address: consumed.drop,
                  geo: (consumed.drop as any)?.geo,
                  contact: stopContact,
                },
              ],
              parcel: consumed.parcel,
              vehicleClass: consumed.vehicleClass,
              schedule: consumed.pickupSlotAt ? { pickupSlotAt: consumed.pickupSlotAt } : {},
              pricingSnapshot,
              payment: paymentSnapshot,
              customerContact,
              tracking: jobTracking,
              riskFlags: [],
              actor: { type: 'customer', ...(options.actorId ? { id: options.actorId } : {}) },
              now,
              ...(session ? { session } : {}),
            });
            if (paymentIntent) {
              await this.payments.createLedgerStub(paymentIntent, {
                ...(session ? { session } : {}),
                now,
              });
            } else if (codPayment && this.cod) {
              await this.cod.createPendingCollection({
                companyId: consumed.companyId,
                jobId,
                jobNumber,
                ...(options.actorId ? { customerId: options.actorId } : {}),
                amountDue: quote.total,
                now,
                ...(session ? { session } : {}),
              });
            }
            return job;
          });
        } catch (err: any) {
          if (err?.code === 11000) {
            throw new ConflictException(
              'Booking could not be completed due to a duplicate job reference; please retry',
            );
          }
          throw err;
        }
        // Auto-start dispatch right after booking commits so eligible captains
        // receive the live parcel offer immediately (best-effort; never fails booking).
        if (
          !options.skipAutoDispatch &&
          this.waveDispatch &&
          String(createdJob?.status ?? 'booked') === 'booked'
        ) {
          try {
            const dispatched = await this.waveDispatch.startDispatch({
              companyId,
              jobId: String(createdJob.jobId ?? jobId),
              now,
              env: options.env ?? process.env,
            });
            if (dispatched?.status) {
              createdJob = { ...createdJob, status: dispatched.status };
            }
          } catch {
            /* keep booked job persisted; ops/redispatch can retry if no riders are online */
          }
        }
        return this.buildBookingResponse(
          createdJob,
          { token: tracking.token, trackingUrl: tracking.trackingUrl },
          now,
        );
      },
      { owner: `booking:${companyId}`, ...(options.lockOptions ?? {}) },
    );
  }

  private async trackingForLookup(
    job: any,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<{ token: string; trackingUrl: string }> {
    const env = options.env ?? process.env;
    const now = options.now instanceof Date ? options.now : new Date();
    const stored = job?.tracking ?? {};
    if (stored.issuedAt && stored.expiresAt && stored.tokenHash && !stored.revokedAt) {
      try {
        const reissued = this.tracking.reissueFromStored({
          jobId: String(job.jobId),
          companyId: String(job.companyId),
          issuedAt: stored.issuedAt,
          expiresAt: stored.expiresAt,
          env,
        });
        const expiresMs = new Date(stored.expiresAt).getTime();
        if (reissued.tokenHash === stored.tokenHash && Number.isFinite(expiresMs) && expiresMs > now.getTime()) {
          return { token: reissued.token, trackingUrl: reissued.trackingUrl };
        }
      } catch {
        /* fall through to re-issue */
      }
    }
    const storedIssuedMs = stored.issuedAt ? new Date(stored.issuedAt).getTime() : NaN;
    const issueNow =
      stored.revokedAt && Number.isFinite(storedIssuedMs)
        ? new Date(Math.max(now.getTime(), storedIssuedMs + 1))
        : now;
    const issued = this.tracking.issue({
      jobId: String(job.jobId),
      companyId: String(job.companyId),
      now: issueNow,
      env,
    });
    await this.jobs.updateTracking(String(job.jobId), String(job.companyId), {
      issuedAt: issued.issuedAt,
      expiresAt: issued.expiresAt,
      tokenHash: issued.tokenHash,
      revokedAt: null,
    });
    return { token: issued.token, trackingUrl: issued.trackingUrl };
  }

  /**
   * Guest booking status lookup by reference (jobNumber or jobId) + phone.
   * Wrong reference/phone pairs return the same 404 (no enumeration).
   */
  async lookup(
    dto: DeliveryBookingLookupDto | Record<string, any>,
    options: LookupDeliveryOptions = {},
  ): Promise<DeliveryBookingResponseDto> {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('Lookup request body is required');
    }
    const reference = String((dto as any).reference ?? '').trim();
    if (reference.length < 4 || reference.length > 40) {
      throw new BadRequestException('reference must be 4-40 characters');
    }
    const phone = String((dto as any).phone ?? '').trim();
    if (!PHONE_RE.test(phone)) {
      throw new BadRequestException('phone must be a 10-digit Indian mobile number');
    }
    const job = await this.jobs.findByIdentity(reference, phone).catch((err) => {
      if (err instanceof NotFoundException) throw err;
      throw err;
    });
    const tracking = await this.trackingForLookup(job, options);
    return this.buildBookingResponse(job, tracking, options.now instanceof Date ? options.now : new Date());
  }
}
