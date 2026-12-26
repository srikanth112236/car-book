import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { plainToInstance } from 'class-transformer';
import { validateSync, ValidationError } from 'class-validator';
import {
  PageQueryDto,
  RideApiError,
  RideCallSessionDto,
  RideCallSessionRequestDto,
  RideCashCollectionConfirmDto,
  RideChatMessageDto,
  RideChatMessageRequestDto,
  RideChatThreadDto,
  RideCreateRequestDto,
  RideDynamicQrDto,
  RideFareLineItemDto,
  RideGeoPointDto,
  RideOfferDto,
  RidePickupCompensationDto,
  RidePreferencesDto,
  RidePreferencesUpdateDto,
  RideSafetyEventDto,
  RideSafetyEventUpdateDto,
  RideSmoothDriverSignalAckDto,
  RideSmoothDriverSignalItemDto,
  RideSmoothDriverSignalRequestDto,
  RideSosQueueQueryDto,
  RideSosRequestDto,
  RideWaitingMeterDto,
  RideOtpVerifyDto,
  RidePaymentFailureGuidanceDto,
  RidePaymentGuardrailsDto,
  RidePaymentModeAvailabilityDto,
  RidePaymentModeSelectDto,
  RidePaymentOrderRequestDto,
  RidePaymentQrRequestDto,
  RidePaymentStatusDto,
  RidePassPaymentOrderDto,
  RidePassReceiptDto,
  RidePassStatusDto,
  RidePenaltyAppealDto,
  RidePenaltyDto,
  RidePenaltyListQueryDto,
  RidePenaltyResolveDto,
  RideQuoteRequestDto,
  RideRateCardUpsertDto,
  RideReceiptDto,
  RideServiceabilityRequestDto,
  RideZoneDto,
  RiderLedgerAdjustmentDto,
  RiderLinkedAccountOnboardDto,
  RideAdvanceCreateOfferRequestDto,
  RideAdvanceAcceptRequestDto,
  RideAdvanceRepayRequestDto,
  RideSupportCreateTicketRequestDto,
  RideSupportMessageRequestDto,
  RideSupportUpdateTicketRequestDto,
  RideSupportEscalateRequestDto,
  RideSupportAdminQueueQueryDto,
} from './index';
import { RIDE_DTO_REGISTRY, resolveRideDtoClass } from './dto-registry';
import { RIDE_ROUTES } from './ride-route-manifest';
import { buildRidesOpenApiDocument } from './ride-openapi';
import { RIDE_ERROR_CODES } from './ride-domain';

function flattenErrors(errors: ValidationError[], prefix = ''): string[] {
  const out: string[] = [];
  for (const err of errors) {
    const key = prefix ? `${prefix}.${err.property}` : err.property;
    out.push(key);
    if (err.children?.length) out.push(...flattenErrors(err.children, key));
  }
  return out;
}

function propertyErrors(cls: new () => unknown, plain: Record<string, unknown>): string[] {
  const instance = plainToInstance(cls as never, plain);
  return flattenErrors(validateSync(instance as object, { whitelist: true, forbidNonWhitelisted: true }));
}

const validPoint = { lat: 17.4139, lng: 78.4391, pincode: '500081', addressLabel: 'Hitech City' };

describe('local rides DTO catalogue (Phase 0.3)', () => {
  it('resolves every manifest DTO name in the registry and the generated OpenAPI', () => {
    const doc = buildRidesOpenApiDocument();
    const missingRegistry: string[] = [];
    const missingSchema: string[] = [];
    for (const route of RIDE_ROUTES) {
      for (const name of [route.requestDto, route.queryDto, route.responseDto]) {
        if (!name) continue;
        if (!resolveRideDtoClass(name)) missingRegistry.push(`${route.operationId}:${name}`);
        const clean = name.endsWith('[]') ? name.slice(0, -2) : name;
        if (!(doc.components.schemas as Record<string, unknown>)[clean]) {
          missingSchema.push(`${route.operationId}:${clean}`);
        }
      }
    }
    expect(missingRegistry).toEqual([]);
    expect(missingSchema).toEqual([]);
    expect(Object.keys(RIDE_DTO_REGISTRY).length).toBeGreaterThanOrEqual(66);
    expect(Object.keys(doc.components.schemas).length).toBeGreaterThanOrEqual(66);
    expect(doc.components.schemas.RideApiError).toBeTruthy();
  });

  it('adds version/correlation headers to every success response and required idempotency params', () => {
    const doc = buildRidesOpenApiDocument() as any;
    for (const [routePath, methods] of Object.entries(doc.paths)) {
      for (const [method, op] of Object.entries(methods as Record<string, any>)) {
        const success = Object.keys(op.responses).find((code) => code.startsWith('2')) as string;
        expect({ route: `${method} ${routePath}`, header: Boolean(op.responses[success].headers) }).toEqual({
          route: `${method} ${routePath}`,
          header: true,
        });
        expect(op.responses[success].headers['X-API-Version']).toBeTruthy();
        expect(op.responses[success].headers['X-Correlation-Id']).toBeTruthy();
      }
    }
    const create = doc.paths['/api/v1/portal/rides'].post;
    expect(create.parameters.find((p: any) => p.name === 'Idempotency-Key' && p.in === 'header' && p.required)).toBeTruthy();
    const serviceability = doc.paths['/api/v1/public/rides/serviceability'].post;
    expect(serviceability.parameters?.find((p: any) => p.name === 'Idempotency-Key')).toBeUndefined();
    const adminZones = doc.paths['/api/v1/admin/rides/zones'].get;
    expect((adminZones.parameters ?? []).some((p: any) => p.name === 'Idempotency-Key')).toBe(false);
    const list = doc.paths['/api/v1/portal/rides'].get;
    expect(list.parameters.some((p: any) => p.name === 'limit' && p.in === 'query' && p.schema.maximum === 200)).toBe(true);
  });

  it('validates serviceability and quote requests', () => {
    expect(propertyErrors(RideServiceabilityRequestDto, { pickup: validPoint, drop: validPoint })).toEqual([]);
    expect(
      propertyErrors(RideServiceabilityRequestDto, {
        pickup: { ...validPoint, pincode: '012345' },
        drop: validPoint,
      }),
    ).toContain('pickup.pincode');
    expect(
      propertyErrors(RideServiceabilityRequestDto, { pickup: { ...validPoint, lat: 91 }, drop: validPoint }),
    ).toContain('pickup.lat');
    expect(propertyErrors(RideServiceabilityRequestDto, { pickup: validPoint, drop: validPoint, unknown: 1 })).toContain(
      'unknown',
    );

    expect(propertyErrors(RideQuoteRequestDto, { pickup: validPoint, drop: validPoint, vehicleClass: 'CAB_MINI' })).toEqual(
      [],
    );
    expect(
      propertyErrors(RideQuoteRequestDto, { pickup: validPoint, drop: validPoint, vehicleClass: 'TRUCK' }),
    ).toContain('vehicleClass');
    expect(
      propertyErrors(RideQuoteRequestDto, {
        pickup: validPoint,
        drop: validPoint,
        vehicleClass: 'BIKE',
        paymentMode: 'wallet',
      }),
    ).toContain('paymentMode');
    expect(propertyErrors(RideQuoteRequestDto, { pickup: validPoint, vehicleClass: 'AUTO' })).toContain('drop');
  });

  it('validates create, payment-mode, OTP and tracking inputs', () => {
    expect(
      propertyErrors(RideCreateRequestDto, {
        quoteToken: 'q'.repeat(32),
        paymentMode: 'online',
        pickupNote: 'Gate 2',
      }),
    ).toEqual([]);
    expect(propertyErrors(RideCreateRequestDto, { quoteToken: 'short' })).toContain('quoteToken');
    expect(propertyErrors(RideCreateRequestDto, { quoteToken: 'q'.repeat(32), paymentMode: 'card' })).toContain(
      'paymentMode',
    );

    expect(propertyErrors(RidePaymentModeSelectDto, { mode: 'company_qr' })).toEqual([]);
    expect(propertyErrors(RidePaymentModeSelectDto, { mode: 'cash', confirmedCashReceived: true })).toEqual([]);
    expect(propertyErrors(RidePaymentModeSelectDto, { mode: 'upi' })).toContain('mode');
    expect(propertyErrors(RidePaymentModeSelectDto, { mode: 'cash', confirmedCashReceived: 'yes' })).toContain(
      'confirmedCashReceived',
    );

    expect(propertyErrors(RidePaymentOrderRequestDto, { mode: 'online' })).toEqual([]);
    expect(propertyErrors(RidePaymentOrderRequestDto, { mode: 'online', prepaid: true })).toEqual([]);
    expect(propertyErrors(RidePaymentOrderRequestDto, { mode: 'online', prepaid: 'yes' })).toContain('prepaid');
    // Client-sent amount fields are rejected by whitelist validation (server-derived only).
    expect(
      propertyErrors(RidePaymentOrderRequestDto, { mode: 'online', amountPaise: 7400 }),
    ).toContain('amountPaise');
    expect(
      propertyErrors(RidePaymentOrderRequestDto, { mode: 'online', totalChargePaise: 1 }),
    ).toContain('totalChargePaise');

    expect(propertyErrors(RidePaymentQrRequestDto, {})).toEqual([]);
    expect(propertyErrors(RidePaymentQrRequestDto, { ttlSeconds: 120, regenerate: true })).toEqual([]);
    expect(propertyErrors(RidePaymentQrRequestDto, { expire: true })).toEqual([]);
    expect(propertyErrors(RidePaymentQrRequestDto, { action: 'regenerate' })).toEqual([]);
    expect(propertyErrors(RidePaymentQrRequestDto, { action: 'refresh' })).toContain('action');
    expect(propertyErrors(RidePaymentQrRequestDto, { ttlSeconds: 5 })).toContain('ttlSeconds');
    expect(propertyErrors(RidePaymentQrRequestDto, { amountPaise: 7400 })).toContain('amountPaise');

    // Phase 4.4 cash collection confirmation: optional note only; client amounts rejected.
    expect(propertyErrors(RideCashCollectionConfirmDto, {})).toEqual([]);
    expect(propertyErrors(RideCashCollectionConfirmDto, { note: 'Cash handed over at drop' })).toEqual([]);
    expect(propertyErrors(RideCashCollectionConfirmDto, { note: 'x'.repeat(301) })).toContain('note');
    expect(propertyErrors(RideCashCollectionConfirmDto, { amountPaise: 7400 })).toContain('amountPaise');
    expect(propertyErrors(RideCashCollectionConfirmDto, { cashCollectedPaise: 7400 })).toContain('cashCollectedPaise');

    expect(
      propertyErrors(RidePaymentStatusDto, {
        rideId: 'ride_1',
        status: 'paid',
        amountDuePaise: 10300,
        amountPaidPaise: 10300,
        lockedFarePaise: 10300,
        personalQrWarning: 'Pay only the exact locked fare shown in the app.',
      }),
    ).toEqual([]);
    expect(
      propertyErrors(RidePaymentStatusDto, {
        rideId: 'ride_1',
        status: 'pending',
        amountDuePaise: 10300,
        amountPaidPaise: 0,
        lockedFarePaise: -1,
      }),
    ).toContain('lockedFarePaise');

    const validQr = {
      qrId: 'rqr_1234567890abcdef',
      rideId: 'ride_1',
      provider: 'dev-upi-qr',
      upiUri: 'upi://pay?pa=wheelhouse@upi&am=74.00&cur=INR&tr=ride_1',
      amountPaise: 7400,
      currency: 'INR',
      expiresAt: new Date().toISOString(),
    };
    expect(propertyErrors(RideDynamicQrDto, validQr)).toEqual([]);
    expect(propertyErrors(RideDynamicQrDto, { ...validQr, status: 'active' })).toEqual([]);
    expect(propertyErrors(RideDynamicQrDto, { ...validQr, status: 'bogus' })).toContain('status');

    expect(
      propertyErrors(RidePaymentStatusDto, {
        rideId: 'ride_1',
        status: 'pending',
        amountDuePaise: 10300,
        amountPaidPaise: 0,
        qrStatus: 'active',
        pollIntervalMs: 2000,
        pollAfterMs: 2000,
      }),
    ).toEqual([]);
    expect(
      propertyErrors(RidePaymentStatusDto, {
        rideId: 'ride_1',
        status: 'pending',
        amountDuePaise: 10300,
        amountPaidPaise: 0,
        pollIntervalMs: 100,
      }),
    ).toContain('pollIntervalMs');

    expect(propertyErrors(RideOtpVerifyDto, { otp: '123456', lat: 17.4, lng: 78.4 })).toEqual([]);
    expect(propertyErrors(RideOtpVerifyDto, { otp: '1234' })).toEqual([]);
    expect(propertyErrors(RideOtpVerifyDto, { otp: '12ab' })).toContain('otp');
    expect(propertyErrors(RideOtpVerifyDto, { otp: '123' })).toContain('otp');
    expect(propertyErrors(RideOtpVerifyDto, { otp: '1234567' })).toContain('otp');
  });

  it('enforces integer paise on money DTOs and required paise fields', () => {
    expect(new RideGeoPointDto().lat).toBeUndefined();
    expect(propertyErrors(RideRateCardUpsertDto, { baseFarePaise: 2500, perKmPaise: 1200 })).toEqual([]);
    expect(propertyErrors(RideRateCardUpsertDto, { baseFarePaise: 0 })).toEqual([]);
    expect(propertyErrors(RideRateCardUpsertDto, { baseFarePaise: 100.5 })).toContain('baseFarePaise');
    expect(propertyErrors(RideRateCardUpsertDto, { baseFarePaise: -1 })).toContain('baseFarePaise');
    expect(propertyErrors(RideRateCardUpsertDto, { perKmPaise: '1200' })).toEqual([]); // Type(() => Number) coercion
    expect(propertyErrors(RideRateCardUpsertDto, { nightMultiplierBps: 9000 })).toContain('nightMultiplierBps'); // < 1.0x
    expect(propertyErrors(RideRateCardUpsertDto, { taxPct: 101 })).toContain('taxPct');

    expect(propertyErrors(RiderLedgerAdjustmentDto, { type: 'penalty', amountPaise: -500, reason: 'Late pickup' })).toEqual(
      [],
    );
    expect(
      propertyErrors(RiderLedgerAdjustmentDto, { type: 'penalty', amountPaise: -5.5, reason: 'Late pickup' }),
    ).toContain('amountPaise');
    expect(propertyErrors(RiderLedgerAdjustmentDto, { type: 'bonus', amountPaise: 100, reason: 'Good ride' })).toContain(
      'type',
    );

    expect(
      propertyErrors(RidePaymentStatusDto, {
        rideId: 'ride_1',
        status: 'pending',
        amountDuePaise: 10300,
        amountPaidPaise: 0,
      }),
    ).toEqual([]);
    expect(
      propertyErrors(RidePaymentStatusDto, {
        rideId: 'ride_1',
        status: 'pending',
        amountDuePaise: -1,
        amountPaidPaise: 0,
      }),
    ).toContain('amountDuePaise');

    expect(
      propertyErrors(RideOfferDto, {
        offerId: 'off_1',
        rideId: 'ride_1',
        vehicleClass: 'BIKE',
        expiresAt: new Date().toISOString(),
        paymentMode: 'online',
        netEarningsPaise: 8500,
      }),
    ).toEqual([]);
  });

  it('validates Phase 4.5 guardrail, mode availability, failure guidance, receipt and pass receipt DTOs', () => {
    const guardrails = {
      tipPromptPolicy: 'disabled',
      advanceTipPrompts: false,
      postBookingFeePrompts: false,
      midCheckoutPriceChanges: false,
      fareLockedAtStart: true,
      fareLockedAtEnd: true,
      showExactLockedFare: true,
      personalQrWarning: 'Pay only the exact locked fare shown in the app.',
      policyCopy: 'No advance tip prompts or hidden fees.',
    };
    const availability = [
      { mode: 'online', available: true, label: 'Pay online in app' },
      { mode: 'cash', available: false, reasonCode: 'CASH_MODE_DISABLED', label: 'Pay cash to driver' },
    ];
    const guidance = {
      failed: true,
      failedAttempts: 1,
      retryAllowed: true,
      changeModeAllowed: true,
      recommendedActions: ['retry', 'change_mode'],
      lastFailureReason: 'payment_failed',
      lastFailedAt: new Date().toISOString(),
      message: 'Payment failed. Retry or change mode.',
    };
    expect(
      propertyErrors(RidePaymentStatusDto, {
        rideId: 'ride_1',
        status: 'pending',
        amountDuePaise: 7400,
        amountPaidPaise: 0,
        guardrails,
        paymentModeAvailability: availability,
        failureGuidance: guidance,
      }),
    ).toEqual([]);
    expect(
      propertyErrors(RidePaymentStatusDto, {
        rideId: 'ride_1',
        status: 'pending',
        amountDuePaise: 7400,
        amountPaidPaise: 0,
        guardrails: { ...guardrails, tipPromptPolicy: 'advance', advanceTipPrompts: 'no' },
        paymentModeAvailability: [{ mode: 'card', available: true, label: 'Card' }],
        failureGuidance: { ...guidance, recommendedActions: ['tip'] },
      }).sort(),
    ).toEqual(
      [
        'guardrails',
        'guardrails.advanceTipPrompts',
        'guardrails.tipPromptPolicy',
        'paymentModeAvailability',
        'paymentModeAvailability.0',
        'paymentModeAvailability.0.mode',
        'failureGuidance',
        'failureGuidance.recommendedActions',
      ].sort(),
    );

    expect(
      propertyErrors(RidePaymentGuardrailsDto, guardrails),
    ).toEqual([]);
    expect(propertyErrors(RidePaymentModeAvailabilityDto, availability[0])).toEqual([]);
    expect(propertyErrors(RidePaymentFailureGuidanceDto, guidance)).toEqual([]);

    const receipt = {
      receiptId: 'rcpt_0123456789abcdef0123',
      kind: 'ride',
      rideId: 'ride_1',
      issuedAt: new Date().toISOString(),
      rideStatus: 'completed',
      paymentStatus: 'paid',
      mode: 'online',
      currency: 'INR',
      totalChargePaise: 7400,
      amountPaidPaise: 7400,
      amountDuePaise: 0,
      lockedFarePaise: 7400,
      tipPaise: 0,
      tipPrompted: false,
      personalQrWarning: 'Never pay a personal QR.',
      guardrails,
      refund: {
        refundId: 'rfd_1',
        amountPaise: 2400,
        status: 'provider_refund_processed',
        providerRefundStatus: 'processed',
      },
    };
    expect(propertyErrors(RideReceiptDto, receipt)).toEqual([]);
    expect(
      propertyErrors(RideReceiptDto, {
        ...receipt,
        kind: 'pass',
        tipPaise: -1,
        guardrails: { ...guardrails, fareLockedAtStart: 'yes' },
        refund: { ...receipt.refund, amountPaise: -1 },
      }).sort(),
    ).toEqual(
      [
        'kind',
        'tipPaise',
        'guardrails',
        'guardrails.fareLockedAtStart',
        'refund',
        'refund.amountPaise',
      ].sort(),
    );

    const passReceipt = {
      receiptId: 'prcpt_0123456789abcdef0123',
      kind: 'pass',
      planId: 'wheelhouse_pass_monthly',
      amountPaise: 9900,
      currency: 'INR',
      periodStart: new Date().toISOString(),
      periodEnd: new Date(Date.now() + 86400000).toISOString(),
      status: 'paid',
      live: false,
      devMode: true,
      disclosure: 'Dev pass receipt.',
      tipPaise: 0,
      issuedAt: new Date().toISOString(),
    };
    expect(propertyErrors(RidePassReceiptDto, passReceipt)).toEqual([]);
    expect(propertyErrors(RidePassReceiptDto, { ...passReceipt, kind: 'ride', status: 'unknown', tipPaise: -1 }).sort()).toEqual(
      ['kind', 'status', 'tipPaise'].sort(),
    );
    const passPendingPayment = {
      paymentId: 'rpp_0123456789abcdef0123',
      passId: 'ps_1',
      planId: 'wheelhouse_pass_monthly',
      provider: 'rides-dev-gateway',
      providerOrderId: 'dev_order_0123456789abcdef0123',
      amountPaise: 9900,
      currency: 'INR',
      status: 'pending',
      live: false,
      devMode: true,
      disclosure: 'Dev pass order.',
    };
    expect(propertyErrors(RidePassPaymentOrderDto, passPendingPayment)).toEqual([]);
    expect(
      propertyErrors(RidePassPaymentOrderDto, { ...passPendingPayment, amountPaise: 0, status: 'bogus' }).sort(),
    ).toEqual(['amountPaise', 'status'].sort());
    expect(
      propertyErrors(RidePassStatusDto, {
        active: true,
        status: 'active',
        pricePaise: 9900,
        feeWaivedRidesUsed: 0,
        feeWaivedRidesLimit: 10,
        latestReceipt: passReceipt,
        planId: 'wheelhouse_pass_monthly',
        plan: { pricePaise: 9900 },
        autoRenew: true,
        pendingPayment: passPendingPayment,
      }),
    ).toEqual([]);
  });

  it('validates driver penalty + appeal DTOs (Phase 6.3)', () => {
    const penalty = {
      penaltyId: 'rpen_0123456789abcdef01234567',
      riderId: 'rider_1',
      rideId: 'ride_1',
      type: 'post_accept_cancel',
      status: 'appealed',
      amountPaise: 2000,
      currency: 'INR',
      reasonCode: 'changed_mind',
      rideStatus: 'en_route_pickup',
      cooldownMinutes: 30,
      cooldownUntil: new Date().toISOString(),
      ledgerEntryId: 'mle_0123456789abcdef01234567',
      evidenceRefs: ['ride_1'],
      policySnapshot: { driverPenaltyPolicy: { appealWindowHours: 48 } },
      appealDeadlineAt: new Date(Date.now() + 3600_000).toISOString(),
      appealReason: 'Medical emergency proof attached',
      appealEvidenceRefs: ['note:1'],
      appealSubmittedAt: new Date().toISOString(),
    };
    expect(propertyErrors(RidePenaltyDto, penalty)).toEqual([]);
    expect(
      propertyErrors(RidePenaltyDto, {
        ...penalty,
        type: 'other',
        status: 'unknown',
        amountPaise: 10.5,
        currency: 'USD',
        appealDecision: 'reject',
      }).sort(),
    ).toEqual(['amountPaise', 'appealDecision', 'currency', 'status', 'type'].sort());
    expect(propertyErrors(RidePenaltyListQueryDto, { status: 'applied', type: 'no_show', page: 1, limit: 20 })).toEqual(
      [],
    );
    expect(propertyErrors(RidePenaltyListQueryDto, { status: 'bad', limit: 500 }).sort()).toEqual(
      ['limit', 'status'].sort(),
    );
    expect(propertyErrors(RidePenaltyAppealDto, { reason: 'Valid appeal reason text', evidenceRefs: ['a'] })).toEqual(
      [],
    );
    expect(propertyErrors(RidePenaltyAppealDto, { reason: 'short', evidenceRefs: 'a' }).sort()).toEqual(
      ['evidenceRefs', 'reason'].sort(),
    );
    expect(propertyErrors(RidePenaltyResolveDto, { decision: 'waive', note: 'Valid resolution note' })).toEqual([]);
    expect(propertyErrors(RidePenaltyResolveDto, { decision: 'reject', note: 'x' }).sort()).toEqual(
      ['decision', 'note'].sort(),
    );
  });

  it('validates waiting meter, pickup compensation and transparent fare line item DTOs (Phase 6.4)', () => {
    const meter = {
      status: 'running',
      running: true,
      arrivalVerified: true,
      arrivedAt: new Date().toISOString(),
      computedAt: new Date().toISOString(),
      graceEndsAt: new Date(Date.now() + 300_000).toISOString(),
      waitedSeconds: 420,
      waitedMinutes: 7,
      freeMinutes: 5,
      billableMinutes: 2,
      perMinutePaise: 150,
      billablePaise: 300,
      source: 'geofence_verified_arrival',
      evidence: { verified: true, distanceM: 24.5 },
    };
    expect(propertyErrors(RideWaitingMeterDto, meter)).toEqual([]);
    expect(
      propertyErrors(RideWaitingMeterDto, {
        ...meter,
        status: 'bogus',
        waitedSeconds: -1,
        billablePaise: 10.5,
        running: 'yes',
        evidence: 'raw',
      }).sort(),
    ).toEqual(['billablePaise', 'evidence', 'running', 'status', 'waitedSeconds'].sort());

    const pickup = {
      verified: true,
      capturedAt: new Date().toISOString(),
      pickupRoadKm: 4.5,
      freePickupKm: 2,
      chargeableKm: 2.5,
      perKmPaise: 300,
      compensationPaise: 750,
      currency: 'INR',
      source: 'provider-road',
      approximate: false,
      zoneFallbackAllowed: false,
      baseline: { lat: 17.45, lng: 78.45 },
      pickup: { lat: 17.44, lng: 78.44 },
    };
    expect(propertyErrors(RidePickupCompensationDto, pickup)).toEqual([]);
    expect(
      propertyErrors(RidePickupCompensationDto, {
        ...pickup,
        verified: 'true',
        compensationPaise: -1,
        currency: 'USD',
        baseline: 'raw',
      }).sort(),
    ).toEqual(['baseline', 'compensationPaise', 'currency', 'verified'].sort());

    const line = {
      code: 'waiting_charge',
      label: 'Waiting charge',
      kind: 'fare',
      amountPaise: 750,
      quantity: 5,
      unitPaise: 150,
      verified: true,
      basis: 'geofence_verified_arrival',
      note: 'Free grace 5 min',
    };
    expect(propertyErrors(RideFareLineItemDto, line)).toEqual([]);
    expect(
      propertyErrors(RideFareLineItemDto, {
        ...line,
        code: 'x'.repeat(65),
        kind: 'discount',
        amountPaise: 1.5,
        verified: 'yes',
      }).sort(),
    ).toEqual(['amountPaise', 'code', 'kind', 'verified'].sort());
    const doc = buildRidesOpenApiDocument();
    for (const schema of ['RideWaitingMeterDto', 'RidePickupCompensationDto', 'RideFareLineItemDto']) {
      expect(doc.components.schemas[schema]).toBeTruthy();
    }
    const lineItemsSchema = (doc.components.schemas.RideDto as any).properties.lineItems;
    expect(lineItemsSchema).toMatchObject({
      type: 'array',
      items: { $ref: '#/components/schemas/RideFareLineItemDto' },
    });
    expect((doc.components.schemas.RideDisputeDto as any).properties.evidenceSnapshot).toBeTruthy();
    expect((doc.components.schemas.RideDisputeDto as any).properties.evidenceSnapshotHash).toBeTruthy();
    expect((doc.components.schemas.RideDisputeDto as any).properties.resolutionSnapshot).toBeTruthy();
  });

  it('validates safety chat/call, SOS, preferences and smooth-signal DTOs (Phase 6.5)', () => {
    expect(
      propertyErrors(RideChatMessageRequestDto, { text: 'Hello', quickReply: 'At gate 2' }),
    ).toEqual([]);
    expect(
      propertyErrors(RideChatMessageRequestDto, { text: '', quickReply: 'q'.repeat(81), extra: 1 }).sort(),
    ).toEqual(['extra', 'quickReply', 'text'].sort());
    const message = {
      messageId: 'rmsg_0123456789abcdef01234567',
      rideId: 'rd_1',
      senderRole: 'rider',
      text: 'Arriving now',
      quickReply: 'On my way',
      createdAt: new Date().toISOString(),
    };
    expect(propertyErrors(RideChatMessageDto, message)).toEqual([]);
    expect(
      propertyErrors(RideChatMessageDto, { ...message, senderRole: 'admin', createdAt: 'nope' }).sort(),
    ).toEqual(['createdAt', 'senderRole'].sort());
    expect(propertyErrors(RideChatThreadDto, { messages: [message] })).toEqual([]);
    expect(propertyErrors(RideChatThreadDto, { messages: [{ ...message, senderRole: 'bad' }] })).toContain(
      'messages.0.senderRole',
    );

    expect(propertyErrors(RideCallSessionRequestDto, { purpose: 'drop' })).toEqual([]);
    expect(propertyErrors(RideCallSessionRequestDto, { purpose: 'other' })).toContain('purpose');
    const call = {
      callSessionId: 'rcall_0123456789abcdef01234567',
      rideId: 'rd_1',
      actorRole: 'customer',
      purpose: 'pickup',
      maskedNumber: '+910000000000',
      provider: 'stub-masked-call',
      devMode: true,
      live: false,
      disclosure: 'Dev masked-call stub.',
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
      createdAt: new Date().toISOString(),
    };
    expect(propertyErrors(RideCallSessionDto, call)).toEqual([]);
    expect(
      propertyErrors(RideCallSessionDto, { ...call, actorRole: 'ops', devMode: 'yes', live: 1 }).sort(),
    ).toEqual(['actorRole', 'devMode', 'live'].sort());

    expect(
      propertyErrors(RideSosRequestDto, {
        lat: 17.44,
        lng: 78.44,
        accuracyM: 12,
        capturedAt: new Date().toISOString(),
        note: 'Need help',
      }),
    ).toEqual([]);
    expect(propertyErrors(RideSosRequestDto, { lat: 91, lng: 78, accuracyM: 9999 }).sort()).toEqual(
      ['accuracyM', 'lat'].sort(),
    );
    const safetyEvent = {
      eventId: 'rsos_1',
      rideId: 'rd_1',
      type: 'sos',
      status: 'open',
      priority: 'critical',
      actorRole: 'customer',
      locationSnapshot: { available: true, source: 'reported', primary: { lat: 17.44, lng: 78.44 } },
      createdAt: new Date().toISOString(),
    };
    expect(propertyErrors(RideSafetyEventDto, safetyEvent)).toEqual([]);
    expect(
      propertyErrors(RideSafetyEventDto, { ...safetyEvent, status: 'closed', actorRole: 'admin' }).sort(),
    ).toEqual(['actorRole', 'status'].sort());
    expect(propertyErrors(RideSosQueueQueryDto, { status: 'open', rideId: 'rd_1', page: 1, limit: 20 })).toEqual(
      [],
    );
    expect(propertyErrors(RideSosQueueQueryDto, { status: 'bad', page: 0, limit: 500 }).sort()).toEqual(
      ['limit', 'page', 'status'].sort(),
    );
    expect(propertyErrors(RideSafetyEventUpdateDto, { status: 'acknowledged', note: 'Calling customer' })).toEqual(
      [],
    );
    expect(propertyErrors(RideSafetyEventUpdateDto, { status: 'open', note: 'x'.repeat(501) }).sort()).toEqual(
      ['note', 'status'].sort(),
    );

    const preferences = {
      quietRide: true,
      acPreferred: false,
      extraLuggage: true,
      tags: ['quiet', 'extra_luggage'],
      disclosure: 'Stored for later.',
      updatedAt: new Date().toISOString(),
    };
    expect(propertyErrors(RidePreferencesDto, preferences)).toEqual([]);
    expect(
      propertyErrors(RidePreferencesDto, { ...preferences, quietRide: 'yes', tags: ['smoking'] }).sort(),
    ).toEqual(['quietRide', 'tags'].sort());
    expect(propertyErrors(RidePreferencesUpdateDto, { tags: ['quiet', 'ac'] })).toEqual([]);
    expect(propertyErrors(RidePreferencesUpdateDto, { quietRide: 1, tags: ['ashtray'] }).sort()).toEqual(
      ['quietRide', 'tags'].sort(),
    );

    const signal = {
      type: 'harsh_brake',
      occurredAt: new Date().toISOString(),
      speedKmh: 45,
      magnitude: 72,
    };
    expect(propertyErrors(RideSmoothDriverSignalItemDto, signal)).toEqual([]);
    expect(
      propertyErrors(RideSmoothDriverSignalItemDto, { ...signal, type: 'bogus', speedKmh: 500, magnitude: -1 }).sort(),
    ).toEqual(['magnitude', 'speedKmh', 'type'].sort());
    expect(propertyErrors(RideSmoothDriverSignalRequestDto, { signals: [signal] })).toEqual([]);
    expect(propertyErrors(RideSmoothDriverSignalRequestDto, { signals: [] })).toContain('signals');
    expect(
      propertyErrors(RideSmoothDriverSignalRequestDto, { signals: Array(51).fill(signal) }),
    ).toContain('signals');
    const signalAck = {
      ok: true,
      rideId: 'rd_1',
      acceptedCount: 1,
      receivedCount: 1,
      duplicateCount: 0,
      storedCount: 1,
      enforcement: 'none',
      disclosure: 'Stored for future analysis only.',
    };
    expect(propertyErrors(RideSmoothDriverSignalAckDto, signalAck)).toEqual([]);
    expect(
      propertyErrors(RideSmoothDriverSignalAckDto, { ...signalAck, ok: 'yes', enforcement: 'penalty' }).sort(),
    ).toEqual(['enforcement', 'ok'].sort());

    const doc = buildRidesOpenApiDocument();
    for (const schema of [
      'RideChatThreadDto',
      'RideChatMessageDto',
      'RideCallSessionDto',
      'RideSafetyEventDto',
      'RidePreferencesDto',
      'RideSmoothDriverSignalRequestDto',
      'RideSmoothDriverSignalAckDto',
    ]) {
      expect(doc.components.schemas[schema]).toBeTruthy();
    }
    expect((doc.components.schemas.RideDto as any).properties.rating).toBeTruthy();
  });

  it('validates zone capability config, pagination and error envelope codes', () => {
    expect(
      propertyErrors(RideZoneDto, {
        zoneId: 'zone_1',
        name: 'Hyderabad Central',
        city: 'Hyderabad',
        tier: 'tier_1',
        pincodes: ['500081'],
        enabledVehicleClasses: ['BIKE', 'AUTO'],
        paymentMethods: ['online'],
        active: true,
      }),
    ).toEqual([]);
    expect(
      propertyErrors(RideZoneDto, {
        zoneId: 'zone_1',
        name: 'X',
        city: 'Y',
        tier: 'tier_9',
        pincodes: ['012345'],
        enabledVehicleClasses: ['TRUCK'],
        paymentMethods: ['card'],
        active: true,
      }).sort(),
    ).toEqual(['enabledVehicleClasses', 'paymentMethods', 'pincodes', 'tier'].sort());

    expect(propertyErrors(PageQueryDto, { page: 1, limit: 200 })).toEqual([]);
    expect(propertyErrors(PageQueryDto, { page: 0 })).toContain('page');
    expect(propertyErrors(PageQueryDto, { limit: 201 })).toContain('limit');

    expect(
      propertyErrors(RideApiError, { statusCode: 409, code: 'RIDE_OFFER_ALREADY_TAKEN', message: 'taken' }),
    ).toEqual([]);
    expect(propertyErrors(RideApiError, { statusCode: 409, code: 'NOT_A_RIDE_CODE', message: 'x' })).toContain('code');

    const catalogue = fs.readFileSync(path.resolve(process.cwd(), '..', 'docs', 'rides', 'ERROR-CATALOGUE.md'), 'utf8');
    for (const [code, entry] of Object.entries(RIDE_ERROR_CODES)) {
      expect({ code, present: catalogue.includes(`\`${code}\``) }).toEqual({ code, present: true });
      expect({ code, status: catalogue.includes(`| \`${code}\` | ${entry.status} |`) }).toEqual({
        code,
        status: true,
      });
    }
  });

  it('validates rider linked-account onboarding inputs (Phase 5.1)', () => {
    expect(
      propertyErrors(RiderLinkedAccountOnboardDto, {
        method: 'bank',
        accountHolderName: 'Ravi Kumar',
        accountNumber: '123456789012',
        ifscCode: 'HDFC0001234',
      }),
    ).toEqual([]);
    expect(
      propertyErrors(RiderLinkedAccountOnboardDto, {
        method: 'upi',
        accountHolderName: 'Ravi Kumar',
        upiId: 'ravi.kumar@okaxis',
      }),
    ).toEqual([]);
    expect(
      propertyErrors(RiderLinkedAccountOnboardDto, {
        method: 'wallet',
        accountHolderName: 'Ravi Kumar',
        upiId: 'ravi@okaxis',
      }),
    ).toContain('method');
    expect(
      propertyErrors(RiderLinkedAccountOnboardDto, {
        method: 'bank',
        accountHolderName: 'R',
        accountNumber: '123',
        ifscCode: 'HDFC123',
      }).sort(),
    ).toEqual(['accountHolderName', 'accountNumber', 'ifscCode'].sort());
    expect(
      propertyErrors(RiderLinkedAccountOnboardDto, {
        method: 'upi',
        accountHolderName: 'Ravi Kumar',
        upiId: 'not-upi',
        unknown: true,
      }).sort(),
    ).toEqual(['unknown', 'upiId'].sort());
  });

  it('validates captain advance inputs and exposes advance OpenAPI schemas (P2.3)', () => {
    expect(propertyErrors(RideAdvanceCreateOfferRequestDto, {})).toEqual([]);
    expect(propertyErrors(RideAdvanceCreateOfferRequestDto, { amountPaise: 50_000 })).toEqual([]);
    expect(propertyErrors(RideAdvanceCreateOfferRequestDto, { amountPaise: 0 })).toContain('amountPaise');
    expect(propertyErrors(RideAdvanceCreateOfferRequestDto, { amountPaise: 1.5 })).toContain('amountPaise');
    expect(propertyErrors(RideAdvanceCreateOfferRequestDto, { unknown: 1 })).toContain('unknown');

    expect(propertyErrors(RideAdvanceAcceptRequestDto, {})).toEqual([]);
    expect(
      propertyErrors(RideAdvanceAcceptRequestDto, {
        consentGranted: true,
        disclosureVersion: '2026-12-v1',
        repaymentMethod: 'upi_mandate',
      }),
    ).toEqual([]);
    expect(
      propertyErrors(RideAdvanceAcceptRequestDto, {
        consentGranted: 'yes',
        repaymentMethod: 'cash',
      }).sort(),
    ).toEqual(['consentGranted', 'repaymentMethod'].sort());

    expect(propertyErrors(RideAdvanceRepayRequestDto, {})).toEqual([]);
    expect(
      propertyErrors(RideAdvanceRepayRequestDto, {
        installmentId: 'adv_1:i1',
        rail: 'payout_deduction',
      }),
    ).toEqual([]);
    expect(propertyErrors(RideAdvanceRepayRequestDto, { rail: 'manual' })).toContain('rail');

    const doc = buildRidesOpenApiDocument();
    for (const schema of [
      'RideAdvanceCreateOfferRequestDto',
      'RideAdvanceAcceptRequestDto',
      'RideAdvanceRepayRequestDto',
      'RideAdvanceDisclosureDto',
      'RideAdvanceInstallmentDto',
      'RideAdvanceRepaymentDto',
      'RideAdvanceQuoteDto',
      'RideAdvanceProviderInfoDto',
      'RideAdvanceDto',
      'RideAdvanceOverviewDto',
    ]) {
      expect(doc.components.schemas[schema]).toBeTruthy();
    }
    const overview = doc.components.schemas.RideAdvanceOverviewDto as any;
    expect((doc.components.schemas.RideAdvanceDto as any).properties.quote).toBeTruthy();
    expect(overview.properties.previewQuote).toBeTruthy();
    expect(overview.properties.advances.type).toBe('array');
  });

  it('validates support ticket inputs and exposes support OpenAPI schemas (P2.4)', () => {
    const validTicket = {
      subject: 'Ride delay',
      description: 'Captain arrived late',
      category: 'ride',
      priority: 'high',
      rideId: 'rd_1',
      attachments: [{ fileName: 'proof.png', mimeType: 'image/png', dataBase64: 'aGVsbG8=' }],
    };
    expect(propertyErrors(RideSupportCreateTicketRequestDto, validTicket)).toEqual([]);
    expect(propertyErrors(RideSupportCreateTicketRequestDto, { ...validTicket, subject: 'no' })).toContain('subject');
    expect(propertyErrors(RideSupportCreateTicketRequestDto, { ...validTicket, category: 'nope' })).toContain('category');
    expect(propertyErrors(RideSupportCreateTicketRequestDto, { ...validTicket, priority: 'critical' })).toContain('priority');
    expect(propertyErrors(RideSupportCreateTicketRequestDto, { ...validTicket, unknown: 1 })).toContain('unknown');
    expect(
      propertyErrors(RideSupportCreateTicketRequestDto, {
        ...validTicket,
        attachments: [{ fileName: 'proof.png', mimeType: 'image/gif', dataBase64: '' }],
      }).sort(),
    ).toEqual(
      expect.arrayContaining(['attachments.0.dataBase64', 'attachments.0.mimeType']),
    );

    expect(propertyErrors(RideSupportMessageRequestDto, { text: 'hello' })).toEqual([]);
    expect(propertyErrors(RideSupportMessageRequestDto, { text: 'hello', requestCustomerInfo: true })).toEqual([]);
    expect(propertyErrors(RideSupportMessageRequestDto, { requestCustomerInfo: 'yes' })).toContain('requestCustomerInfo');
    expect(propertyErrors(RideSupportUpdateTicketRequestDto, { status: 'in_progress', priority: 'urgent', assignee: null })).toEqual([]);
    expect(propertyErrors(RideSupportUpdateTicketRequestDto, { status: 'bogus' })).toContain('status');
    expect(propertyErrors(RideSupportEscalateRequestDto, { reason: 'no' })).toContain('reason');
    expect(propertyErrors(RideSupportEscalateRequestDto, { reason: 'Customer impact' })).toEqual([]);
    expect(propertyErrors(RideSupportAdminQueueQueryDto, { status: 'open', assignee: 'unassigned', breached: 'true', page: 1, limit: 50 })).toEqual([]);
    expect(propertyErrors(RideSupportAdminQueueQueryDto, { breached: 'maybe' })).toContain('breached');

    const doc = buildRidesOpenApiDocument();
    for (const schema of [
      'RideSupportAttachmentUploadDto',
      'RideSupportCreateTicketRequestDto',
      'RideSupportMessageRequestDto',
      'RideSupportUpdateTicketRequestDto',
      'RideSupportEscalateRequestDto',
      'RideSupportListQueryDto',
      'RideSupportAdminQueueQueryDto',
      'RideSupportAttachmentDto',
      'RideSupportMessageDto',
      'RideSupportEventDto',
      'RideSupportSlaDto',
      'RideSupportTicketSummaryDto',
      'RideSupportTicketDto',
      'RideSupportMetricsTotalsDto',
      'RideSupportCategoryMetricDto',
      'RideSupportTenantMetricDto',
      'RideSupportMetricsDto',
    ]) {
      expect(doc.components.schemas[schema]).toBeTruthy();
    }
    const ticket = doc.components.schemas.RideSupportTicketDto as any;
    expect(ticket.properties.messages.type).toBe('array');
    expect(ticket.properties.events.type).toBe('array');
    expect(ticket.properties.ticketId).toBeTruthy();
    expect((doc.components.schemas.RideSupportMetricsDto as any).properties.byCategory.type).toBe('array');
  });

  it('exposes loyalty streak/tier/perks OpenAPI schemas (P2.5)', () => {
    const doc = buildRidesOpenApiDocument();
    for (const schema of [
      'RideLoyaltyPerkDto',
      'RideLoyaltyTierDto',
      'RideLoyaltyTierProgressDto',
      'RideLoyaltyWeeklyStreakDto',
      'RideLoyaltyMonthlyStreakDto',
      'RideLoyaltyDailyStreakDto',
      'RideLoyaltyStreaksDto',
      'RideLoyaltyBadgeDto',
      'RideLoyaltyGrantDto',
      'RideLoyaltySnapshotDto',
    ]) {
      expect(doc.components.schemas[schema]).toBeTruthy();
    }
    const snapshot = doc.components.schemas.RideLoyaltySnapshotDto as any;
    expect(snapshot.properties.tier).toBeTruthy();
    expect(snapshot.properties.tierProgress).toBeTruthy();
    expect(snapshot.properties.perks.type).toBe('array');
    expect(snapshot.properties.badges.type).toBe('array');
    expect(snapshot.properties.streaks).toBeTruthy();
  });
});
