import { UnprocessableEntityException } from '@nestjs/common';
import {
  RIDES_FEATURE_FLAGS,
  RIDE_PAYMENT_MODES,
  type RidePaymentMode,
  type RideZoneLike,
} from './ride-create.types';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';
import {
  assertRideZonePaymentModeAllowedForCreate,
  readPersistedRideZoneLaunchConfig,
} from '../finance/ride-launch-gating.rules';
import { buildRideCreationArtifacts, type RideRealtimeEvent } from './ride-state';
import { RIDE_SCHEDULED_CANCELLATION_DISCLOSURE } from '../scheduling/ride-scheduling.rules';
import { normalizeRideBookingPaymentMode } from '../finance/ride-booking-split.rules';

export { RIDE_PAYMENT_MODES };

export interface RideCreateQuoteSnapshot {
  quoteId: string;
  companyId: string;
  customerId?: string;
  zoneId: string;
  vehicleClass: string;
  paymentMode?: string;
  /** Booking payment structure: split_70_30 (default new bookings) or online_100. */
  bookingPaymentMode?: string;
  splitSnapshot?: Record<string, any>;
  pickup: Record<string, any>;
  drop: Record<string, any>;
  stops?: Record<string, any>[];
  scheduledAt?: string;
  rideType?: string;
  rentalPackageCode?: string;
  rentalSnapshot?: Record<string, any>;
  distanceKm: number;
  durationMin: number;
  approximate: boolean;
  distanceSource: string;
  rateCardId: string;
  rateCardVersion: number;
  rateCardSnapshot: Record<string, any>;
  fare: Record<string, any>;
  /** Tuned Kwiqdo transparent fare/slab/milestone/fee breakdown persisted from the quote. */
  fareBreakdown?: Record<string, any>;
  commissionBasePaise: number;
  applied: Record<string, any>;
  passApplied: boolean;
  platformFeeWaived: boolean;
  allowedPaymentModes: string[];
  cancellationPolicy: Record<string, any>;
  contractVersion?: string;
  expiresAt: string;
}

export interface RideCreateZoneSnapshot {
  zoneId: string;
  active?: boolean;
  enabledVehicleClasses?: string[];
  paymentMethods?: string[];
  permitFlags?: Record<string, boolean>;
  launchConfig?: Record<string, any>;
  cancellationPolicy?: Record<string, any>;
  maxRoadKm?: number;
  tier?: string;
}

export interface ResolveRideCreateContextInput {
  quote: RideCreateQuoteSnapshot;
  zone: RideCreateZoneSnapshot | RideZoneLike | null | undefined;
  requestedPaymentMode?: string | null;
  env?: NodeJS.ProcessEnv;
}

export interface ResolvedRideCreateContext {
  paymentMode: RidePaymentMode;
  zoneSnapshot: {
    zoneId: string;
    active: boolean;
    enabledVehicleClasses: string[];
    paymentMethods: string[];
    permitFlags: Record<string, boolean>;
    launchConfig?: Record<string, any>;
    cancellationPolicy: Record<string, any>;
    maxRoadKm: number | null;
    tier: string | null;
    /** Phase 6.4: whether dead-mile approximate routing fallback is allowed. */
    fallbackDistanceAllowed: boolean;
  };
}

function reject(code: string, reasonCode: string, message: string, details: Record<string, any> = {}) {
  return new UnprocessableEntityException({ code, reasonCode, message, ...details });
}

/**
 * Revalidate the quote snapshot against current zone capability and feature
 * flags at ride creation time (Phase 2.3). Fails closed with locked error codes.
 */
export function resolveRideCreateContext(input: ResolveRideCreateContextInput): ResolvedRideCreateContext {
  const quote = input.quote;
  const zone = input.zone as RideCreateZoneSnapshot | null | undefined;
  const env = input.env ?? process.env;
  if (!quote || typeof quote !== 'object') {
    throw reject('RIDE_QUOTE_INVALID', 'QUOTE_REQUIRED', 'Quote snapshot is required');
  }
  if (!zone || typeof zone !== 'object') {
    throw reject('RIDE_ZONE_NOT_SERVICEABLE', 'ZONE_NOT_FOUND', 'Ride zone is no longer available');
  }
  if (String(zone.zoneId) !== String(quote.zoneId)) {
    throw reject('RIDE_ZONE_NOT_SERVICEABLE', 'ZONE_CHANGED', 'Quote zone no longer matches the active ride zone', {
      quoteZoneId: quote.zoneId,
      zoneId: zone.zoneId ?? null,
    });
  }
  if (zone.active === false) {
    throw reject('RIDE_ZONE_NOT_SERVICEABLE', 'ZONE_INACTIVE', 'Ride zone is not active', {
      zoneId: quote.zoneId,
    });
  }
  const enabledVehicleClasses = (zone.enabledVehicleClasses ?? []).map(String);
  if (!enabledVehicleClasses.includes(String(quote.vehicleClass))) {
    throw reject(
      'RIDE_VEHICLE_CLASS_NOT_ENABLED',
      'VEHICLE_CLASS_NOT_ENABLED',
      `Vehicle class ${quote.vehicleClass} is not enabled in zone ${quote.zoneId}`,
      { zoneId: quote.zoneId, vehicleClass: quote.vehicleClass, enabledVehicleClasses },
    );
  }
  const allowedModes = [...new Set((quote.allowedPaymentModes ?? []).map(String))];
  const zoneModes = [...new Set((zone.paymentMethods ?? allowedModes).map(String))];
  const requested =
    input.requestedPaymentMode !== undefined && input.requestedPaymentMode !== null &&
    String(input.requestedPaymentMode).trim() !== ''
      ? String(input.requestedPaymentMode).trim().toLowerCase()
      : undefined;
  if (requested && !(RIDE_PAYMENT_MODES as readonly string[]).includes(requested)) {
    throw reject('RIDE_PAYMENT_MODE_NOT_ALLOWED', 'UNKNOWN_PAYMENT_MODE', `Unknown payment mode ${requested}`);
  }
  const paymentMode = (requested ??
    quote.paymentMode ??
    (allowedModes.includes('online') ? 'online' : allowedModes[0]) ??
    '') as string;
  if (!paymentMode || !(RIDE_PAYMENT_MODES as readonly string[]).includes(paymentMode)) {
    throw reject('RIDE_PAYMENT_MODE_NOT_ALLOWED', 'NO_PAYMENT_MODE', 'No allowed payment mode for this quote');
  }
  if (!allowedModes.includes(paymentMode)) {
    throw reject(
      'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      'PAYMENT_MODE_NOT_ALLOWED',
      `Payment mode ${paymentMode} is not allowed for this quote`,
      { paymentMode, allowedPaymentModes: allowedModes },
    );
  }
  if (!zoneModes.includes(paymentMode)) {
    throw reject(
      'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      'PAYMENT_MODE_NOT_ALLOWED',
      `Payment mode ${paymentMode} is not allowed in zone ${quote.zoneId}`,
      { paymentMode, zonePaymentMethods: zoneModes },
    );
  }
  if (paymentMode === 'cash' && !isRideFeatureEnabled(RIDES_FEATURE_FLAGS.cashMode, env)) {
    throw reject(
      'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      'CASH_MODE_DISABLED',
      'Cash payment mode is disabled by feature flag RIDES_CASH_MODE_ENABLED',
      { paymentMode },
    );
  }
  // Phase 5.6: per-zone compliance-gated launch mode config (absent config is
  // legacy-permissive outside production; fail-closed in production).
  assertRideZonePaymentModeAllowedForCreate(paymentMode, zone.launchConfig, env);
  if (quote.passApplied === true && !isRideFeatureEnabled(RIDES_FEATURE_FLAGS.pass, env)) {
    throw reject('RIDE_PASS_NOT_ACTIVE', 'PASS_FEATURE_DISABLED', 'Kwiqdo Pass entitlement is not active');
  }

  const launchConfig =
    zone.launchConfig !== undefined && zone.launchConfig !== null
      ? readPersistedRideZoneLaunchConfig(zone.launchConfig)
      : undefined;
  return {
    paymentMode: paymentMode as RidePaymentMode,
    zoneSnapshot: {
      zoneId: String(zone.zoneId),
      active: true,
      enabledVehicleClasses,
      paymentMethods: zoneModes,
      permitFlags: { ...(zone.permitFlags ?? {}) },
      ...(launchConfig ? { launchConfig } : {}),
      cancellationPolicy: { ...(zone.cancellationPolicy ?? quote.cancellationPolicy ?? {}) },
      maxRoadKm: Number.isFinite(Number(zone.maxRoadKm)) ? Number(zone.maxRoadKm) : null,
      tier: zone.tier ? String(zone.tier) : null,
      fallbackDistanceAllowed: (zone as any).fallbackDistanceAllowed === true,
    },
  };
}

export interface BuildRideCreateDocumentInput {
  rideId: string;
  rideNumber?: string;
  customerId: string;
  customerUserId?: string;
  quote: RideCreateQuoteSnapshot;
  zoneSnapshot: ResolvedRideCreateContext['zoneSnapshot'];
  paymentMode: string;
  /** Optional booking payment structure override (default: quote snapshot). */
  bookingPaymentMode?: string;
  pickupNote?: string;
  dropNote?: string;
  now?: Date;
  correlationId?: string;
  searchExpiresAt?: Date;
  /** Phase 4: pass active on the ride date snapshot. */
  passActive?: boolean;
  /** Phase 4: server-applied monthly cashback installment. */
  cashbackAppliedPaise?: number;
  /** v3: instant customer ride discount applied to this ride. */
  discountAppliedPaise?: number;
  discountId?: string;
  discountRuleLabel?: string;
  discountMonthlyCapPaise?: number;
  discountMonthlyUsedPaise?: number;
  discountMonthlyRemainingPaise?: number;
  savingsLines?: Record<string, any>[];
  /** P1.3: scheduled pickup time (falls back to quote.scheduledAt). */
  scheduledAt?: string | Date;
}

export interface RideCreateDocumentArtifacts {
  doc: Record<string, any>;
  event: RideRealtimeEvent;
  audit: {
    companyId: string;
    actorId?: string;
    action: string;
    entity: 'rides.ride';
    entityId: string;
    after?: Record<string, any>;
    metadata?: Record<string, any>;
  };
}

/** Build the initial persisted ride document + created event/audit artifacts. */
export function buildRideCreateDocument(input: BuildRideCreateDocumentInput): RideCreateDocumentArtifacts {
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const quote = input.quote;
  const scheduledRaw = input.scheduledAt ?? (quote as any).scheduledAt;
  const scheduledDate =
    scheduledRaw instanceof Date
      ? scheduledRaw
      : scheduledRaw
        ? new Date(String(scheduledRaw))
        : undefined;
  const isScheduled = Boolean(scheduledDate && Number.isFinite(scheduledDate.getTime()));
  const artifacts = buildRideCreationArtifacts({
    rideId: input.rideId,
    companyId: quote.companyId,
    actor: { type: 'customer', id: input.customerId },
    now,
    correlationId: input.correlationId,
    ...(isScheduled ? { status: 'scheduled' as const } : {}),
    data: {
      vehicleClass: quote.vehicleClass,
      zoneId: quote.zoneId,
      paymentMode: input.paymentMode,
    },
  });
  const totalChargePaise = Math.max(0, Math.trunc(Number(quote.fare?.totalChargePaise) || 0));
  const cashbackAppliedPaise = Math.min(
    totalChargePaise,
    Math.max(0, Math.trunc(Number(input.cashbackAppliedPaise) || 0)),
  );
  const discountAppliedPaise = Math.min(
    Math.max(0, totalChargePaise - cashbackAppliedPaise),
    Math.max(0, Math.trunc(Number(input.discountAppliedPaise) || 0)),
  );
  const payableTotalPaise = Math.max(0, totalChargePaise - cashbackAppliedPaise - discountAppliedPaise);
  const pickup = {
    ...(quote.pickup ?? {}),
    ...(input.pickupNote ? { note: input.pickupNote } : {}),
  };
  const drop = {
    ...(quote.drop ?? {}),
    ...(input.dropNote ? { note: input.dropNote } : {}),
  };
  const stops = Array.isArray(quote.stops) ? quote.stops.map((s: any) => ({ ...s })) : [];
  const rawBookingPaymentMode = input.bookingPaymentMode ?? quote.bookingPaymentMode;
  const bookingPaymentMode =
    rawBookingPaymentMode !== undefined &&
    rawBookingPaymentMode !== null &&
    String(rawBookingPaymentMode).trim() !== ''
      ? normalizeRideBookingPaymentMode(rawBookingPaymentMode)
      : undefined;
  const splitSnapshot =
    bookingPaymentMode &&
    bookingPaymentMode === normalizeRideBookingPaymentMode(quote.bookingPaymentMode, 'online_100') &&
    quote.splitSnapshot &&
    typeof quote.splitSnapshot === 'object'
      ? { ...quote.splitSnapshot }
      : undefined;
  const doc: Record<string, any> = {
    rideId: input.rideId,
    ...(input.rideNumber ? { rideNumber: input.rideNumber } : {}),
    companyId: quote.companyId,
    customerId: input.customerId,
    ...(input.customerUserId ? { customerUserId: input.customerUserId } : {}),
    zoneId: quote.zoneId,
    vehicleClass: quote.vehicleClass,
    paymentMode: input.paymentMode,
    ...(bookingPaymentMode ? { bookingPaymentMode } : {}),
    ...(splitSnapshot ? { splitSnapshot } : {}),
    status: artifacts.status,
    paymentStatus: 'pending',
    quoteId: quote.quoteId,
    pickup,
    drop,
    ...(stops.length ? { stops, currentStopIndex: 0, stopEvents: [] } : {}),
    ...(isScheduled
      ? {
          scheduledAt: scheduledDate,
          scheduling: {
            cancellationDisclosure: RIDE_SCHEDULED_CANCELLATION_DISCLOSURE,
            remindersEnabled: true,
          },
        }
      : {}),
    ...(quote.rideType === 'rental'
      ? {
          rideType: 'rental',
          ...(quote.rentalPackageCode ? { rentalPackageCode: quote.rentalPackageCode } : {}),
          ...(quote.rentalSnapshot ? { rentalSnapshot: { ...quote.rentalSnapshot } } : {}),
        }
      : { rideType: 'standard' }),
    distanceKm: Number(quote.distanceKm ?? 0),
    durationMin: Number(quote.durationMin ?? 0),
    approximate: quote.approximate === true,
    distanceSource: quote.distanceSource,
    rateCardId: quote.rateCardId,
    rateCardVersion: Number(quote.rateCardVersion),
    rateCardSnapshot: quote.rateCardSnapshot ?? {},
    fareSnapshot: quote.fare ?? {},
    ...(quote.fareBreakdown && typeof quote.fareBreakdown === 'object'
      ? { fareBreakdown: { ...quote.fareBreakdown } }
      : {}),
    appliedSnapshot: quote.applied ?? {},
    commissionBasePaise: Math.max(0, Math.trunc(Number(quote.commissionBasePaise) || 0)),
    passApplied: quote.passApplied === true,
    platformFeeWaived: quote.platformFeeWaived === true,
    passActive: input.passActive === true,
    cashbackAppliedPaise,
    discountAppliedPaise,
    ...(input.discountId ? { discountId: input.discountId } : {}),
    ...(input.discountRuleLabel ? { discountRuleLabel: input.discountRuleLabel } : {}),
    ...(input.discountMonthlyCapPaise !== undefined
      ? { discountMonthlyCapPaise: Math.max(0, Math.trunc(Number(input.discountMonthlyCapPaise) || 0)) }
      : {}),
    ...(input.discountMonthlyUsedPaise !== undefined
      ? { discountMonthlyUsedPaise: Math.max(0, Math.trunc(Number(input.discountMonthlyUsedPaise) || 0)) }
      : {}),
    ...(input.discountMonthlyRemainingPaise !== undefined
      ? {
          discountMonthlyRemainingPaise: Math.max(
            0,
            Math.trunc(Number(input.discountMonthlyRemainingPaise) || 0),
          ),
        }
      : {}),
    savingsLines: Array.isArray(input.savingsLines)
      ? input.savingsLines.map((line) => ({ ...line }))
      : [],
    allowedPaymentModes: [...(quote.allowedPaymentModes ?? [])],
    cancellationPolicy: { ...(quote.cancellationPolicy ?? {}) },
    amountDuePaise: payableTotalPaise,
    amountPaidPaise: 0,
    payment: {
      mode: input.paymentMode,
      status: 'pending',
      amountDuePaise: payableTotalPaise,
      ...(cashbackAppliedPaise > 0 ? { cashbackAppliedPaise } : {}),
      ...(discountAppliedPaise > 0 ? { discountAppliedPaise } : {}),
    },
    assignment: {},
    dispatch: {
      startedAt: now,
      lastTickAt: now,
      wave: 1,
      waveStartedAt: now,
      offersIssued: 0,
      redispatchCount: 0,
      excludedRiderIds: [],
      ...(input.searchExpiresAt ? { searchExpiresAt: input.searchExpiresAt } : {}),
      zoneSnapshot: { ...input.zoneSnapshot },
    },
    timeline: [artifacts.timelineEntry],
    events: [artifacts.event],
    version: 0,
    eventSequence: 1,
    createdBy: 'customer',
    ...(input.correlationId ? { correlationId: input.correlationId } : {}),
  };
  return { doc, event: artifacts.event, audit: artifacts.audit };
}
