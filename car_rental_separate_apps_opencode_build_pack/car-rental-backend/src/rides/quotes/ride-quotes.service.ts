import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import type { RideQuoteRequestDto, RideQuoteResponseDto } from '../contracts/ride.dto';
import { RIDES_CONTRACT_VERSION } from '../contracts/ride-contract-headers';
import type { RideFareBreakdownPaise } from '../pricing/ride-fare.rules';
import { calculateRideFare } from '../pricing/ride-fare.rules';
import { normalizeRateCardVehicleClass } from '../ratecards/ride-ratecard.rules';
import { pickActiveRateCard } from '../ratecards/ride-ratecard.rules';
import { RideRateCard, RideRateCardDocument } from '../ratecards/schemas/ride-rate-card.schema';
import { RideZonesService } from '../zones/ride-zones.service';
import { isRideZoneResolutionFailure } from '../zones/ride-zone.rules';
import { assertRideZonePaymentModeAllowedForCreate } from '../finance/ride-launch-gating.rules';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';
import { RidePassEntitlementService } from '../pass/ride-pass-entitlement.service';
import { DeliveryDistanceService } from '../../delivery/address/delivery-distance.service';
import { RideQuote, RideQuoteDocument } from './schemas/ride-quote.schema';
import {
  isValidRideQuoteTokenPayload,
  normalizeRideQuotePaymentMode,
  normalizeRideQuotePoint,
  resolveRideQuoteSecret,
  resolveRideQuoteTtlSeconds,
  type RideQuotePoint,
  type RideQuoteTokenPayload,
} from './ride-quote.rules';

export interface CreateRideQuoteOptions {
  companyId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  ttlSeconds?: number;
  /** Phase 6 pass entitlement hooks (public quote defaults both false). */
  passApplied?: boolean;
  platformFeeWaived?: boolean;
  createdBy?: string;
  /**
   * Verified customer principal when a customer bearer accompanies the quote
   * request (Phase 6.2). Only same-company customers are evaluated for the
   * active pass platform-fee waiver; the quote is bound to the customer id.
   */
  customer?: { companyId: string; customerId: string };
}

export interface RideQuoteVerifyOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface ConsumeRideQuoteOptions extends RideQuoteVerifyOptions {
  rideId?: string;
  session?: any;
}

export interface VerifiedRideQuote {
  quoteId: string;
  companyId: string;
  customerId?: string;
  zoneId: string;
  cityTier?: string;
  vehicleClass: string;
  paymentMode?: string;
  pickup: Record<string, any>;
  drop: Record<string, any>;
  distanceKm: number;
  durationMin: number;
  approximate: boolean;
  distanceSource: string;
  rateCardId: string;
  rateCardVersion: number;
  rateCardSnapshot: Record<string, any>;
  fare: RideFareBreakdownPaise;
  commissionBasePaise: number;
  applied: Record<string, any>;
  passApplied: boolean;
  platformFeeWaived: boolean;
  allowedPaymentModes: string[];
  cancellationPolicy: Record<string, any>;
  contractVersion?: string;
  expiresAt: string;
  usedAt: string | null;
  rideId?: string;
  quoteToken: string;
}

function invalidQuote(): BadRequestException {
  return new BadRequestException({ code: 'RIDE_QUOTE_INVALID', message: 'Quote token is invalid' });
}

function expiredQuote(): ConflictException {
  return new ConflictException({
    code: 'RIDE_QUOTE_EXPIRED',
    message: 'Quote token has expired; request a new quote',
  });
}

function usedQuote(): ConflictException {
  return new ConflictException({
    code: 'RIDE_QUOTE_ALREADY_USED',
    message: 'Quote token has already been used',
  });
}

/**
 * Local Rides transparent quote service (Phase 1.4):
 * - resolves active zone (pincode/polygon), routing road km/duration (fail
 *   closed when unavailable unless the zone explicitly allows approximate
 *   fallback), and active rate card (zone-specific > city tier).
 * - calculates the immutable paise fare via calculateRideFare.
 * - issues an HMAC-SHA256 signed, single-use quote token with TTL (300s
 *   default, max 600s) and persists only its SHA-256 hash + immutable snapshot.
 * - verifyQuoteToken / consumeQuoteToken are internal APIs used by Phase 2
 *   ride creation (atomic one-use consumption via usedAt:null update).
 */
@Injectable()
export class RideQuotesService {
  constructor(
    @InjectModel(RideQuote.name) private readonly quotes: Model<RideQuoteDocument>,
    @InjectModel(RideRateCard.name) private readonly rateCards: Model<RideRateCardDocument>,
    private readonly zones: RideZonesService,
    private readonly distance: DeliveryDistanceService,
    @Optional() private readonly passes?: RidePassEntitlementService,
  ) {}

  private newQuoteId(now: Date): string {
    return `rq_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private signPayload(payload: RideQuoteTokenPayload, env: NodeJS.ProcessEnv): string {
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = createHmac('sha256', resolveRideQuoteSecret(env)).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  private parseAndVerifyToken(token: string, env: NodeJS.ProcessEnv): RideQuoteTokenPayload {
    if (typeof token !== 'string' || token.length < 10 || token.length > 4096) throw invalidQuote();
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw invalidQuote();
    const [body, sig] = parts;
    const expected = createHmac('sha256', resolveRideQuoteSecret(env)).update(body).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw invalidQuote();
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      throw invalidQuote();
    }
    if (!isValidRideQuoteTokenPayload(parsed)) throw invalidQuote();
    return parsed;
  }

  private snapshotRateCard(card: any): Record<string, any> {
    const src = typeof card?.toObject === 'function' ? card.toObject() : card;
    return {
      rateCardId: src.rateCardId,
      version: Number(src.version),
      ...(src.zoneId ? { zoneId: src.zoneId } : {}),
      ...(src.cityTier ? { cityTier: src.cityTier } : {}),
      vehicleClass: src.vehicleClass,
      currency: src.currency ?? 'INR',
      ...(src.effectiveFrom ? { effectiveFrom: new Date(src.effectiveFrom).toISOString() } : {}),
      ...(src.effectiveTo ? { effectiveTo: new Date(src.effectiveTo).toISOString() } : {}),
      baseFarePaise: Number(src.baseFarePaise),
      includedKm: Number(src.includedKm ?? 0),
      perKmPaise: Number(src.perKmPaise),
      perMinPaise: Number(src.perMinPaise ?? 0),
      minFarePaise: Number(src.minFarePaise),
      nightWindow: src.nightWindow ?? { start: '22:00', end: '05:00' },
      nightMultiplierBps: Number(src.nightMultiplierBps ?? 10000),
      waitingFreeMinutes: Number(src.waitingFreeMinutes ?? 5),
      waitingPerMinPaise: Number(src.waitingPerMinPaise ?? 0),
      freePickupKm: Number(src.freePickupKm ?? 2),
      pickupPerKmPaise: Number(src.pickupPerKmPaise ?? 0),
      platformFeePaise: Number(src.platformFeePaise ?? 300),
      taxPct: Number(src.taxPct ?? 0),
      active: src.active !== false,
    };
  }

  async createQuote(
    input: RideQuoteRequestDto | Record<string, any>,
    options: CreateRideQuoteOptions = {},
  ): Promise<RideQuoteResponseDto> {
    const env = options.env ?? process.env;
    const now = options.now ?? new Date();
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException('Quote request body is required');
    }
    const vehicleClass = normalizeRateCardVehicleClass((input as any).vehicleClass);
    const paymentMode = normalizeRideQuotePaymentMode((input as any).paymentMode);
    const pickup: RideQuotePoint = normalizeRideQuotePoint((input as any).pickup, 'pickup');
    const drop: RideQuotePoint = normalizeRideQuotePoint((input as any).drop, 'drop');

    const resolvedZone = await this.zones.resolveZoneForTrip(pickup, drop, { companyId: options.companyId });
    if (isRideZoneResolutionFailure(resolvedZone)) {
      throw new UnprocessableEntityException({
        code: 'RIDE_ZONE_NOT_SERVICEABLE',
        reasonCode: resolvedZone.reasonCode,
        message: 'Pickup or drop is outside active ride zones',
        ...(resolvedZone.pickupZone?.zoneId ? { zoneId: String(resolvedZone.pickupZone.zoneId) } : {}),
      });
    }
    const zone = resolvedZone.zone;
    const companyId = String(zone.companyId);
    const zoneId = String(zone.zoneId);
    const enabledVehicleClasses = (zone.enabledVehicleClasses ?? []).map(String);
    if (!enabledVehicleClasses.includes(vehicleClass)) {
      throw new UnprocessableEntityException({
        code: 'RIDE_VEHICLE_CLASS_NOT_ENABLED',
        reasonCode: 'VEHICLE_CLASS_NOT_ENABLED',
        message: `Vehicle class ${vehicleClass} is not enabled in zone ${zoneId}`,
        enabledVehicleClasses,
      });
    }
    const allowedPaymentModes = (zone.paymentMethods ?? ['online']).map(String);
    if (paymentMode && !allowedPaymentModes.includes(paymentMode)) {
      throw new UnprocessableEntityException({
        code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
        reasonCode: 'PAYMENT_MODE_NOT_ALLOWED',
        message: `Payment mode ${paymentMode} is not allowed in zone ${zoneId}`,
        allowedPaymentModes,
      });
    }
    if (paymentMode) {
      assertRideZonePaymentModeAllowedForCreate(paymentMode, zone.launchConfig, env);
    }

    let route: any;
    try {
      route = await this.distance.route(
        { lat: pickup.lat, lng: pickup.lng },
        { lat: drop.lat, lng: drop.lng },
        { allowApproximate: zone.fallbackDistanceAllowed === true, env },
      );
    } catch (error) {
      throw new ServiceUnavailableException({
        code: 'RIDE_ROUTING_UNAVAILABLE',
        message: 'Routing provider unavailable; no fare quote was issued',
      });
    }
    const rawDistance = Number(route?.distanceKm);
    const rawDuration = Number(route?.durationMin);
    if (
      !route ||
      !Number.isFinite(rawDistance) ||
      !Number.isFinite(rawDuration) ||
      rawDistance < 0 ||
      rawDuration < 0
    ) {
      throw new ServiceUnavailableException({
        code: 'RIDE_ROUTING_UNAVAILABLE',
        message: 'Routing provider returned invalid distance/duration; no fare quote was issued',
      });
    }
    const distanceKm = Math.round(rawDistance * 100) / 100;
    const durationMin = Math.max(0, Math.round(rawDuration));
    const maxRoadKm = Number(zone.maxRoadKm);
    if (Number.isFinite(maxRoadKm) && maxRoadKm > 0 && distanceKm > maxRoadKm) {
      throw new UnprocessableEntityException({
        code: 'RIDE_ZONE_NOT_SERVICEABLE',
        reasonCode: 'MAX_ROAD_KM_EXCEEDED',
        message: `Trip distance ${distanceKm} km exceeds zone limit ${maxRoadKm} km`,
        maxRoadKm,
        distanceKm,
      });
    }

    const cardRows: any[] = (await this.rateCards.find({ companyId, vehicleClass, active: true }).lean()) ?? [];
    const card = pickActiveRateCard(cardRows, {
      zoneId,
      cityTier: zone.tier,
      vehicleClass,
      at: now,
    });
    if (!card) {
      throw new ServiceUnavailableException({
        code: 'RIDE_RATE_CARD_NOT_CONFIGURED',
        message: `No active rate card is configured for zone ${zoneId} / ${vehicleClass}`,
      });
    }
    const rateCardSnapshot = this.snapshotRateCard(card);
    let platformFeeWaived = options.platformFeeWaived === true;
    let passApplied = options.passApplied === true || platformFeeWaived;
    let quoteCustomerId: string | undefined;
    if (options.customer && String(options.customer.companyId) === String(companyId)) {
      if (passApplied) quoteCustomerId = String(options.customer.customerId);
      // Phase 6.2: evaluate the active pass fee-waiver quota at quote time.
      // The entitlement is consumed atomically at ride creation (the quote is
      // only an estimate); create fails closed if the quota was used/expired.
      if (this.passes && isRideFeatureEnabled(RIDES_FEATURE_FLAGS.pass, env)) {
        const benefit = await this.passes.evaluateBenefit({
          companyId,
          customerId: options.customer.customerId,
          metric: 'fee_waived_ride',
          now,
          env,
        });
        if (benefit.evaluation.allowed) {
          passApplied = true;
          platformFeeWaived = true;
          quoteCustomerId = String(options.customer.customerId);
        }
      }
    }
    const calculation = calculateRideFare({
      rateCard: rateCardSnapshot as any,
      roadKm: distanceKm,
      durationMin,
      platformFeeWaived,
      at: now,
    });
    const fare = calculation.fare;
    const rateCardId = String(rateCardSnapshot.rateCardId);
    const rateCardVersion = Number(rateCardSnapshot.version);
    const cancellationPolicy = zone.cancellationPolicy ?? {};

    const quoteId = this.newQuoteId(now);
    const ttlSeconds = resolveRideQuoteTtlSeconds(env, options.ttlSeconds);
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    const payload: RideQuoteTokenPayload = {
      v: 1,
      quoteId,
      companyId,
      ...(quoteCustomerId ? { customerId: quoteCustomerId } : {}),
      zoneId,
      vehicleClass,
      ...(paymentMode ? { paymentMode } : {}),
      distanceKm,
      durationMin,
      rateCardId,
      rateCardVersion,
      fareSubtotalPaise: fare.fareSubtotalPaise,
      platformFeeChargePaise: fare.platformFeeChargePaise,
      totalChargePaise: fare.totalChargePaise,
      iat: now.getTime(),
      exp: expiresAt.getTime(),
    };
    const quoteToken = this.signPayload(payload, env);
    const tokenHash = this.hashToken(quoteToken);

    await this.quotes.create({
      quoteId,
      tokenHash,
      companyId,
      ...(quoteCustomerId ? { customerId: quoteCustomerId } : {}),
      zoneId,
      cityTier: zone.tier,
      vehicleClass,
      ...(paymentMode ? { paymentMode } : {}),
      pickup,
      drop,
      distanceKm,
      durationMin,
      approximate: Boolean(route.approximate),
      distanceSource: String(route.source || route.basis || 'unknown'),
      rateCardId,
      rateCardVersion,
      rateCardSnapshot,
      fareSnapshot: fare,
      commissionBasePaise: calculation.commissionBasePaise,
      appliedSnapshot: calculation.applied,
      passApplied,
      platformFeeWaived,
      allowedPaymentModes,
      cancellationPolicy,
      contractVersion: RIDES_CONTRACT_VERSION,
      expiresAt,
      createdBy: options.createdBy ?? 'public',
    });

    return {
      quoteId,
      quoteToken,
      expiresAt: expiresAt.toISOString(),
      zoneId,
      vehicleClass,
      distanceKm,
      durationMin,
      approximate: Boolean(route.approximate),
      fare,
      rateCardId,
      rateCardVersion,
      passApplied,
      allowedPaymentModes,
      cancellationPolicy,
      contractVersion: RIDES_CONTRACT_VERSION,
    };
  }

  private recordToVerified(record: any, quoteToken: string): VerifiedRideQuote {
    return {
      quoteId: record.quoteId,
      companyId: record.companyId,
      ...(record.customerId ? { customerId: String(record.customerId) } : {}),
      zoneId: record.zoneId,
      ...(record.cityTier ? { cityTier: record.cityTier } : {}),
      vehicleClass: record.vehicleClass,
      ...(record.paymentMode ? { paymentMode: record.paymentMode } : {}),
      pickup: record.pickup ?? {},
      drop: record.drop ?? {},
      distanceKm: Number(record.distanceKm ?? 0),
      durationMin: Number(record.durationMin ?? 0),
      approximate: Boolean(record.approximate),
      distanceSource: String(record.distanceSource ?? 'unknown'),
      rateCardId: record.rateCardId,
      rateCardVersion: Number(record.rateCardVersion),
      rateCardSnapshot: record.rateCardSnapshot ?? {},
      fare: record.fareSnapshot,
      commissionBasePaise: Number(record.commissionBasePaise ?? 0),
      applied: record.appliedSnapshot ?? {},
      passApplied: Boolean(record.passApplied),
      platformFeeWaived: Boolean(record.platformFeeWaived),
      allowedPaymentModes: [...(record.allowedPaymentModes ?? [])],
      cancellationPolicy: record.cancellationPolicy ?? {},
      ...(record.contractVersion ? { contractVersion: record.contractVersion } : {}),
      expiresAt: new Date(record.expiresAt).toISOString(),
      usedAt: record.usedAt ? new Date(record.usedAt).toISOString() : null,
      ...(record.rideId ? { rideId: String(record.rideId) } : {}),
      quoteToken,
    };
  }

  /** Verify signature, stored hash, immutable snapshot and expiry. Read-only. */
  async verifyQuoteToken(token: string, options: RideQuoteVerifyOptions = {}): Promise<VerifiedRideQuote> {
    const env = options.env ?? process.env;
    const now = options.now ?? new Date();
    const payload = this.parseAndVerifyToken(token, env);
    if (Number(payload.exp) <= now.getTime()) throw expiredQuote();
    const record: any = await this.quotes.findOne({ quoteId: payload.quoteId }).lean();
    if (!record) throw invalidQuote();
    const storedHash = String(record.tokenHash || '');
    const expectedHash = this.hashToken(token);
    const a = Buffer.from(storedHash, 'utf8');
    const b = Buffer.from(expectedHash, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw invalidQuote();
    const mismatch =
      String(record.companyId) !== String(payload.companyId) ||
      String(record.customerId || '') !== String(payload.customerId || '') ||
      String(record.zoneId) !== String(payload.zoneId) ||
      String(record.vehicleClass) !== String(payload.vehicleClass) ||
      String(record.rateCardId) !== String(payload.rateCardId) ||
      Number(record.rateCardVersion) !== Number(payload.rateCardVersion) ||
      Number(record.fareSnapshot?.fareSubtotalPaise) !== Number(payload.fareSubtotalPaise) ||
      Number(record.fareSnapshot?.platformFeeChargePaise) !== Number(payload.platformFeeChargePaise) ||
      Number(record.fareSnapshot?.totalChargePaise) !== Number(payload.totalChargePaise) ||
      (payload.paymentMode !== undefined && String(record.paymentMode || '') !== String(payload.paymentMode));
    if (mismatch) throw invalidQuote();
    const recordExpiry = new Date(record.expiresAt).getTime();
    if (!Number.isFinite(recordExpiry) || recordExpiry <= now.getTime()) throw expiredQuote();
    if (record.usedAt) throw usedQuote();
    return this.recordToVerified(record, token);
  }

  /** Verify + atomically mark the quote used; exactly one caller can consume it. */
  async consumeQuoteToken(token: string, options: ConsumeRideQuoteOptions = {}): Promise<VerifiedRideQuote> {
    const now = options.now ?? new Date();
    const verified = await this.verifyQuoteToken(token, options);
    const update: Record<string, any> = { usedAt: now };
    if (options.rideId) update.rideId = String(options.rideId);
    const result: any = await this.quotes.updateOne(
      { quoteId: verified.quoteId, usedAt: null, expiresAt: { $gt: now } },
      { $set: update },
      options.session ? { session: options.session } : undefined,
    );
    const modified = Number(result?.modifiedCount ?? result?.nModified ?? 0);
    if (modified !== 1) throw usedQuote();
    return {
      ...verified,
      usedAt: now.toISOString(),
      ...(options.rideId ? { rideId: String(options.rideId) } : {}),
    };
  }

  /** Read-only persisted quote snapshot (stored token hash never returned). */
  async getQuoteSnapshot(quoteId: string) {
    const id = String(quoteId ?? '').trim();
    if (!id) throw new BadRequestException('quoteId is required');
    const record: any = await this.quotes.findOne({ quoteId: id }).lean();
    if (!record) throw new NotFoundException('Quote not found');
    const verified = this.recordToVerified(record, '');
    const { quoteToken: _omit, ...snapshot } = verified;
    return snapshot;
  }
}
