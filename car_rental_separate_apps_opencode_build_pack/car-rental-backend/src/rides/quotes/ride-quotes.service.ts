import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import type {
  RideQuoteRequestDto,
  RideQuoteResponseDto,
  RideSavingsLineDto,
} from '../contracts/ride.dto';
import { RIDES_CONTRACT_VERSION } from '../contracts/ride-contract-headers';
import type { RideFareBreakdownPaise } from '../pricing/ride-fare.rules';
import { calculateRideFare } from '../pricing/ride-fare.rules';
import { buildKwiqdoFareBreakdown } from '../pricing/ride-fare-breakdown.rules';
import {
  calculateRentalPackageFare,
  normalizeRentalPackageCode,
  normalizeRideType,
  type RentalSnapshot,
} from '../pricing/ride-rental.rules';
import { normalizeRateCardVehicleClass } from '../ratecards/ride-ratecard.rules';
import { pickActiveRateCard } from '../ratecards/ride-ratecard.rules';
import { RideRateCard, RideRateCardDocument } from '../ratecards/schemas/ride-rate-card.schema';
import { RideZonesService } from '../zones/ride-zones.service';
import { isRideZoneResolutionFailure } from '../zones/ride-zone.rules';
import { assertRideZonePaymentModeAllowedForCreate } from '../finance/ride-launch-gating.rules';
import {
  computeRideBookingSplit,
  normalizeRideBookingPaymentMode,
  type RideBookingPaymentMode,
} from '../finance/ride-booking-split.rules';
import { computeKwiqdoRideCommission } from '../pricing/ride-kwiqdo.rules';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';
import { RidePassEntitlementService } from '../pass/ride-pass-entitlement.service';
import { resolveRidePassPlanConfig } from '../pass/ride-pass.rules';
import { CustomerCashbackService } from '../../delivery/rewards/customer-cashback.service';
import { CustomerDiscountService } from '../../delivery/rewards/customer-discount.service';
import { isCustomerDiscountEnabled } from '../../delivery/rewards/rewards-feature-flags';
import { DeliveryDistanceService } from '../../delivery/address/delivery-distance.service';
import { RideQuote, RideQuoteDocument } from './schemas/ride-quote.schema';
import { validateScheduledAt } from '../scheduling/ride-scheduling.rules';
import {
  DEFAULT_EXTRA_STOP_FEE_PAISE,
  isValidRideQuoteTokenPayload,
  normalizeRideQuotePaymentMode,
  normalizeRideQuotePoint,
  normalizeRideQuoteStops,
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
  /** Booking payment structure: split_70_30 (default) or online_100. */
  bookingPaymentMode?: RideBookingPaymentMode;
  splitSnapshot?: Record<string, any>;
  pickup: Record<string, any>;
  drop: Record<string, any>;
  stops?: Record<string, any>[];
  scheduledAt?: string;
  cancellationDisclosure?: string;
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
  cashbackAppliedPaise?: number;
  discountAppliedPaise?: number;
  discountRuleLabel?: string;
  discountMonthlyCapPaise?: number;
  discountMonthlyUsedPaise?: number;
  discountMonthlyRemainingPaise?: number;
  savingsLines?: Record<string, any>[];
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
export class RideQuotesService implements OnModuleInit {
  private readonly logger = new Logger(RideQuotesService.name);

  constructor(
    @InjectModel(RideQuote.name) private readonly quotes: Model<RideQuoteDocument>,
    @InjectModel(RideRateCard.name) private readonly rateCards: Model<RideRateCardDocument>,
    private readonly zones: RideZonesService,
    private readonly distance: DeliveryDistanceService,
    @Optional() private readonly passes?: RidePassEntitlementService,
    @Optional() private readonly cashback?: CustomerCashbackService,
    @Optional() private readonly discount?: CustomerDiscountService,
  ) {}

  /**
   * Non-production bootstrap: ensures active ride zones (major Indian metros +
   * India-wide staging fallback) and all 9 vehicle-class rate cards exist so
   * staging/dev apps can quote and book rides from any location without manual
   * DB seeding. Strictly skipped when NODE_ENV=production.
   */
  async onModuleInit(): Promise<void> {
    if (String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production') return;
    const companyId = String(process.env.CUSTOMER_SIGNUP_COMPANY_ID || 'comp_demo_seed01').trim() || 'comp_demo_seed01';
    try {
      const db = this.rateCards?.db;
      if (!db?.collection) return;

      const classes = [
        'SCOOTY', 'BIKE_LITE', 'BIKE', 'E_AUTO', 'AUTO',
        'CAB_ECONOMY', 'CAB_MINI', 'CAB_PRIME', 'CAB_SUV',
      ];
      const poly = (a: number, b: number, c: number, d: number) => ({
        type: 'Polygon',
        coordinates: [[[a, b], [c, b], [c, d], [a, d], [a, b]]],
      });
      const defaultZones = [
        {
          zoneId: 'zone_sss_ap',
          name: 'Somandepalli - Penukonda - Hindupur - KIA',
          city: 'Penukonda',
          tier: 'tier_2',
          bbox: { minLng: 77.15, minLat: 13.70, maxLng: 78.10, maxLat: 14.55 },
          pincodes: [
            '515122', '515110', '515164', '515201', '515211', '515212',
            '515231', '515241', '515261', '515271', '515331', '515134',
            '515144', '515124', '515101', '515154', '515281', '515291',
            '515301', '515311', '515321',
          ],
        },
        { zoneId: 'zone_hyd', name: 'Hyderabad Metro', city: 'Hyderabad', tier: 'tier_1', bbox: { minLng: 78.15, minLat: 17.15, maxLng: 78.75, maxLat: 17.65 }, pincodes: [] },
        { zoneId: 'zone_blr', name: 'Bengaluru Metro', city: 'Bengaluru', tier: 'tier_1', bbox: { minLng: 77.35, minLat: 12.75, maxLng: 77.85, maxLat: 13.20 }, pincodes: [] },
        { zoneId: 'zone_bom', name: 'Mumbai Metro', city: 'Mumbai', tier: 'tier_1', bbox: { minLng: 72.70, minLat: 18.85, maxLng: 73.15, maxLat: 19.35 }, pincodes: [] },
        { zoneId: 'zone_del', name: 'Delhi NCR', city: 'Delhi', tier: 'tier_1', bbox: { minLng: 76.80, minLat: 28.35, maxLng: 77.55, maxLat: 28.90 }, pincodes: [] },
        { zoneId: 'zone_maa', name: 'Chennai Metro', city: 'Chennai', tier: 'tier_1', bbox: { minLng: 80.00, minLat: 12.80, maxLng: 80.40, maxLat: 13.25 }, pincodes: [] },
        { zoneId: 'zone_pnq', name: 'Pune Metro', city: 'Pune', tier: 'tier_1', bbox: { minLng: 73.65, minLat: 18.35, maxLng: 74.05, maxLat: 18.70 }, pincodes: [] },
        { zoneId: 'zone_vga', name: 'Vijayawada', city: 'Vijayawada', tier: 'tier_2', bbox: { minLng: 80.45, minLat: 16.35, maxLng: 80.85, maxLat: 16.65 }, pincodes: [] },
        { zoneId: 'zone_vtz', name: 'Visakhapatnam', city: 'Visakhapatnam', tier: 'tier_2', bbox: { minLng: 83.10, minLat: 17.55, maxLng: 83.50, maxLat: 17.90 }, pincodes: [] },
        { zoneId: 'zone_india_staging', name: 'India Staging Fallback', city: 'India', tier: 'tier_2', bbox: { minLng: 68.0, minLat: 6.5, maxLng: 97.5, maxLat: 35.5 }, pincodes: [] },
      ];
      const presets: Record<string, [number, number, number, number, number]> = {
        SCOOTY: [2000, 2, 900, 100, 2500],
        BIKE_LITE: [1600, 2, 750, 100, 2000],
        BIKE: [2000, 2, 900, 100, 2500],
        E_AUTO: [2600, 2, 1150, 150, 3000],
        AUTO: [3000, 2, 1300, 150, 3500],
        CAB_ECONOMY: [6000, 1, 1400, 150, 7000],
        CAB_MINI: [7000, 1, 1600, 150, 8000],
        CAB_PRIME: [8000, 1, 2100, 200, 9000],
        CAB_SUV: [10000, 1, 3200, 250, 12000],
      };
      const now = new Date();
      for (const z of defaultZones) {
        await db.collection('ridezones').updateOne(
          { companyId, zoneId: z.zoneId },
          {
            $setOnInsert: {
              ...z,
              companyId,
              polygonGeoJson: poly(z.bbox.minLng, z.bbox.minLat, z.bbox.maxLng, z.bbox.maxLat),
              maxRoadKm: 120,
              enabledVehicleClasses: classes,
              paymentMethods: ['online', 'cash'],
              fallbackDistanceAllowed: true,
              commissionRuleRef: 'marginal_15_12_10_v1',
              serviceHours: {},
              supportCoverageWindow: {},
              permitFlags: {},
              cancellationPolicy: {},
              minimumSupply: {},
              active: true,
              createdAt: now,
              updatedAt: now,
            },
          },
          { upsert: true },
        );
      }
      for (const tier of ['tier_1', 'tier_2', 'tier_3']) {
        for (const vc of classes) {
          const [base, inc, km, min, floor] = presets[vc];
          const rateCardId = `rc_${tier}_${vc.toLowerCase()}`;
          await db.collection('ride_ratecards').updateOne(
            { companyId, rateCardId, version: 1 },
            {
              $setOnInsert: {
                companyId,
                rateCardId,
                version: 1,
                currency: 'INR',
                cityTier: tier,
                vehicleClass: vc,
                baseFarePaise: base,
                includedKm: inc,
                perKmPaise: km,
                perMinPaise: min,
                minFarePaise: floor,
                nightWindow: { start: '22:00', end: '05:00' },
                nightMultiplierBps: 12500,
                waitingFreeMinutes: 5,
                waitingPerMinPaise: 100,
                freePickupKm: 2,
                pickupPerKmPaise: 300,
                platformFeePaise: 300,
                taxPct: 0,
                active: true,
                createdAt: now,
                updatedAt: now,
              },
            },
            { upsert: true },
          );
        }
      }
      this.logger.log(`Seeded default staging ridezones (9) & ride_ratecards (27) for ${companyId}`);
    } catch (err: any) {
      this.logger.warn(`Default ride zone/ratecard bootstrap skipped: ${err?.message || err}`);
    }
  }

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
    const bookingPaymentMode = normalizeRideBookingPaymentMode(
      (input as any).bookingPaymentMode,
    );
    const rideType = normalizeRideType((input as any).rideType);
    const isRental = rideType === 'rental';
    const rentalPackageCode = isRental
      ? normalizeRentalPackageCode((input as any).rentalPackageCode)
      : undefined;
    const pickup: RideQuotePoint = normalizeRideQuotePoint((input as any).pickup, 'pickup');
    const drop: RideQuotePoint = isRental && !(input as any).drop
      ? { ...pickup }
      : normalizeRideQuotePoint((input as any).drop, 'drop');
    const stops: RideQuotePoint[] = isRental ? [] : normalizeRideQuoteStops((input as any).stops);

    // P1.3 scheduled rides: validate lead window + feature flag up front.
    const scheduledAtRaw = (input as any).scheduledAt;
    let scheduledAtDate: Date | undefined;
    let scheduledCancellationDisclosure: string | undefined;
    if (scheduledAtRaw !== undefined && scheduledAtRaw !== null && String(scheduledAtRaw).trim() !== '') {
      if (isRental) {
        throw new BadRequestException({
          code: 'RIDE_SCHEDULE_INVALID',
          reasonCode: 'SCHEDULED_RENTAL_NOT_SUPPORTED',
          message: 'Scheduled pickup is not supported for rental packages',
        });
      }
      if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.scheduled, env)) {
        throw new ServiceUnavailableException({
          code: 'RIDE_SCHEDULED_DISABLED',
          reasonCode: 'SCHEDULED_DISABLED',
          message: 'Scheduled rides are not enabled in this environment',
        });
      }
      const validation = validateScheduledAt(String(scheduledAtRaw), now.getTime());
      if (!validation.ok) {
        throw new BadRequestException({
          code: 'RIDE_SCHEDULE_INVALID',
          reasonCode: validation.reason || 'INVALID_SCHEDULE_TIME',
          message: 'scheduledAt must be between 15 minutes and 7 days in the future',
          cancellationDisclosure: validation.cancellationDisclosure,
        });
      }
      scheduledAtDate = new Date(String(scheduledAtRaw));
      scheduledCancellationDisclosure = validation.cancellationDisclosure;
    }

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

    let distanceKm = 0;
    let durationMin = 0;
    let extraStopFarePaise = 0;
    let route = { approximate: false, source: 'rental_package' };
    const legs: Array<{ fromLabel?: string; toLabel?: string; distanceKm: number; durationMin: number }> = [];

    if (!isRental) {
      const waypoints: RideQuotePoint[] = [pickup, ...stops, drop];
      let rawDistance = 0;
      let rawDuration = 0;
      let anyApproximate = false;
      let distanceSource = 'unknown';
      for (let i = 0; i < waypoints.length - 1; i += 1) {
        const fromPt = waypoints[i];
        const toPt = waypoints[i + 1];
        let legRoute: any;
        try {
          legRoute = await this.distance.route(
            { lat: fromPt.lat, lng: fromPt.lng },
            { lat: toPt.lat, lng: toPt.lng },
            { allowApproximate: zone.fallbackDistanceAllowed === true, env },
          );
        } catch {
          throw new ServiceUnavailableException({
            code: 'RIDE_ROUTING_UNAVAILABLE',
            message: 'Routing provider unavailable; no fare quote was issued',
          });
        }
        const legDist = Number(legRoute?.distanceKm);
        const legDur = Number(legRoute?.durationMin);
        if (
          !legRoute ||
          !Number.isFinite(legDist) ||
          !Number.isFinite(legDur) ||
          legDist < 0 ||
          legDur < 0
        ) {
          throw new ServiceUnavailableException({
            code: 'RIDE_ROUTING_UNAVAILABLE',
            message: 'Routing provider returned invalid distance/duration; no fare quote was issued',
          });
        }
        rawDistance += legDist;
        rawDuration += legDur;
        if (legRoute.approximate) anyApproximate = true;
        distanceSource = String(legRoute.source || legRoute.basis || distanceSource);
        legs.push({
          ...(fromPt.addressLabel ? { fromLabel: fromPt.addressLabel } : {}),
          ...(toPt.addressLabel ? { toLabel: toPt.addressLabel } : {}),
          distanceKm: Math.round(legDist * 100) / 100,
          durationMin: Math.max(0, Math.round(legDur)),
        });
      }
      route = { approximate: anyApproximate, source: distanceSource };
      distanceKm = Math.round(rawDistance * 100) / 100;
      durationMin = Math.max(0, Math.round(rawDuration));
      extraStopFarePaise = stops.length * DEFAULT_EXTRA_STOP_FEE_PAISE;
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
    let rentalSnapshot: RentalSnapshot | undefined;
    const calculation = isRental && rentalPackageCode
      ? (() => {
          const rentalCalc = calculateRentalPackageFare({
            packageCode: rentalPackageCode,
            vehicleClass,
            platformFeePaise: Number(rateCardSnapshot.platformFeePaise ?? 300),
            platformFeeWaived,
            taxPct: Number(rateCardSnapshot.taxPct ?? 0),
          });
          rentalSnapshot = rentalCalc.snapshot;
          distanceKm = rentalCalc.snapshot.includedKm;
          durationMin = rentalCalc.snapshot.includedMinutes;
          return rentalCalc;
        })()
      : calculateRideFare({
          rateCard: rateCardSnapshot as any,
          roadKm: distanceKm,
          durationMin,
          extraStopFarePaise,
          platformFeeWaived,
          at: now,
        });
    const fare = calculation.fare;
    let cashbackAppliedPaise = 0;
    let savingsLines: RideSavingsLineDto[] = [];
    let cashbackWalletId: string | undefined;
    let discountAppliedPaise = 0;
    let discountRuleLabel: string | undefined;
    let discountMonthlyCapPaise: number | undefined;
    let discountMonthlyUsedPaise: number | undefined;
    let discountMonthlyRemainingPaise: number | undefined;
    const customer = options.customer;
    const sameCompany = Boolean(customer && String(customer.companyId) === String(companyId));
    if (sameCompany && isCustomerDiscountEnabled() && this.discount) {
      try {
        const preview = await this.discount.previewForRide({
          companyId,
          customerId: String(customer!.customerId),
          farePaise: fare.totalChargePaise,
          now,
          vehicleClass,
        });
        if (preview.discountAppliedPaise > 0) {
          discountAppliedPaise = preview.discountAppliedPaise;
          savingsLines = preview.savingsLines.map((line) => ({ ...line }));
          discountRuleLabel = preview.ruleLabel;
          discountMonthlyCapPaise = preview.monthlyCapPaise;
          discountMonthlyUsedPaise = preview.monthlyUsedPaise;
          discountMonthlyRemainingPaise = preview.monthlyRemainingPaise;
        }
      } catch {
        /* discount preview never blocks quoting */
      }
    } else if (sameCompany && this.cashback) {
      try {
        const preview = await this.cashback.previewForRide({
          companyId,
          customerId: String(customer!.customerId),
          farePaise: fare.totalChargePaise,
          now,
        });
        if (preview.cashbackAppliedPaise > 0) {
          cashbackAppliedPaise = preview.cashbackAppliedPaise;
          savingsLines = preview.savingsLines.map((line) => ({ ...line }));
          cashbackWalletId = preview.walletId;
        }
      } catch {
        /* cashback preview never blocks quoting */
      }
    }
    const fareBreakdownBase = buildKwiqdoFareBreakdown({
      fare,
      vehicleClass,
      distanceKm,
      durationMin,
      applied: calculation.applied,
      rateCard: rateCardSnapshot,
      passActive: passApplied,
      platformFeeWaived,
      discountAppliedPaise,
      ...(discountRuleLabel ? { discountRuleLabel } : {}),
      ...(discountMonthlyCapPaise !== undefined ? { discountMonthlyCapPaise } : {}),
      ...(discountMonthlyUsedPaise !== undefined ? { discountMonthlyUsedPaise } : {}),
      ...(discountMonthlyRemainingPaise !== undefined
        ? { discountMonthlyRemainingPaise }
        : {}),
      paymentMode,
      totalChargePaise: fare.totalChargePaise,
    });
    // Booking split snapshot (estimated at quote time using the first daily
    // commission slab; the exact commission slab is locked at completion).
    const estimatedCommission = computeKwiqdoRideCommission({
      vehicleClass,
      rideNumberToday: 1,
      commissionBasePaise: calculation.commissionBasePaise,
    });
    const bookingSplit = computeRideBookingSplit({
      bookingPaymentMode,
      totalFarePaise: fare.totalChargePaise,
      commissionPaise: estimatedCommission.commissionPaise,
      platformFeePaise: fare.platformFeeChargePaise,
    });
    const fareBreakdown = { ...fareBreakdownBase, split: bookingSplit };
    const rateCardId = String(rateCardSnapshot.rateCardId);
    const rateCardVersion = Number(rateCardSnapshot.version);
    const cancellationPolicy = zone.cancellationPolicy ?? {};
    const passPlan = resolveRidePassPlanConfig(env);
    const passAvailable =
      isRideFeatureEnabled(RIDES_FEATURE_FLAGS.pass, env) && passPlan.pricePaise > 0;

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
      bookingPaymentMode,
      pickup,
      drop,
      ...(stops.length ? { stops } : {}),
      ...(scheduledAtDate ? { scheduledAt: scheduledAtDate } : {}),
      rideType,
      ...(rentalPackageCode ? { rentalPackageCode } : {}),
      ...(rentalSnapshot ? { rentalSnapshot } : {}),
      distanceKm,
      durationMin,
      approximate: Boolean(route.approximate),
      distanceSource: String(route.source || 'unknown'),
      rateCardId,
      rateCardVersion,
      rateCardSnapshot,
      fareSnapshot: fare,
      fareBreakdown,
      splitSnapshot: bookingSplit,
      commissionBasePaise: calculation.commissionBasePaise,
      appliedSnapshot: calculation.applied,
      passApplied,
      platformFeeWaived,
      cashbackAppliedPaise,
      discountAppliedPaise,
      ...(discountRuleLabel ? { discountRuleLabel } : {}),
      ...(discountMonthlyCapPaise !== undefined ? { discountMonthlyCapPaise } : {}),
      ...(discountMonthlyUsedPaise !== undefined ? { discountMonthlyUsedPaise } : {}),
      ...(discountMonthlyRemainingPaise !== undefined
        ? { discountMonthlyRemainingPaise }
        : {}),
      savingsLines,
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
      fareBreakdown,
      bookingPaymentMode,
      split: bookingSplit,
      rateCardId,
      rateCardVersion,
      passApplied,
      passAvailable,
      passPricePaise: passPlan.pricePaise,
      passMonthlyCapRides: passPlan.feeWaivedRidesPerMonth,
      ...(discountAppliedPaise > 0
        ? {
            discountAppliedPaise,
            ...(discountRuleLabel ? { discountRuleLabel } : {}),
            ...(discountMonthlyCapPaise !== undefined ? { discountMonthlyCapPaise } : {}),
            ...(discountMonthlyUsedPaise !== undefined ? { discountMonthlyUsedPaise } : {}),
            ...(discountMonthlyRemainingPaise !== undefined
              ? { discountMonthlyRemainingPaise }
              : {}),
            savingsLines,
            payableTotalPaise: Math.max(0, fare.totalChargePaise - discountAppliedPaise),
          }
        : {}),
      ...(cashbackAppliedPaise > 0
        ? {
            cashbackAppliedPaise,
            savingsLines,
            ...(cashbackWalletId ? { cashbackWalletId } : {}),
            payableTotalPaise: Math.max(0, fare.totalChargePaise - cashbackAppliedPaise),
          }
        : {}),
      allowedPaymentModes,
      cancellationPolicy,
      contractVersion: RIDES_CONTRACT_VERSION,
      ...(stops.length ? { stops, legs } : {}),
      ...(scheduledAtDate
        ? {
            scheduledAt: scheduledAtDate.toISOString(),
            cancellationDisclosure: scheduledCancellationDisclosure,
          }
        : {}),
      ...(isRental ? { rideType: 'rental', rentalPackageCode, rentalSnapshot } : {}),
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
      ...(record.bookingPaymentMode ? { bookingPaymentMode: record.bookingPaymentMode } : {}),
      ...(record.splitSnapshot && typeof record.splitSnapshot === 'object'
        ? { splitSnapshot: { ...record.splitSnapshot } }
        : {}),
      pickup: record.pickup ?? {},
      drop: record.drop ?? {},
      ...(Array.isArray(record.stops) && record.stops.length ? { stops: record.stops } : {}),
      ...(record.scheduledAt
        ? {
            scheduledAt: new Date(record.scheduledAt).toISOString(),
            cancellationDisclosure:
              'Free cancellation up to 15 minutes before scheduled pickup. Standard fee applies thereafter.',
          }
        : {}),
      ...(record.rideType === 'rental'
        ? {
            rideType: 'rental',
            ...(record.rentalPackageCode ? { rentalPackageCode: String(record.rentalPackageCode) } : {}),
            ...(record.rentalSnapshot ? { rentalSnapshot: record.rentalSnapshot } : {}),
          }
        : {}),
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
      ...(Number(record.cashbackAppliedPaise) > 0
        ? { cashbackAppliedPaise: Number(record.cashbackAppliedPaise) }
        : {}),
      ...(Number(record.discountAppliedPaise) > 0
        ? { discountAppliedPaise: Number(record.discountAppliedPaise) }
        : {}),
      ...(record.discountRuleLabel ? { discountRuleLabel: String(record.discountRuleLabel) } : {}),
      ...(record.discountMonthlyCapPaise !== undefined
        ? { discountMonthlyCapPaise: Number(record.discountMonthlyCapPaise) }
        : {}),
      ...(record.discountMonthlyUsedPaise !== undefined
        ? { discountMonthlyUsedPaise: Number(record.discountMonthlyUsedPaise) }
        : {}),
      ...(record.discountMonthlyRemainingPaise !== undefined
        ? { discountMonthlyRemainingPaise: Number(record.discountMonthlyRemainingPaise) }
        : {}),
      ...(Array.isArray(record.savingsLines) && record.savingsLines.length
        ? { savingsLines: record.savingsLines.map((line: any) => ({ ...line })) }
        : {}),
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
