import {
  RIDES_API_PREFIX,
  RIDES_API_VERSION,
  RIDES_CONTRACT_VERSION,
  RIDES_HEADERS,
  RIDES_IDEMPOTENCY_KEY_PATTERN,
  RIDES_IDEMPOTENCY_TTL_HOURS,
  RIDE_SECURITY_SCHEMES,
} from './ride-contract-headers';
import { RIDE_ROUTES, RideRouteContract } from './ride-route-manifest';
import {
  RIDE_COMMISSION_SLABS,
  RIDE_DUES_CAPS_PAISE,
  RIDE_ONLINE_POLICY,
  RIDE_PASS_DEFAULTS,
  RIDE_PAYOUT_POLICY_DEFAULTS,
  RIDE_PLATFORM_FEE_PAISE,
} from './ride-money.rules';
import {
  RIDE_ERROR_CODES,
  RIDE_PAYMENT_MODES,
  RIDE_PAYMENT_STATUSES,
  RIDE_SETTLEMENT_MODES,
  RIDE_STATUSES,
  RIDE_VEHICLE_CLASSES,
} from './ride-domain';

type JsonSchema = Record<string, unknown>;
const REF = (name: string): JsonSchema => ({ $ref: `#/components/schemas/${name}` });
const PAISE = { type: 'integer', minimum: 0, description: 'Integer paise (INR x 100). Never a decimal rupee float.' };
const STR = { type: 'string' };
const INT = { type: 'integer' };
const BOOL = { type: 'boolean' };
const DT = { type: 'string', format: 'date-time' };

function obj(properties: Record<string, unknown>, required: string[] = [], extra: Record<string, unknown> = {}): JsonSchema {
  return {
    type: 'object',
    ...(required.length ? { required } : {}),
    properties,
    ...extra,
  };
}
function arr(items: unknown): JsonSchema {
  return { type: 'array', items };
}
function refArr(name: string): JsonSchema {
  return arr(REF(name));
}

/** Core request/response schemas referenced by the canonical route manifest. */
export const RIDE_DTO_SCHEMAS: Record<string, JsonSchema> = {
  RideApiError: obj(
    {
      statusCode: INT,
      code: { type: 'string', enum: Object.keys(RIDE_ERROR_CODES) },
      message: STR,
      correlationId: STR,
      details: { type: 'object', additionalProperties: true },
    },
    ['statusCode', 'code', 'message'],
  ),
  PageQueryDto: obj({ page: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1, maximum: 200 } }),

  RideGeoPointDto: obj(
    {
      lat: { type: 'number', minimum: -90, maximum: 90 },
      lng: { type: 'number', minimum: -180, maximum: 180 },
      pincode: { type: 'string', pattern: '^[1-9][0-9]{5}$' },
      addressLabel: STR,
    },
    ['lat', 'lng'],
  ),
  RideServiceabilityRequestDto: obj(
    {
      pickup: REF('RideGeoPointDto'),
      drop: REF('RideGeoPointDto'),
      vehicleClass: { type: 'string', enum: [...RIDE_VEHICLE_CLASSES] },
    },
    ['pickup', 'drop'],
  ),
  RideServiceabilityResponseDto: obj(
    {
      serviceable: BOOL,
      zoneId: STR,
      distanceKm: { type: 'number', minimum: 0 },
      durationMin: { type: 'number', minimum: 0 },
      distanceSource: { type: 'string', enum: ['road', 'haversine_approx'] },
      approximate: BOOL,
      currency: { type: 'string', enum: ['INR'] },
      enabledVehicleClasses: arr({ type: 'string', enum: [...RIDE_VEHICLE_CLASSES] }),
      classes: arr(
        obj({
          vehicleClass: { type: 'string', enum: [...RIDE_VEHICLE_CLASSES] },
          available: BOOL,
          etaMin: { type: 'number', minimum: 0 },
          reason: STR,
        }),
      ),
    },
    ['serviceable', 'distanceSource', 'approximate', 'enabledVehicleClasses'],
  ),

  RideFareBreakdownDto: obj(
    {
      baseFarePaise: PAISE,
      distanceFarePaise: PAISE,
      timeFarePaise: PAISE,
      nightFarePaise: PAISE,
      waitingFarePaise: PAISE,
      pickupCompensationPaise: PAISE,
      extraStopFarePaise: PAISE,
      fareSubtotalPaise: PAISE,
      platformFeePaise: PAISE,
      platformFeeChargePaise: PAISE,
      taxPaise: PAISE,
      passThroughPaise: PAISE,
      totalChargePaise: PAISE,
      currency: { type: 'string', enum: ['INR'] },
    },
    [
      'baseFarePaise',
      'distanceFarePaise',
      'timeFarePaise',
      'nightFarePaise',
      'waitingFarePaise',
      'pickupCompensationPaise',
      'extraStopFarePaise',
      'fareSubtotalPaise',
      'platformFeePaise',
      'platformFeeChargePaise',
      'taxPaise',
      'passThroughPaise',
      'totalChargePaise',
    ],
  ),
  RideQuoteRequestDto: obj(
    {
      pickup: REF('RideGeoPointDto'),
      drop: REF('RideGeoPointDto'),
      vehicleClass: { type: 'string', enum: [...RIDE_VEHICLE_CLASSES] },
      paymentMode: { type: 'string', enum: [...RIDE_PAYMENT_MODES] },
      pickupAt: DT,
    },
    ['pickup', 'drop', 'vehicleClass'],
    { description: 'Server resolves zone, rate card and pass entitlement; client never supplies amounts.' },
  ),
  RideQuoteResponseDto: obj(
    {
      quoteId: STR,
      quoteToken: STR,
      expiresAt: DT,
      zoneId: STR,
      vehicleClass: { type: 'string', enum: [...RIDE_VEHICLE_CLASSES] },
      distanceKm: { type: 'number', minimum: 0 },
      durationMin: { type: 'number', minimum: 0 },
      approximate: BOOL,
      fare: REF('RideFareBreakdownDto'),
      rateCardId: STR,
      rateCardVersion: INT,
      passApplied: BOOL,
      allowedPaymentModes: arr({ type: 'string', enum: [...RIDE_PAYMENT_MODES] }),
      cancellationPolicy: { type: 'object', additionalProperties: true },
      contractVersion: STR,
    },
    [
      'quoteId',
      'quoteToken',
      'expiresAt',
      'zoneId',
      'vehicleClass',
      'fare',
      'rateCardId',
      'rateCardVersion',
      'allowedPaymentModes',
    ],
  ),
  RideCreateRequestDto: obj(
    {
      quoteToken: STR,
      paymentMode: { type: 'string', enum: [...RIDE_PAYMENT_MODES] },
      pickupNote: STR,
      dropNote: STR,
    },
    ['quoteToken'],
    { description: 'Requires Idempotency-Key header; quote token is single-use and TTL bound.' },
  ),

  RideDriverSnapshotDto: obj({
    riderId: STR,
    displayName: STR,
    vehicleClass: { type: 'string', enum: [...RIDE_VEHICLE_CLASSES] },
    vehicleNumber: STR,
    vehicleModel: STR,
    rating: { type: 'number', minimum: 1, maximum: 5 },
    photoUrl: STR,
  }),
  RideDto: obj(
    {
      rideId: STR,
      companyId: STR,
      status: { type: 'string', enum: [...RIDE_STATUSES] },
      vehicleClass: { type: 'string', enum: [...RIDE_VEHICLE_CLASSES] },
      zoneId: STR,
      quoteId: STR,
      pickup: REF('RideGeoPointDto'),
      drop: REF('RideGeoPointDto'),
      fare: REF('RideFareBreakdownDto'),
      paymentMode: { type: 'string', enum: [...RIDE_PAYMENT_MODES] },
      paymentStatus: { type: 'string', enum: [...RIDE_PAYMENT_STATUSES] },
      driver: REF('RideDriverSnapshotDto'),
      distanceKm: { type: 'number', minimum: 0 },
      durationMin: { type: 'number', minimum: 0 },
      etaMin: { type: 'number', minimum: 0 },
      approximate: BOOL,
      pickupOtp: { type: 'string', description: 'Returned to customer only while pickup handover is pending' },
      createdAt: DT,
      assignedAt: DT,
      arrivedPickupAt: DT,
      startedAt: DT,
      arrivedDropAt: DT,
      completedAt: DT,
      cancelledAt: DT,
    },
    ['rideId', 'status', 'vehicleClass', 'fare'],
  ),
  RideDetailDto: obj(
    {
      ride: REF('RideDto'),
      financial: { type: 'object', additionalProperties: true, description: 'Admin-only immutable financial snapshot (paise)' },
      offers: arr({ type: 'object', additionalProperties: true }),
      assignments: arr({ type: 'object', additionalProperties: true }),
      ledgerEntries: refArr('RiderLedgerEntryDto'),
      settlement: REF('RideSettlementTransferDto'),
    },
    ['ride'],
  ),
  RideCancelRequestDto: obj({ reasonCode: STR, note: STR, lat: { type: 'number' }, lng: { type: 'number' } }, ['reasonCode']),
  RideCancellationResultDto: obj(
    {
      ride: REF('RideDto'),
      cancelledBy: { type: 'string', enum: ['customer', 'driver', 'ops', 'system'] },
      feePaise: PAISE,
      refundDuePaise: PAISE,
      driverCompensationPaise: PAISE,
      policySnapshot: { type: 'object', additionalProperties: true },
    },
    ['ride', 'cancelledBy', 'feePaise', 'refundDuePaise'],
  ),
  RideActionAckDto: obj({ ok: { type: 'boolean', enum: [true] }, rideId: STR, status: STR, message: STR }, ['ok']),

  RideRateRequestDto: obj(
    { rating: { type: 'integer', minimum: 1, maximum: 5 }, tags: arr(STR), comment: { type: 'string', maxLength: 500 } },
    ['rating'],
  ),
  RideDisputeRequestDto: obj(
    { reasonCode: STR, description: { type: 'string', maxLength: 1000 }, evidenceRefs: arr(STR) },
    ['reasonCode', 'description'],
  ),
  RideDisputeDto: obj(
    {
      disputeId: STR,
      rideId: STR,
      status: { type: 'string', enum: ['open', 'under_review', 'resolved', 'rejected'] },
      reasonCode: STR,
      resolution: STR,
      refundPaise: PAISE,
      adjustmentPaise: INT,
      createdAt: DT,
      resolvedAt: DT,
    },
    ['disputeId', 'rideId', 'status'],
  ),
  RideDisputeResolveDto: obj(
    {
      action: { type: 'string', enum: ['reject', 'refund', 'adjust', 'close'] },
      refundPaise: PAISE,
      adjustmentPaise: INT,
      note: STR,
    },
    ['action'],
  ),
  RideShareLinkDto: obj({ url: STR, token: STR, expiresAt: DT }, ['url', 'token', 'expiresAt']),

  RidePaymentOrderRequestDto: obj(
    { mode: { type: 'string', enum: [...RIDE_PAYMENT_MODES], default: 'online' } },
    [],
    { description: 'Amount is read from the locked ride snapshot; client-supplied amount is rejected.' },
  ),
  RidePaymentOrderDto: obj(
    {
      paymentId: STR,
      rideId: STR,
      provider: STR,
      providerOrderId: STR,
      amountPaise: PAISE,
      currency: { type: 'string', enum: ['INR'] },
      status: { type: 'string', enum: [...RIDE_PAYMENT_STATUSES] },
      live: BOOL,
      devMode: BOOL,
      disclosure: STR,
      checkout: { type: 'object', additionalProperties: true },
    },
    ['paymentId', 'rideId', 'providerOrderId', 'amountPaise', 'status'],
  ),
  RidePaymentStatusDto: obj(
    {
      rideId: STR,
      mode: { type: 'string', enum: [...RIDE_PAYMENT_MODES] },
      status: { type: 'string', enum: [...RIDE_PAYMENT_STATUSES] },
      amountDuePaise: PAISE,
      amountPaidPaise: PAISE,
      paymentReference: STR,
      qr: REF('RideDynamicQrDto'),
      paidAt: DT,
    },
    ['rideId', 'status', 'amountDuePaise', 'amountPaidPaise'],
  ),
  RidePaymentModeSelectDto: obj(
    { mode: { type: 'string', enum: [...RIDE_PAYMENT_MODES] }, confirmedCashReceived: BOOL },
    ['mode'],
  ),
  RidePaymentQrRequestDto: obj({ ttlSeconds: { type: 'integer', minimum: 60, maximum: 3600 } }),
  RideDynamicQrDto: obj(
    {
      qrId: STR,
      rideId: STR,
      provider: STR,
      upiUri: STR,
      qrPayload: STR,
      amountPaise: PAISE,
      currency: { type: 'string', enum: ['INR'] },
      expiresAt: DT,
      live: BOOL,
      devMode: BOOL,
      disclosure: STR,
    },
    ['qrId', 'rideId', 'upiUri', 'amountPaise', 'currency', 'expiresAt'],
  ),

  RidePassStatusDto: obj(
    {
      active: BOOL,
      status: { type: 'string', enum: ['none', 'active', 'cancelled_at_period_end', 'expired'] },
      pricePaise: PAISE,
      periodStart: DT,
      periodEnd: DT,
      feeWaivedRidesUsed: INT,
      feeWaivedRidesLimit: INT,
      freeCancellationsUsed: INT,
      freeCancellationsLimit: INT,
      entitlements: { type: 'object', additionalProperties: true },
    },
    ['active', 'status', 'pricePaise', 'feeWaivedRidesUsed', 'feeWaivedRidesLimit'],
  ),
  RidePassSubscribeRequestDto: obj({ autoRenew: BOOL, paymentOrderId: STR }),

  RideOfferDto: obj(
    {
      offerId: STR,
      rideId: STR,
      vehicleClass: { type: 'string', enum: [...RIDE_VEHICLE_CLASSES] },
      expiresAt: DT,
      pickupAreaLabel: STR,
      dropAreaLabel: STR,
      pickupDistanceKm: { type: 'number', minimum: 0 },
      roadKm: { type: 'number', minimum: 0 },
      estimatedDurationMin: { type: 'number', minimum: 0 },
      paymentMode: { type: 'string', enum: [...RIDE_PAYMENT_MODES] },
      fareSubtotalPaise: PAISE,
      pickupCompensationPaise: PAISE,
      netEarningsPaise: PAISE,
      slabPreview: { type: 'object', additionalProperties: true },
      approximate: BOOL,
    },
    ['offerId', 'rideId', 'expiresAt', 'paymentMode', 'netEarningsPaise'],
  ),
  RideOfferDeclineDto: obj({ reasonCode: STR }, ['reasonCode']),
  RideAssignmentDto: obj(
    {
      assignmentId: STR,
      rideId: STR,
      leaseToken: STR,
      leaseExpiresAt: DT,
      ride: REF('RideDto'),
    },
    ['assignmentId', 'rideId', 'leaseToken', 'leaseExpiresAt'],
  ),
  RideArrivalDto: obj(
    { lat: { type: 'number' }, lng: { type: 'number' }, accuracyM: { type: 'number', minimum: 0 }, capturedAt: DT },
    ['lat', 'lng'],
  ),
  RideOtpVerifyDto: obj(
    { otp: { type: 'string', pattern: '^[0-9]{4,6}$' }, lat: { type: 'number' }, lng: { type: 'number' }, photoRef: STR },
    ['otp'],
  ),
  RideReassignDto: obj({ riderId: STR, reason: STR, note: STR }, ['reason']),

  RiderFinanceSummaryDto: obj(
    {
      currency: { type: 'string', enum: ['INR'] },
      payablePaise: PAISE,
      duesPaise: PAISE,
      todayEarningsPaise: PAISE,
      todayRideCount: INT,
      todayCommissionPaise: PAISE,
      slabNumber: INT,
      rateBps: INT,
      nextSlabRidesRemaining: INT,
      onlineSharePct: { type: 'number', minimum: 0, maximum: 100 },
      rollingWindowRides: INT,
      paymentPolicy: { type: 'string', enum: ['standard', 'online_only'] },
      duesCaps: { type: 'object', properties: { softPaise: PAISE, hardPaise: PAISE } },
      instantPayout: { type: 'object', additionalProperties: true },
      commissionSlabs: { type: 'array', items: { type: 'object' } },
      onlinePolicy: { type: 'object' },
    },
    ['payablePaise', 'duesPaise', 'todayEarningsPaise', 'todayRideCount', 'paymentPolicy'],
  ),
  RiderLedgerEntryDto: obj(
    {
      entryId: STR,
      riderId: STR,
      type: {
        type: 'string',
        enum: [
          'ride_fare',
          'commission',
          'cash_collected',
          'settlement_payout',
          'payout',
          'payout_fee',
          'incentive',
          'penalty',
          'reversal',
          'adjustment',
        ],
      },
      amountPaise: { type: 'integer', description: 'Signed paise: positive credit (payable), negative debit.' },
      balanceAfterPaise: { type: 'integer' },
      rideId: STR,
      referenceType: STR,
      referenceId: STR,
      description: STR,
      occurredAt: DT,
    },
    ['entryId', 'riderId', 'type', 'amountPaise', 'occurredAt'],
  ),
  RiderComplianceDto: obj(
    {
      riderId: STR,
      paymentPolicy: { type: 'string', enum: ['standard', 'online_only'] },
      onlineSharePct: { type: 'number', minimum: 0, maximum: 100 },
      rollingWindowRides: INT,
      payablePaise: PAISE,
      duesPaise: PAISE,
      slabOverrideRateBps: INT,
      onlineOnlyOverride: BOOL,
      duesCaps: { type: 'object', properties: { softPaise: PAISE, hardPaise: PAISE } },
      reason: STR,
      updatedAt: DT,
    },
    ['riderId', 'paymentPolicy', 'duesPaise'],
  ),
  RiderComplianceUpdateDto: obj(
    {
      slabOverrideRateBps: { type: 'integer', minimum: 0, maximum: 10000 },
      onlineOnlyOverride: BOOL,
      clearOverrides: BOOL,
      reason: { type: 'string', minLength: 5, maxLength: 500 },
    },
    ['reason'],
  ),
  RiderLedgerAdjustmentDto: obj(
    {
      type: { type: 'string', enum: ['incentive', 'penalty', 'adjustment'] },
      amountPaise: { type: 'integer', description: 'Signed integer paise; positive credit, negative debit.' },
      reason: { type: 'string', minLength: 5, maxLength: 500 },
      referenceId: STR,
    },
    ['type', 'amountPaise', 'reason'],
  ),

  RideZoneDto: obj(
    {
      zoneId: STR,
      name: STR,
      city: STR,
      tier: { type: 'string', enum: ['tier_1', 'tier_2', 'tier_3'] },
      pincodes: arr(STR),
      maxRoadKm: { type: 'number', minimum: 1 },
      enabledVehicleClasses: arr({ type: 'string', enum: [...RIDE_VEHICLE_CLASSES] }),
      paymentMethods: arr({ type: 'string', enum: [...RIDE_PAYMENT_MODES] }),
      serviceHours: { type: 'object', additionalProperties: true },
      supportCoverageWindow: { type: 'object', additionalProperties: true },
      fallbackDistanceAllowed: BOOL,
      permitFlags: { type: 'object', additionalProperties: true },
      cancellationPolicy: { type: 'object', additionalProperties: true },
      commissionRuleRef: STR,
      minimumSupply: { type: 'object', additionalProperties: true },
      active: BOOL,
    },
    ['zoneId', 'city', 'tier', 'pincodes', 'enabledVehicleClasses', 'paymentMethods', 'active'],
  ),
  RideZoneUpsertDto: { type: 'object', additionalProperties: true },
  RideRateCardDto: obj(
    {
      rateCardId: STR,
      version: INT,
      zoneId: STR,
      cityTier: { type: 'string', enum: ['tier_1', 'tier_2', 'tier_3'] },
      vehicleClass: { type: 'string', enum: [...RIDE_VEHICLE_CLASSES] },
      currency: { type: 'string', enum: ['INR'] },
      effectiveFrom: DT,
      effectiveTo: DT,
      baseFarePaise: PAISE,
      includedKm: { type: 'number', minimum: 0 },
      perKmPaise: PAISE,
      perMinPaise: PAISE,
      minFarePaise: PAISE,
      nightWindow: { type: 'object', additionalProperties: true },
      nightMultiplierBps: { type: 'integer', minimum: 10000 },
      waitingFreeMinutes: { type: 'number', minimum: 0 },
      waitingPerMinPaise: PAISE,
      freePickupKm: { type: 'number', minimum: 0 },
      pickupPerKmPaise: PAISE,
      platformFeePaise: PAISE,
      taxPct: { type: 'number', minimum: 0 },
      active: BOOL,
    },
    ['rateCardId', 'version', 'vehicleClass', 'baseFarePaise', 'perKmPaise', 'minFarePaise', 'active'],
  ),
  RideRateCardQueryDto: obj({ zoneId: STR, vehicleClass: STR, active: STR }),
  RideRateCardUpsertDto: { type: 'object', additionalProperties: true },

  RideLiveOpsSnapshotDto: obj(
    {
      generatedAt: DT,
      counts: { type: 'object', additionalProperties: true },
      activeRides: arr({ type: 'object', additionalProperties: true }),
      staleLocationRiderIds: arr(STR),
    },
    ['generatedAt', 'counts', 'activeRides'],
  ),
  RideSettlementTransferDto: obj(
    {
      transferId: STR,
      rideId: STR,
      riderId: STR,
      paymentMode: { type: 'string', enum: [...RIDE_PAYMENT_MODES] },
      grossChargePaise: PAISE,
      commissionPaise: PAISE,
      platformFeePaise: PAISE,
      duesOffsetPaise: PAISE,
      platformSharePaise: PAISE,
      riderTransferPaise: PAISE,
      settlementMode: { type: 'string', enum: [...RIDE_SETTLEMENT_MODES] },
      status: { type: 'string', enum: ['pending', 'on_hold', 'processing', 'paid', 'failed', 'reversed', 'cancelled'] },
      providerReference: STR,
      createdAt: DT,
    },
    ['transferId', 'rideId', 'riderId', 'platformSharePaise', 'riderTransferPaise', 'status'],
  ),
  RideSettlementQueryDto: obj({ status: STR, riderId: STR, from: DT, to: DT, page: INT, limit: INT }),
  RideSettlementExceptionDto: obj(
    { exceptionId: STR, type: STR, severity: STR, rideId: STR, transferId: STR, expectedPaise: INT, actualPaise: INT, message: STR, createdAt: DT },
    ['exceptionId', 'type', 'message'],
  ),
  RideSettlementReconcileRequestDto: obj({ periodFrom: DT, periodTo: DT }, ['periodFrom', 'periodTo']),
  RideSettlementReconcileResultDto: obj(
    {
      periodFrom: DT,
      periodTo: DT,
      matchedCount: INT,
      exceptionCount: INT,
      totalCommissionPaise: PAISE,
      totalPlatformFeePaise: PAISE,
      totalDuesOffsetPaise: PAISE,
      totalRiderTransferPaise: PAISE,
      ledgerDriftPaise: { type: 'integer' },
    },
    ['matchedCount', 'exceptionCount', 'ledgerDriftPaise'],
  ),

  RideWebhookAckDto: obj(
    { received: BOOL, duplicate: BOOL, eventId: STR, status: STR, reason: STR },
    ['received'],
  ),
  RidePaymentWebhookDto: { type: 'object', additionalProperties: true, description: 'Raw gateway payload; verified over raw body before parsing.' },
  RideSettlementWebhookDto: { type: 'object', additionalProperties: true, description: 'Raw gateway settlement/transfer payload; verified over raw body.' },

  RideTrackResponseDto: obj(
    {
      rideId: STR,
      status: { type: 'string', enum: [...RIDE_STATUSES] },
      etaMin: { type: 'number', minimum: 0 },
      approximate: BOOL,
      driver: REF('RideDriverSnapshotDto'),
      pickup: REF('RideGeoPointDto'),
      drop: REF('RideGeoPointDto'),
      timeline: arr({ type: 'object', additionalProperties: true }),
    },
    ['rideId', 'status'],
  ),
  RideTrackResumeQueryDto: obj({ lastSeq: { type: 'integer', minimum: 0 } }),
  RideTrackPollResponseDto: obj(
    { events: arr(REF('RideRealtimeEnvelopeDto')), nextSeq: INT, hasMore: BOOL },
    ['events', 'nextSeq'],
  ),
  RideRealtimeEnvelopeDto: obj(
    { seq: INT, rideId: STR, type: STR, data: { type: 'object', additionalProperties: true }, sentAt: DT },
    ['seq', 'rideId', 'type'],
  ),
};

function pathParameters(path: string): JsonSchema[] {
  const params: JsonSchema[] = [];
  const re = /\{([A-Za-z0-9_]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(path))) {
    params.push({ name: match[1], in: 'path', required: true, schema: { type: 'string' } });
  }
  return params;
}

function responseSchema(responseDto: string): JsonSchema {
  if (responseDto.endsWith('[]')) return refArr(responseDto.slice(0, -2));
  return REF(responseDto);
}

function operationFor(route: RideRouteContract): Record<string, unknown> {
  const scheme = RIDE_SECURITY_SCHEMES[route.auth];
  const parameters: JsonSchema[] = [...pathParameters(route.path)];
  if (route.idempotency === 'required') {
    parameters.push({
      name: RIDES_HEADERS.idempotencyKey,
      in: 'header',
      required: true,
      schema: { type: 'string', pattern: RIDES_IDEMPOTENCY_KEY_PATTERN },
      description: `Idempotency key; replay window ${RIDES_IDEMPOTENCY_TTL_HOURS}h; same key + different body returns 409.`,
    });
  }
  if (route.queryDto) parameters.push({ name: 'query', in: 'query', required: false, schema: REF(route.queryDto) });
  if (route.auth === 'webhookSignature') {
    parameters.push(
      { name: RIDES_HEADERS.razorpaySignature, in: 'header', required: false, schema: { type: 'string' } },
      { name: RIDES_HEADERS.razorpayEventId, in: 'header', required: false, schema: { type: 'string' } },
      { name: RIDES_HEADERS.webhookSignature, in: 'header', required: false, schema: { type: 'string' } },
      { name: RIDES_HEADERS.webhookTimestamp, in: 'header', required: false, schema: { type: 'string' } },
      { name: RIDES_HEADERS.webhookEventId, in: 'header', required: false, schema: { type: 'string' } },
    );
  }
  const operation: Record<string, unknown> = {
    tags: [route.tag],
    operationId: route.operationId,
    summary: route.summary,
    ...(route.notes ? { description: route.notes } : {}),
    security: scheme ? [{ [scheme]: [] }] : [],
    ...(parameters.length ? { parameters } : {}),
    responses: {
      [String(route.successStatus)]: {
        description: 'Success',
        content: {
          [route.responseContentType || 'application/json']: { schema: responseSchema(route.responseDto) },
        },
      },
      default: {
        description: 'Error',
        content: { 'application/json': { schema: REF('RideApiError') } },
      },
    },
  };
  if (route.requestDto) {
    operation.requestBody = {
      required: true,
      content: { 'application/json': { schema: REF(route.requestDto) } },
    };
  }
  return operation;
}

export interface RidesOpenApiDocument {
  openapi: string;
  info: { title: string; version: string; description: string };
  servers: Array<{ url: string }>;
  paths: Record<string, Record<string, unknown>>;
  components: {
    securitySchemes: Record<string, unknown>;
    schemas: Record<string, JsonSchema>;
  };
}

export function buildRidesOpenApiDocument(): RidesOpenApiDocument {
  const paths: Record<string, Record<string, unknown>> = {};
  const referenced = new Set<string>(['RideApiError']);
  for (const route of RIDE_ROUTES) {
    const key = route.path;
    if (!paths[key]) paths[key] = {};
    paths[key][route.method.toLowerCase()] = operationFor(route);
    if (route.requestDto) referenced.add(route.requestDto);
    if (route.queryDto) referenced.add(route.queryDto);
    referenced.add(route.responseDto.endsWith('[]') ? route.responseDto.slice(0, -2) : route.responseDto);
  }
  // Include transitive schema references (RideDto -> RideFareBreakdownDto etc.)
  const schemas: Record<string, JsonSchema> = {};
  const pending = [...referenced];
  const seen = new Set<string>();
  while (pending.length) {
    const name = pending.pop() as string;
    if (seen.has(name)) continue;
    seen.add(name);
    let schema = RIDE_DTO_SCHEMAS[name];
    if (!schema) {
      schema = { type: 'object', additionalProperties: true, description: `${name} (details defined in docs/rides/API-CONTRACTS.md)` };
      RIDE_DTO_SCHEMAS[name] = schema;
    }
    schemas[name] = schema;
    const serialized = JSON.stringify(schema);
    const refRe = /#\/components\/schemas\/([A-Za-z0-9_]+)/g;
    let match: RegExpExecArray | null;
    while ((match = refRe.exec(serialized))) {
      if (!seen.has(match[1])) pending.push(match[1]);
    }
  }
  return {
    openapi: '3.0.3',
    info: {
      title: 'WheelHouse Local Rides API (Phase 0 contract)',
      version: `${RIDES_API_VERSION}.0`,
      description: [
        `Contract version ${RIDES_CONTRACT_VERSION}. Local on-demand passenger rides only (bike, auto, cab hatchback/sedan/SUV).`,
        'Money convention: all amounts are integer paise (`...Paise`).',
        `Commission slabs (marginal per IST day): ${RIDE_COMMISSION_SLABS.map((s) => `${s.fromRide}-${s.toRide ?? '+'} @ ${s.rateBps / 100}%`).join(', ')}.`,
        `Platform fee ${RIDE_PLATFORM_FEE_PAISE} paise (additive customer charge). Pass ${RIDE_PASS_DEFAULTS.pricePaise} paise/month.`,
        `Online rule ${RIDE_ONLINE_POLICY.minOnlineSharePct}% over last ${RIDE_ONLINE_POLICY.rollingWindowRides} rides (min sample ${RIDE_ONLINE_POLICY.minSampleRides}, recovery ${RIDE_ONLINE_POLICY.recoveryHysteresisPct}%).`,
        `Dues caps paise: ${Object.entries(RIDE_DUES_CAPS_PAISE).map(([k, v]) => `${k} soft ${v.softPaise}/hard ${v.hardPaise}`).join(', ')}.`,
        `Instant payout defaults: ${RIDE_PAYOUT_POLICY_DEFAULTS.freeInstantPayoutsPerDay} free/day above ${RIDE_PAYOUT_POLICY_DEFAULTS.freeInstantMinAmountPaise} paise, extra fee ${RIDE_PAYOUT_POLICY_DEFAULTS.extraInstantFeePaise} paise.`,
        `Settlement modes: ${RIDE_SETTLEMENT_MODES.join(', ')}. Razorpay Route split is gated until finance/PA approval (see docs/rides/PAYMENTS-AND-ROUTE-COMPLIANCE.md).`,
        'Base path: /api/v1 (webhooks at /webhook/rides/*). All money/state mutations require Idempotency-Key.',
        `Common headers: ${Object.values(RIDES_HEADERS).join(', ')}. Prefix: ${RIDES_API_PREFIX}.`,
      ].join(' '),
    },
    servers: [{ url: '/' }],
    paths,
    components: {
      securitySchemes: {
        customerBearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Customer portal JWT (portal routes only)' },
        riderBearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Rider workspace JWT (rider routes only)' },
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Staff JWT (admin routes + permissions)' },
        webhookSignature: {
          type: 'apiKey',
          in: 'header',
          name: RIDES_HEADERS.webhookSignature,
          description: 'HMAC-SHA256 over `${X-Rides-Timestamp}.${rawBody}`; Razorpay live webhooks use X-Razorpay-Signature over raw body.',
        },
      },
      schemas,
    },
  };
}

export { RIDE_ROUTE_COUNT } from './ride-route-manifest';
