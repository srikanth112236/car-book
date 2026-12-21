import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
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
import { isRideZoneResolutionFailure } from '../zones/ride-zone.rules';
import {
  buildRideCreateDocument,
  resolveRideCreateContext,
} from './ride-create.rules';
import { resolveRideDispatchPolicy, rideWaveDefinition } from '../dispatch/ride-dispatch.rules';
import { RideDispatchService } from '../dispatch/ride-dispatch.service';
import {
  generateRideOtp,
  hashRideOtp,
  resolveRideOtpTtlSeconds,
} from '../trip/ride-otp.rules';
import { Ride, type RideDocument } from './schemas/ride.schema';
import {
  findManyLean,
  findOneLean,
  normalizeNow,
  toPlain,
} from './ride-store.utils';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import { toRideDto } from './ride-view';

export interface RideCreateOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  correlationId?: string;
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
  ) {}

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
              ? 'WheelHouse Pass monthly fee-waiver limit reached; request a fresh quote'
              : 'WheelHouse Pass is no longer active; request a fresh quote',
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
    const artifacts = buildRideCreateDocument({
      rideId,
      rideNumber: this.newRideNumber(now),
      customerId,
      customerUserId: String(customer.userId || '').trim() || undefined,
      quote,
      zoneSnapshot: context.zoneSnapshot,
      paymentMode: context.paymentMode,
      pickupNote: typeof (dto as any).pickupNote === 'string' ? (dto as any).pickupNote.trim() : undefined,
      dropNote: typeof (dto as any).dropNote === 'string' ? (dto as any).dropNote.trim() : undefined,
      now,
      correlationId: options.correlationId,
      searchExpiresAt,
    });

    // Consume the single-use quote atomically before persisting the ride.
    await this.quotes.consumeQuoteToken(quoteToken, { now, env, rideId });

    // Generate handover OTPs; only keyed hashes are persisted on the ride.
    const otpTtlSeconds = resolveRideOtpTtlSeconds(env);
    const otpExpiresAt = new Date(now.getTime() + otpTtlSeconds * 1000);
    const pickupOtp = generateRideOtp({ stage: 'pickup', env });
    const dropOtp = generateRideOtp({ stage: 'drop', env });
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

    const persisted = await this.rides.create(artifacts.doc);
    const ride = toPlain(persisted) ?? artifacts.doc;
    if (this.audit) {
      await this.audit.write(artifacts.audit as any);
    }
    if (this.dispatch) {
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
    return { ...toRideDto(ride), pickupOtp };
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
    return rows.map((row) => toRideDto(row, { now: viewNow }));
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
    return toRideDto(ride, { now: new Date() });
  }
}
