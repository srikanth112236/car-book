import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  RIDE_DEV_GATEWAY_DISCLOSURE,
  RIDE_DEV_UPI_QR_DISCLOSURE,
  RIDE_PAYMENT_QR_DEFAULT_TTL_SECONDS,
  RIDE_PERSONAL_QR_WARNING,
  assertOnlineRidePaymentMode,
  assertRideCashModeEnabled,
  assertRideDropOtpVerified,
  assertRidePaymentModeAllowed,
  assertRidePaymentSettlementGate,
  assertUpiQrProviderAvailable,
  assertOnlinePaymentProviderAvailable,
  buildDevRidePaymentOrder,
  buildDevRideUpiQr,
  evaluateRideCashPaymentEligibility,
  normalizeRidePaymentMode,
  resolveAllowedRidePaymentModes,
  resolveRideDropOtpVerifiedAt,
  resolveRideLockedFareDisplayPaise,
  resolveRidePaymentQrTtlSeconds,
  resolveRideSettlementMode,
} from './ride-payment.rules';

const NOW = new Date('2026-12-20T07:00:00.000Z');

function errorResponse(error: any): any {
  return error?.getResponse?.() ?? {};
}

function ride(overrides: Record<string, any> = {}) {
  return {
    paymentMethods: ['online', 'company_qr', 'cash'],
    allowedPaymentModes: ['online'],
    dispatch: { zoneSnapshot: { paymentMethods: ['online', 'company_qr', 'cash'] } },
    paymentMode: 'online',
    ...overrides,
  };
}

describe('ride payment rules (Phase 3.3)', () => {
  it('normalizes payment modes and enforces online-only order modes', () => {
    expect(normalizeRidePaymentMode(' ONLINE ')).toBe('online');
    expect(normalizeRidePaymentMode('company_qr')).toBe('company_qr');
    expect(normalizeRidePaymentMode('cash')).toBe('cash');
    expect(() => normalizeRidePaymentMode('upi')).toThrow(BadRequestException);
    expect(assertOnlineRidePaymentMode('online')).toBe('online');
    expect(assertOnlineRidePaymentMode('company_qr')).toBe('company_qr');
    const err = (() => {
      try {
        assertOnlineRidePaymentMode('cash');
      } catch (error) {
        return error;
      }
    })();
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(err)).toMatchObject({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: 'ONLINE_MODE_REQUIRED',
      mode: 'cash',
    });
  });

  it('resolves allowed modes from zone snapshot > ride allow-list > current mode and rejects disallowed modes', () => {
    expect(resolveAllowedRidePaymentModes(ride())).toEqual(['online', 'company_qr', 'cash']);
    expect(
      resolveAllowedRidePaymentModes(
        ride({ dispatch: { zoneSnapshot: { paymentMethods: ['ONLINE', 'bad', 'online'] } } }),
      ),
    ).toEqual(['online']);
    expect(
      resolveAllowedRidePaymentModes(ride({ dispatch: {}, allowedPaymentModes: ['company_qr', 'cash'] })),
    ).toEqual(['company_qr', 'cash']);
    expect(resolveAllowedRidePaymentModes(ride({ dispatch: {}, allowedPaymentModes: [] }))).toEqual(['online']);
    expect(resolveAllowedRidePaymentModes(null)).toEqual([]);
    expect(() => assertRidePaymentModeAllowed(ride(), 'cash')).not.toThrow();
    const err = (() => {
      try {
        assertRidePaymentModeAllowed(ride({ dispatch: { zoneSnapshot: { paymentMethods: ['online'] } } }), 'cash');
      } catch (error) {
        return error;
      }
    })();
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(err)).toMatchObject({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      mode: 'cash',
      allowedPaymentModes: ['online'],
    });
  });

  it('clamps QR TTL and builds deterministic dev payment orders / UPI QR with prod fail-closed guards', () => {
    expect(resolveRidePaymentQrTtlSeconds({})).toBe(RIDE_PAYMENT_QR_DEFAULT_TTL_SECONDS);
    expect(resolveRidePaymentQrTtlSeconds({ RIDE_PAYMENT_QR_TTL_SECONDS: '120' })).toBe(120);
    expect(resolveRidePaymentQrTtlSeconds({ RIDE_PAYMENT_QR_TTL_SECONDS: '5' })).toBe(60);
    expect(resolveRidePaymentQrTtlSeconds({ RIDE_PAYMENT_QR_TTL_SECONDS: '99999' })).toBe(3600);
    expect(resolveRidePaymentQrTtlSeconds({ RIDE_PAYMENT_QR_TTL_SECONDS: 'bad' })).toBe(900);
    expect(resolveRidePaymentQrTtlSeconds({}, 300)).toBe(300);
    expect(resolveRidePaymentQrTtlSeconds({ RIDE_PAYMENT_QR_TTL_SECONDS: '120' }, 600)).toBe(600);

    const order = buildDevRidePaymentOrder({
      companyId: 'comp_a',
      rideId: 'rd_1',
      mode: 'online',
      amountPaise: 7400,
      now: NOW,
      env: {},
    });
    expect(order).toMatchObject({
      provider: 'rides-dev-gateway',
      amountPaise: 7400,
      currency: 'INR',
      status: 'pending',
      devMode: true,
      live: false,
      disclosure: RIDE_DEV_GATEWAY_DISCLOSURE,
      createdAt: NOW.toISOString(),
    });
    expect(order.paymentId).toMatch(/^rpay_[a-f0-9]{16}$/);
    expect(order.providerOrderId).toMatch(/^dev_order_[a-f0-9]{20}$/);
    const orderAgain = buildDevRidePaymentOrder({
      companyId: 'comp_a',
      rideId: 'rd_1',
      mode: 'online',
      amountPaise: 7400,
      now: new Date(NOW.getTime() + 10_000),
      env: {},
    });
    expect(orderAgain.paymentId).toBe(order.paymentId);
    expect(orderAgain.providerOrderId).toBe(order.providerOrderId);
    expect(() =>
      buildDevRidePaymentOrder({
        companyId: 'comp_a',
        rideId: 'rd_1',
        mode: 'online',
        amountPaise: 0,
        env: {},
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      buildDevRidePaymentOrder({
        companyId: '',
        rideId: 'rd_1',
        mode: 'online',
        amountPaise: 100,
        env: {},
      }),
    ).toThrow(BadRequestException);

    const qr = buildDevRideUpiQr({
      companyId: 'comp_a',
      rideId: 'rd_1',
      amountPaise: 7400,
      ttlSeconds: 120,
      now: NOW,
      env: {},
    });
    expect(qr).toMatchObject({
      rideId: 'rd_1',
      provider: 'dev-upi-qr',
      amountPaise: 7400,
      currency: 'INR',
      expiresAt: new Date(NOW.getTime() + 120_000).toISOString(),
      devMode: true,
      live: false,
      disclosure: RIDE_DEV_UPI_QR_DISCLOSURE,
    });
    expect(qr.qrId).toMatch(/^rqr_[a-f0-9]{16}$/);
    expect(qr.upiUri).toBe(qr.qrPayload);
    expect(qr.upiUri).toContain('am=74.00');
    expect(qr.upiUri).toContain('tr=rd_1');

    const prod = { NODE_ENV: 'production' };
    expect(() => assertOnlinePaymentProviderAvailable(prod)).toThrow(ServiceUnavailableException);
    expect(() => assertUpiQrProviderAvailable(prod)).toThrow(ServiceUnavailableException);
    const prodErr = (() => {
      try {
        buildDevRidePaymentOrder({
          companyId: 'comp_a',
          rideId: 'rd_1',
          mode: 'online',
          amountPaise: 7400,
          now: NOW,
          env: prod,
        });
      } catch (error) {
        return error;
      }
    })();
    expect(prodErr).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(prodErr)).toMatchObject({ code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE' });
  });

  it('enforces cash feature flag, ONLINE_ONLY policy and vehicle-class dues caps', () => {
    const input = {
      vehicleClass: 'CAB_MINI',
      commissionPaise: 1065,
      platformFeeChargePaise: 300,
      currentDuesPaise: 0,
    };
    const allowed = evaluateRideCashPaymentEligibility(input);
    expect(allowed).toMatchObject({
      allowed: true,
      projectedDuesPaise: 1365,
      softWarning: false,
      caps: { softPaise: 25000, hardPaise: 35000 },
    });
    expect(evaluateRideCashPaymentEligibility({ ...input, taxPaise: 50, passThroughPaise: 100 })).toMatchObject({
      allowed: true,
      projectedDuesPaise: 1515,
    });
    expect(
      evaluateRideCashPaymentEligibility({
        vehicleClass: 'BIKE',
        commissionPaise: 1065,
        platformFeeChargePaise: 300,
        currentDuesPaise: 8700,
      }),
    ).toMatchObject({ allowed: true, softWarning: true, projectedDuesPaise: 10065 });
    expect(
      evaluateRideCashPaymentEligibility({
        vehicleClass: 'BIKE',
        commissionPaise: 1065,
        platformFeeChargePaise: 300,
        currentDuesPaise: 14000,
      }),
    ).toMatchObject({ allowed: false, reasonCode: 'RIDE_CASH_DUES_CAP_EXCEEDED' });
    expect(
      evaluateRideCashPaymentEligibility({
        ...input,
        paymentPolicy: 'online_only',
      }),
    ).toMatchObject({ allowed: false, reasonCode: 'RIDE_ONLINE_ONLY_POLICY' });
    expect(
      evaluateRideCashPaymentEligibility({
        ...input,
        onlineOnlyOverride: true,
      }),
    ).toMatchObject({ allowed: false, reasonCode: 'RIDE_ONLINE_ONLY_POLICY' });
    expect(() => evaluateRideCashPaymentEligibility({ ...input, vehicleClass: 'TRUCK' })).toThrow(
      BadRequestException,
    );
    expect(() => evaluateRideCashPaymentEligibility({ ...input, commissionPaise: 1.5 })).toThrow(
      BadRequestException,
    );

    expect(assertRideCashModeEnabled({ RIDES_CASH_MODE_ENABLED: 'true' })).toBeUndefined();
    const cashErr = (() => {
      try {
        assertRideCashModeEnabled({});
      } catch (error) {
        return error;
      }
    })();
    expect(cashErr).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(cashErr)).toMatchObject({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: 'CASH_MODE_DISABLED',
    });
  });

  it('enforces production settlement gate rules (disabled/refs fail closed, non-prod dev bypass)', () => {
    expect(resolveRideSettlementMode({})).toBe('disabled');
    expect(resolveRideSettlementMode({ RIDES_SETTLEMENT_MODE: ' BOGUS ' })).toBe('disabled');
    expect(resolveRideSettlementMode({ RIDES_SETTLEMENT_MODE: 'route_split' })).toBe('route_split');

    expect(assertRidePaymentSettlementGate('online', {})).toBeUndefined();
    const disabledErr = (() => {
      try {
        assertRidePaymentSettlementGate('online', { NODE_ENV: 'production' });
      } catch (error) {
        return error;
      }
    })();
    expect(disabledErr).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(disabledErr)).toMatchObject({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: 'SETTLEMENT_MODE_DISABLED',
    });

    const prodRoute = {
      NODE_ENV: 'production',
      RIDES_SETTLEMENT_MODE: 'route_split',
      RIDES_CASH_MODE_ENABLED: 'true',
      RIDES_SPLIT_SETTLEMENT_ENABLED: 'true',
      RIDES_ROUTE_ELIGIBILITY_REF: 'route-ref-1',
    };
    expect(assertRidePaymentSettlementGate('online', prodRoute)).toBeUndefined();
    expect(assertRidePaymentSettlementGate('cash', prodRoute)).toBeUndefined();
    const cashGateErr = (() => {
      try {
        assertRidePaymentSettlementGate('cash', {
          ...prodRoute,
          RIDES_ROUTE_ELIGIBILITY_REF: '',
          RIDES_CASH_PILOT_APPROVAL_REF: '',
        });
      } catch (error) {
        return error;
      }
    })();
    expect(cashGateErr).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(cashGateErr)).toMatchObject({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: 'CASH_MODE_GATE_BLOCKED',
    });
    // Explicit signed cash pilot ref allows cash even in prepaid_direct mode.
    expect(
      assertRidePaymentSettlementGate('cash', {
        NODE_ENV: 'production',
        RIDES_SETTLEMENT_MODE: 'prepaid_direct',
        RIDES_CASH_PILOT_APPROVAL_REF: 'pilot-ref-1',
      }),
    ).toBeUndefined();
  });

  it('requires verified drop OTP evidence for cash collection and resolves locked fare display + personal QR warning (Phase 4.4)', () => {
    // Direct field or arrival.drop.otpVerifiedAt evidence is accepted.
    expect(resolveRideDropOtpVerifiedAt({ dropOtpVerifiedAt: NOW })).toEqual(NOW);
    expect(resolveRideDropOtpVerifiedAt({ arrival: { drop: { otpVerifiedAt: NOW.toISOString() } } })).toEqual(
      NOW,
    );
    expect(resolveRideDropOtpVerifiedAt({ dropOtpVerifiedAt: 'not-a-date' })).toBeUndefined();
    expect(resolveRideDropOtpVerifiedAt({})).toBeUndefined();
    expect(assertRideDropOtpVerified({ dropOtpVerifiedAt: NOW })).toEqual(NOW);

    const dropOtpErr = (() => {
      try {
        assertRideDropOtpVerified({ arrival: {} }, { rideId: 'ride_1' });
      } catch (error) {
        return error;
      }
    })();
    expect(dropOtpErr).toBeInstanceOf(ConflictException);
    expect(errorResponse(dropOtpErr)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'DROP_OTP_NOT_VERIFIED',
      rideId: 'ride_1',
    });

    // Locked fare prefers the immutable snapshot/financial total over mutable fields.
    expect(
      resolveRideLockedFareDisplayPaise(
        { fareSnapshot: { totalChargePaise: 7400 }, amountDuePaise: 9999, payment: { amountDuePaise: 9999 } },
        { totalChargePaise: 7400 },
      ),
    ).toBe(7400);
    expect(resolveRideLockedFareDisplayPaise({ fareSnapshot: { totalChargePaise: 7550 }, amountDuePaise: 7400 })).toBe(
      7550,
    );
    expect(resolveRideLockedFareDisplayPaise({ amountDuePaise: 7400 })).toBe(7400);
    expect(resolveRideLockedFareDisplayPaise({ amountDuePaise: -5 })).toBeUndefined();
    expect(resolveRideLockedFareDisplayPaise(null)).toBeUndefined();

    expect(RIDE_PERSONAL_QR_WARNING).toContain('personal QR');
    expect(RIDE_PERSONAL_QR_WARNING).toContain('exact locked fare');
  });
});
