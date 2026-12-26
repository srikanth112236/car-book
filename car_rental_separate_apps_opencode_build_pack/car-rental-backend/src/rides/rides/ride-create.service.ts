import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { RideCreateRequestDto } from '../contracts/ride.dto';
import { RideQuotesService } from '../quotes/ride-quotes.service';
import { RideZonesService } from '../zones/ride-zones.service';
import { RidePassEntitlementService } from '../pass/ride-pass-entitlement.service';
import { CustomerCashbackService } from '../../delivery/rewards/customer-cashback.service';
import { CustomerDiscountService } from '../../delivery/rewards/customer-discount.service';
import { isCustomerDiscountEnabled } from '../../delivery/rewards/rewards-feature-flags';
import { RIDES_FEATURE_FLAGS, RIDE_VEHICLE_CLASSES } from '../contracts/ride-domain';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';
import { buildLastRouteResponse } from '../engagement/rebook.rules';
import { nextRepeatOccurrence, normalizeRepeatDays } from '../engagement/scheduling.rules';
import { isRideZoneResolutionFailure } from '../zones/ride-zone.rules';
import {
  buildRideCreateDocument,
  resolveRideCreateContext,
} from './ride-create.rules';
import { resolveRideDispatchPolicy, rideWaveDefinition } from '../dispatch/ride-dispatch.rules';
import { RideDispatchService } from '../dispatch/ride-dispatch.service';
import { RidePushDispatcherService } from '../notifications/ride-push-dispatcher.service';
import {
  generateRideOtp,
  hashRideOtp,
  resolveRideOtpMaxAttempts,
  resolveRideOtpTtlSeconds,
  type RideOtpStage,
} from '../trip/ride-otp.rules';
import { Ride, type RideDocument } from './schemas/ride.schema';
import {
  RideRecurringSchedule,
  type RideRecurringScheduleDocument,
} from '../engagement/schemas/ride-recurring-schedule.schema';
import { Rider } from '../../delivery/riders/schemas/rider.schema';
import {
  createDoc,
  findManyLean,
  findOneLean,
  normalizeNow,
  toPlain,
  updateOneModel,
} from './ride-store.utils';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import { toRideDto } from './ride-view';

export interface RideCreateOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  correlationId?: string;
  /** P2.2: combined Ride + Parcel starts dispatch after the combined link + offer snapshot exist. */
  skipDispatch?: boolean;
}

function requireCustomer(customer: RideCustomerPrincipal): { companyId: string; customerId: string } {
  const companyId = String(customer?.companyId || '').trim();
  const customerId = String(customer?.customerId || '').trim();
  if (!companyId || !customerId) {
    throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
  }
  return { companyId, customerId };
}

/**
 * Local Rides create-ride service (Phase 2.3).
 *
 * Flow: verify signed quote token (signature, hash, expiry, unused) ->
 * revalidate zone capability/class/payment mode/pass flags -> consume the
 * single-use quote (marks usedAt + rideId) -> insert Ride (searching_driver)
 * with immutable fare/zone snapshot + created event/audit -> start wave 1
 * dispatch (eligible driver offers).
 */
@Injectable()
export class RideCreateService {
  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    private readonly quotes: RideQuotesService,
    private readonly zones: RideZonesService,
    @Optional() private readonly dispatch?: RideDispatchService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly passes?: RidePassEntitlementService,
    @Optional() private readonly cashback?: CustomerCashbackService,
    @Optional() private readonly discount?: CustomerDiscountService,
    @Optional() @InjectModel(Rider.name) private readonly riders?: Model<any>,
    @Optional()
    @InjectModel(RideRecurringSchedule.name)
    private readonly recurringSchedules?: Model<RideRecurringScheduleDocument>,
    @Optional() private readonly notifications?: RidePushDispatcherService,
  ) {}

  /**
   * Enrich `driver.identityVerified` from the current rider KYC boolean so
   * customer cards show a fresh trust flag without exposing any KYC/PII data.
   */
  private async withCaptainTrustFlag(
    dto: Record<string, any>,
    companyId: string,
  ): Promise<Record<string, any>> {
    const driver = dto?.driver;
    if (!driver || typeof driver !== 'object') return dto;
    const riderId = String(driver.riderId ?? '').trim();
    if (!riderId) return { ...dto, driver: { ...driver, identityVerified: false } };
    let verified = driver.identityVerified === true;
    if (this.riders) {
      try {
        const rider: any = await findOneLean(this.riders, { companyId, riderId });
        if (rider && typeof rider.identityVerified === 'boolean') {
          verified = rider.identityVerified === true;
        }
      } catch {
        /* keep snapshot fallback; never fail ride reads on trust enrichment */
      }
    }
    return { ...dto, driver: { ...driver, identityVerified: verified === true } };
  }

  private newRideId(now: Date): string {
    return `rd_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
  }

  private newRideNumber(now: Date): string {
    const day = now.toISOString().slice(0, 10).replace(/-/g, '');
    return `RD-${day}-${randomBytes(3).toString('hex').toUpperCase()}`;
  }

  async createRide(
    customer: RideCustomerPrincipal,
    dto: RideCreateRequestDto | Record<string, any>,
    options: RideCreateOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, customerId } = requireCustomer(customer);
    const quoteToken = typeof (dto as any)?.quoteToken === 'string' ? String((dto as any).quoteToken).trim() : '';
    if (!quoteToken) throw new BadRequestException('quoteToken is required');
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;

    const quote = await this.quotes.verifyQuoteToken(quoteToken, { now, env });
    if (String(quote.companyId) !== companyId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Quote belongs to another company' });
    }
    // Phase 6.2: a pass-waived quote is bound to the customer it was issued to
    // and cannot be redeemed by another customer.
    if (quote.customerId && String(quote.customerId) !== customerId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        reasonCode: 'PASS_QUOTE_CUSTOMER_MISMATCH',
        message: 'Pass-entitled quote belongs to another customer',
      });
    }
    if (quote.passApplied === true && this.passes && !quote.customerId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        reasonCode: 'PASS_QUOTE_CUSTOMER_MISMATCH',
        message: 'Pass-entitled quote is not bound to a customer; request a fresh quote',
      });
    }

    // Revalidate current zone capability (zone may have changed since quoting).
    const resolvedZone = await this.zones.resolveZoneForTrip(quote.pickup as any, quote.drop as any, { companyId });
    if (isRideZoneResolutionFailure(resolvedZone)) {
      throw new UnprocessableEntityException({
        code: 'RIDE_ZONE_NOT_SERVICEABLE',
        reasonCode: resolvedZone.reasonCode,
        message: 'Pickup or drop is outside active ride zones',
      });
    }
    const zone = resolvedZone.zone;
    if (String(zone.zoneId) !== String(quote.zoneId)) {
      throw new UnprocessableEntityException({
        code: 'RIDE_ZONE_NOT_SERVICEABLE',
        reasonCode: 'ZONE_CHANGED',
        message: 'Quote zone no longer matches the active ride zone',
        quoteZoneId: quote.zoneId,
        zoneId: zone.zoneId ?? null,
      });
    }
    const context = resolveRideCreateContext({
      quote,
      zone,
      requestedPaymentMode: (dto as any).paymentMode,
      env,
    });

    // P1.3 scheduled rides: quote is the source of truth for scheduledAt.
    const scheduledDate = (quote as any).scheduledAt
      ? new Date(String((quote as any).scheduledAt))
      : undefined;
    const isScheduledRide = Boolean(scheduledDate && Number.isFinite(scheduledDate.getTime()));
    if (isScheduledRide) {
      if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.scheduled, env)) {
        throw new ServiceUnavailableException({
          code: 'RIDE_SCHEDULED_DISABLED',
          reasonCode: 'SCHEDULED_DISABLED',
          message: 'Scheduled rides are not enabled in this environment',
        });
      }
      if (scheduledDate!.getTime() <= now.getTime()) {
        throw new UnprocessableEntityException({
          code: 'RIDE_SCHEDULE_INVALID',
          reasonCode: 'SCHEDULE_TIME_PASSED',
          message: 'Scheduled pickup time has passed; request a fresh quote',
        });
      }
    }

    const rideId = this.newRideId(now);
    // Phase 6.2: atomically consume one platform-fee-waived ride for the
    // IST calendar month. If the pass expired or the 40-ride quota ran out
    // (e.g. a concurrent ride consumed the last slot after this quote was
    // issued), fail closed and ask for a fresh quote instead of honouring an
    // unentitled waiver. The reference is the ride id, so retries are idempotent.
    if (quote.passApplied === true && this.passes) {
      const consumed = await this.passes.consumeBenefit({
        companyId,
        customerId,
        metric: 'fee_waived_ride',
        referenceId: rideId,
        now,
        env,
        actorId: customerId,
      });
      if (!consumed.allowed) {
        throw new UnprocessableEntityException({
          code: 'RIDE_PASS_NOT_ACTIVE',
          reasonCode: consumed.reasonCode || 'RIDE_PASS_NOT_ACTIVE',
          message:
            consumed.reasonCode === 'PASS_LIMIT_REACHED'
              ? 'Kwiqdo Pass monthly fee-waiver limit reached; request a fresh quote'
              : 'Kwiqdo Pass is no longer active; request a fresh quote',
          ...(consumed.evaluation?.passId ? { passId: consumed.evaluation.passId } : {}),
          ...(consumed.evaluation?.istMonthKey
            ? { istMonthKey: consumed.evaluation.istMonthKey }
            : {}),
        });
      }
    }
    const policy = resolveRideDispatchPolicy(env);
    const wave3 = rideWaveDefinition(policy, 3);
    const searchExpiresAt = new Date(now.getTime() + (Number(wave3?.endSec ?? 60) || 60) * 1000);
    // Phase 4/v3: snapshot pass-active on the ride date and reserve the next
    // reward (instant discount when v3 flag is on, legacy cashback otherwise).
    const discountActive = isCustomerDiscountEnabled() && Boolean(this.discount);
    let passActive = false;
    let cashbackAppliedPaise = 0;
    let discountAppliedPaise = 0;
    let discountId: string | undefined;
    let discountRuleLabel: string | undefined;
    let discountMonthlyCapPaise: number | undefined;
    let discountMonthlyUsedPaise: number | undefined;
    let discountMonthlyRemainingPaise: number | undefined;
    let savingsLines: Record<string, any>[] = [];
    if (discountActive && this.discount) {
      try {
        passActive = await this.discount.isPassActiveAt(companyId, customerId, now);
      } catch {
        passActive = false;
      }
      try {
        const applied = await this.discount.reserveForRide({
          companyId,
          customerId,
          rideId,
          farePaise: Math.max(0, Math.trunc(Number(quote.fare?.totalChargePaise) || 0)),
          now,
          ...(quote.vehicleClass ? { vehicleClass: quote.vehicleClass } : {}),
        });
        discountAppliedPaise = applied.discountAppliedPaise;
        if (discountAppliedPaise > 0) {
          discountId = applied.discountId;
          discountRuleLabel = applied.ruleLabel;
          discountMonthlyCapPaise = applied.monthlyCapPaise;
          discountMonthlyUsedPaise = applied.monthlyUsedPaise;
          discountMonthlyRemainingPaise = applied.monthlyRemainingPaise;
        }
        savingsLines = applied.savingsLines.map((line) => ({ ...line }));
      } catch {
        discountAppliedPaise = 0;
        savingsLines = [];
      }
    } else if (this.cashback) {
      try {
        passActive = await this.cashback.isPassActiveAt(companyId, customerId, now);
      } catch {
        passActive = false;
      }
      try {
        const applied = await this.cashback.reserveForRide({
          companyId,
          customerId,
          rideId,
          farePaise: Math.max(0, Math.trunc(Number(quote.fare?.totalChargePaise) || 0)),
          now,
        });
        cashbackAppliedPaise = applied.cashbackAppliedPaise;
        savingsLines = applied.savingsLines.map((line) => ({ ...line }));
      } catch {
        cashbackAppliedPaise = 0;
        savingsLines = [];
      }
    }
    let artifacts: ReturnType<typeof buildRideCreateDocument>;
    let persisted: any;
    let pickupOtp = '';
    let dropOtp = '';
    try {
      artifacts = buildRideCreateDocument({
        rideId,
        rideNumber: this.newRideNumber(now),
        customerId,
        customerUserId: String(customer.userId || '').trim() || undefined,
        quote,
        zoneSnapshot: context.zoneSnapshot,
        paymentMode: context.paymentMode,
        ...(typeof (dto as any)?.bookingPaymentMode === 'string' && String((dto as any).bookingPaymentMode).trim()
          ? { bookingPaymentMode: String((dto as any).bookingPaymentMode).trim() }
          : {}),
        pickupNote: typeof (dto as any).pickupNote === 'string' ? (dto as any).pickupNote.trim() : undefined,
        dropNote: typeof (dto as any).dropNote === 'string' ? (dto as any).dropNote.trim() : undefined,
        now,
        correlationId: options.correlationId,
        searchExpiresAt,
        passActive,
        cashbackAppliedPaise,
        discountAppliedPaise,
        ...(discountId ? { discountId } : {}),
        ...(discountRuleLabel ? { discountRuleLabel } : {}),
        ...(discountMonthlyCapPaise !== undefined ? { discountMonthlyCapPaise } : {}),
        ...(discountMonthlyUsedPaise !== undefined ? { discountMonthlyUsedPaise } : {}),
        ...(discountMonthlyRemainingPaise !== undefined ? { discountMonthlyRemainingPaise } : {}),
        savingsLines,
        ...(isScheduledRide ? { scheduledAt: scheduledDate } : {}),
      });

      // Consume the single-use quote atomically before persisting the ride.
      await this.quotes.consumeQuoteToken(quoteToken, { now, env, rideId });

      // Generate handover OTPs; only keyed hashes are persisted on the ride.
      // Scheduled rides expire from their pickup time, not booking time.
      const otpTtlSeconds = resolveRideOtpTtlSeconds(env);
      const otpExpiresAt = new Date(
        (isScheduledRide ? scheduledDate!.getTime() : now.getTime()) + otpTtlSeconds * 1000,
      );
      const pickupOtpValue = generateRideOtp({ stage: 'pickup', env });
      const dropOtpValue = generateRideOtp({ stage: 'drop', env });
      pickupOtp = pickupOtpValue;
      dropOtp = dropOtpValue;
      artifacts.doc.pickupOtpHash = hashRideOtp(
        { companyId: quote.companyId, rideId, stage: 'pickup', otp: pickupOtp },
        env,
      );
      artifacts.doc.dropOtpHash = hashRideOtp(
        { companyId: quote.companyId, rideId, stage: 'drop', otp: dropOtp },
        env,
      );
      artifacts.doc.pickupOtpExpiresAt = otpExpiresAt;
      artifacts.doc.dropOtpExpiresAt = otpExpiresAt;
      artifacts.doc.pickupOtpAttempts = 0;
      artifacts.doc.dropOtpAttempts = 0;

      persisted = await this.rides.create(artifacts.doc);
    } catch (error) {
      if (discountActive && this.discount) {
        try {
          await this.discount.reverseRideDiscount({
            companyId,
            customerId,
            rideId,
            reason: 'ride_create_failed',
            now,
          });
        } catch {
          /* reservation cleanup is best-effort */
        }
      } else if (cashbackAppliedPaise > 0 && this.cashback) {
        try {
          await this.cashback.reverseRideCashback({
            companyId,
            customerId,
            rideId,
            reason: 'ride_create_failed',
            now,
          });
        } catch {
          /* reservation cleanup is best-effort; month-end settlement handles leftovers */
        }
      }
      throw error;
    }
    const ride = toPlain(persisted) ?? artifacts.doc;
    if (this.audit) {
      await this.audit.write(artifacts.audit as any);
    }
    if (this.notifications) {
      try {
        const createdRide = ride as any;
        await this.notifications.dispatchRideLifecycleCreated({
          companyId,
          rideId,
          seq: Number(createdRide?.eventSequence ?? 1) || 1,
          status: String(createdRide?.status ?? 'searching_driver'),
          now,
          env,
        });
      } catch {
        /* booking confirmation push is best-effort; the ride is already persisted */
      }
    }
    if (this.dispatch && !isScheduledRide && options.skipDispatch !== true) {
      try {
        await this.dispatch.startDispatch({
          ride,
          companyId,
          now,
          env,
          actor: { type: 'customer', id: customerId },
        });
      } catch {
        /* ride remains searching_driver; dispatch tick can retry in Phase 2.4 */
      }
    }
    return { ...toRideDto(ride), pickupOtp, dropOtp };
  }

  /**
   * 1-tap Rebook / Return Trip: most recent completed route for this customer
   * with estimated fare and swapped reverseRoute. Never exposes another
   * customer's ride (scoped by companyId + customerId from the JWT).
   */
  async getLastRoute(customer: RideCustomerPrincipal): Promise<Record<string, any>> {
    const { companyId, customerId } = requireCustomer(customer);
    const rows = await findManyLean(
      this.rides,
      { companyId, customerId, status: 'completed' },
      undefined,
      { sort: { completedAt: -1, updatedAt: -1 }, limit: 1 },
    );
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) {
      throw new NotFoundException({
        code: 'RIDE_LAST_ROUTE_NOT_FOUND',
        reasonCode: 'NO_COMPLETED_RIDE',
        message: 'No completed ride found for last-route rebook',
      });
    }
    const toPoint = (raw: any) => {
      const src = raw && typeof raw === 'object' ? raw : {};
      const label = String(src.label ?? src.addressLabel ?? '').trim();
      return {
        lat: Number(src.lat),
        lng: Number(src.lng),
        ...(label ? { label } : {}),
        ...(src.addressLabel ? { addressLabel: String(src.addressLabel).trim() } : {}),
        ...(src.pincode ? { pincode: String(src.pincode).trim() } : {}),
      };
    };
    const fare = Number(
      row?.fareSnapshot?.totalChargePaise ??
        row?.amountPaidPaise ??
        row?.amountDuePaise ??
        0,
    );
    const route = buildLastRouteResponse({
      pickup: toPoint(row.pickup),
      drop: toPoint(row.drop),
      vehicleType: String(row.vehicleClass ?? '').trim(),
      ...(Number.isFinite(fare) && fare >= 0 ? { estimatedFarePaise: Math.round(fare) } : {}),
    });
    if (!route) {
      throw new NotFoundException({
        code: 'RIDE_LAST_ROUTE_NOT_FOUND',
        reasonCode: 'ROUTE_INCOMPLETE',
        message: 'Last completed ride has no usable pickup/drop coordinates',
      });
    }
    return route;
  }

  /**
   * Schedule a future ride through the existing signed quote + create-ride
   * pipeline (server-side pricing/zone/entitlement validation), optionally
   * persisting a Mon-Fri/custom repeat schedule for the scheduler to
   * materialize later. Idempotency is enforced by RideIdempotencyInterceptor.
   */
  async scheduleRide(
    customer: RideCustomerPrincipal,
    dto: Record<string, any>,
    options: RideCreateOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, customerId } = requireCustomer(customer);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.scheduled, env)) {
      throw new ServiceUnavailableException({
        code: 'RIDE_SCHEDULED_DISABLED',
        reasonCode: 'SCHEDULED_DISABLED',
        message: 'Scheduled rides are not enabled in this environment',
      });
    }
    const scheduledRaw = String((dto as any)?.scheduledAt ?? '').trim();
    const scheduledDate = new Date(scheduledRaw);
    if (!scheduledRaw || !Number.isFinite(scheduledDate.getTime())) {
      throw new BadRequestException({
        code: 'RIDE_SCHEDULE_INVALID',
        reasonCode: 'INVALID_SCHEDULE_TIME',
        message: 'scheduledAt must be a valid ISO timestamp',
      });
    }
    const vehicleRaw = String((dto as any)?.vehicleType ?? (dto as any)?.vehicleClass ?? '')
      .trim()
      .toUpperCase();
    if (!(RIDE_VEHICLE_CLASSES as readonly string[]).includes(vehicleRaw)) {
      throw new BadRequestException({
        code: 'RIDE_SCHEDULE_INVALID',
        reasonCode: 'INVALID_VEHICLE_TYPE',
        message: `vehicleType must be one of ${RIDE_VEHICLE_CLASSES.join(', ')}`,
      });
    }
    let repeatDays: string[] = [];
    if ((dto as any)?.repeatDays !== undefined) {
      const normalized = normalizeRepeatDays((dto as any).repeatDays);
      if (!normalized) {
        throw new BadRequestException({
          code: 'RIDE_SCHEDULE_INVALID',
          reasonCode: 'INVALID_REPEAT_DAYS',
          message: 'repeatDays must contain mon..sun values only',
        });
      }
      repeatDays = normalized;
    }
    if (repeatDays.length > 0 && !this.recurringSchedules) {
      throw new ServiceUnavailableException({
        code: 'RIDE_SCHEDULE_UNAVAILABLE',
        reasonCode: 'RECURRING_SCHEDULE_STORE_UNAVAILABLE',
        message: 'Recurring ride schedules are not available in this deployment',
      });
    }
    const toQuotePoint = (raw: any): Record<string, any> => {
      const src = raw && typeof raw === 'object' ? raw : {};
      const label = String(src.addressLabel ?? src.label ?? '').trim();
      return {
        lat: src.lat,
        lng: src.lng,
        ...(src.pincode ? { pincode: String(src.pincode).trim() } : {}),
        ...(label ? { addressLabel: label.slice(0, 200) } : {}),
      };
    };
    const pickup = toQuotePoint((dto as any)?.pickup);
    const drop = toQuotePoint((dto as any)?.drop);
    const paymentMode =
      (dto as any)?.paymentMode !== undefined && (dto as any)?.paymentMode !== null
        ? String((dto as any).paymentMode).trim()
        : undefined;
    const quote = await this.quotes.createQuote(
      {
        pickup,
        drop,
        vehicleClass: vehicleRaw,
        scheduledAt: scheduledDate.toISOString(),
        ...(paymentMode ? { paymentMode } : {}),
      } as any,
      {
        companyId,
        customer: { companyId, customerId },
        createdBy: customerId,
        now,
        env,
      },
    );
    const ride = await this.createRide(
      customer,
      {
        quoteToken: quote.quoteToken,
        ...(paymentMode ? { paymentMode } : {}),
        scheduledAt: scheduledDate.toISOString(),
      } as any,
      { now, env, ...(options.correlationId ? { correlationId: options.correlationId } : {}) },
    );
    let scheduleId: string | undefined;
    let nextOccurrenceAt: string | undefined;
    if (repeatDays.length > 0 && this.recurringSchedules) {
      scheduleId = `rs_${now.getTime().toString(36)}_${randomBytes(4).toString('hex')}`;
      nextOccurrenceAt =
        nextRepeatOccurrence({
          scheduledAt: scheduledDate,
          repeatDays,
          from: new Date(scheduledDate.getTime() + 1),
        }) ?? scheduledDate.toISOString();
      await createDoc(this.recurringSchedules, {
        scheduleId,
        companyId,
        customerId,
        pickup,
        drop,
        vehicleType: vehicleRaw,
        scheduledAt: scheduledDate,
        repeatDays,
        active: true,
        nextOccurrenceAt: new Date(nextOccurrenceAt),
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    }
    const rideId = String((ride as any)?.rideId ?? '');
    if (!rideId) {
      throw new ServiceUnavailableException({
        code: 'RIDE_SCHEDULE_FAILED',
        message: 'Scheduled ride was not created',
      });
    }
    const rideScheduled =
      (ride as any)?.scheduledAt && Number.isFinite(new Date(String((ride as any).scheduledAt)).getTime())
        ? new Date(String((ride as any).scheduledAt)).toISOString()
        : scheduledDate.toISOString();
    if (this.audit) {
      try {
        await this.audit.write({
          companyId,
          actorId: customerId,
          action: 'rides.schedule.created',
          entity: 'rides.ride',
          entityId: rideId,
          after: {
            rideId,
            scheduledAt: rideScheduled,
            vehicleType: vehicleRaw,
            repeatDays,
            ...(scheduleId ? { scheduleId, nextOccurrenceAt } : {}),
          },
        });
      } catch {
        /* audit best-effort */
      }
    }
    return {
      rideId,
      status: String((ride as any)?.status ?? 'scheduled'),
      scheduledAt: rideScheduled,
      vehicleType: String((ride as any)?.vehicleClass ?? vehicleRaw),
      recurring: Boolean(scheduleId),
      ...(scheduleId ? { scheduleId } : {}),
      repeatDays,
      ...(nextOccurrenceAt ? { nextOccurrenceAt } : {}),
      ...(quote.cancellationDisclosure
        ? { cancellationDisclosure: String(quote.cancellationDisclosure) }
        : {}),
    };
  }

  async listMyRides(
    customer: RideCustomerPrincipal,
    query: { page?: number; limit?: number } = {},
  ): Promise<Record<string, any>[]> {
    const { companyId, customerId } = requireCustomer(customer);
    const page = Math.max(1, Math.trunc(Number(query?.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(query?.limit) || 20)));
    let rows: any[];
    try {
      let queryBuilder: any = (this.rides as any).find({ companyId, customerId });
      if (queryBuilder?.sort) queryBuilder = queryBuilder.sort({ createdAt: -1 });
      if (queryBuilder?.skip) queryBuilder = queryBuilder.skip((page - 1) * limit);
      if (queryBuilder?.limit) queryBuilder = queryBuilder.limit(limit);
      if (queryBuilder?.lean) queryBuilder = queryBuilder.lean();
      const result = await queryBuilder;
      rows = (Array.isArray(result) ? result : result ? [result] : []).map((row: any) => toPlain(row));
    } catch {
      rows = await findManyLean(this.rides, { companyId, customerId }, undefined, {
        sort: { createdAt: -1 },
        limit,
      });
    }
    const viewNow = new Date();
    return Promise.all(
      rows.map((row) => this.withCaptainTrustFlag(toRideDto(row, { now: viewNow }), companyId)),
    );
  }

  async getMyRide(customer: RideCustomerPrincipal, rideId: string): Promise<Record<string, any>> {
    const { companyId, customerId } = requireCustomer(customer);
    const id = String(rideId || '').trim();
    if (!id) throw new BadRequestException('rideId is required');
    const ride = await findOneLean(this.rides, { companyId, rideId: id });
    if (!ride) throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId: id });
    if (String(ride.customerId || '') !== customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Not allowed to access this ride' });
    }
    return this.withCaptainTrustFlag(toRideDto(ride, { now: new Date() }), companyId);
  }

  /**
   * Reissue a pickup or drop OTP by rotating its HMAC hash (B0-3).
   * Previous OTP becomes invalid immediately. Raw OTP is never persisted, logged, or audited.
   */
  async reissueOtp(
    customer: RideCustomerPrincipal,
    rideId: string,
    stageInput: unknown,
    options: RideCreateOptions = {},
  ): Promise<{ otp: string; stage: RideOtpStage; expiresAt: string; attemptsRemaining: number }> {
    const { companyId, customerId } = requireCustomer(customer);
    const id = String(rideId || '').trim();
    if (!id) throw new BadRequestException('rideId is required');
    const stage = String(stageInput ?? '').trim().toLowerCase() as RideOtpStage;
    if (stage !== 'pickup' && stage !== 'drop') {
      throw new BadRequestException('stage must be pickup or drop');
    }

    const ride = await findOneLean(this.rides, { companyId, rideId: id });
    if (!ride) throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId: id });
    if (String(ride.customerId || '') !== customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Not allowed to access this ride' });
    }

    const status = String(ride.status || '').trim();
    const allowedStatuses =
      stage === 'pickup'
        ? new Set(['driver_assigned', 'en_route_pickup', 'arrived_pickup'])
        : new Set(['in_progress', 'arrived_drop']);

    if (!allowedStatuses.has(status)) {
      throw new ConflictException({
        code: 'RIDE_OTP_STAGE_NOT_ACTIVE',
        message: `${stage} OTP cannot be reissued while ride is in status '${status}'`,
      });
    }

    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const ttlSeconds = resolveRideOtpTtlSeconds(env);
    const maxAttempts = resolveRideOtpMaxAttempts(env);
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    const otp = generateRideOtp({ stage, env });
    const hash = hashRideOtp({ companyId, rideId: id, stage, otp }, env);

    const setFields =
      stage === 'pickup'
        ? {
            pickupOtpHash: hash,
            pickupOtpExpiresAt: expiresAt,
            pickupOtpAttempts: 0,
            updatedAt: now,
          }
        : {
            dropOtpHash: hash,
            dropOtpExpiresAt: expiresAt,
            dropOtpAttempts: 0,
            updatedAt: now,
          };

    await updateOneModel(this.rides, { companyId, rideId: id }, { $set: setFields });

    if (this.audit) {
      await this.audit.write({
        companyId,
        actorId: customerId,
        actorRole: 'customer',
        action: 'rides.ride.otp_reissued',
        entity: 'rides.ride',
        entityId: id,
        meta: { stage },
      } as any);
    }

    return {
      otp,
      stage,
      expiresAt: expiresAt.toISOString(),
      attemptsRemaining: maxAttempts,
    };
  }
}
