import { BadRequestException } from '@nestjs/common';
import {
  RIDE_CLIENT_TIP_OR_FEE_FIELDS,
  RIDE_PASS_RECEIPT_DISCLOSURE,
  RIDE_PAYMENT_FAILURE_GUIDANCE_COPY,
  RIDE_PAYMENT_GUARDRAILS_COPY,
  RIDE_PAYMENT_TIP_POLICY,
  buildRidePassReceipt,
  buildRidePaymentFailureGuidance,
  buildRidePaymentGuardrails,
  buildRideReceipt,
  deterministicRideReceiptId,
  evaluateRidePaymentModeAvailability,
  findClientTipOrFeeField,
  resolveRidePaymentModeAvailability,
  resolveZoneConfiguredPaymentModes,
} from './ride-payment-ux.rules';

const NOW = new Date('2026-12-20T07:00:00.000Z');

const ZONE_RIDE = {
  rideId: 'rd_ux',
  companyId: 'comp_a',
  customerId: 'cust_1',
  status: 'payment_pending',
  paymentStatus: 'pending',
  paymentMode: 'online',
  amountDuePaise: 7400,
  amountPaidPaise: 0,
  payment: {},
  allowedPaymentModes: ['online', 'company_qr', 'cash'],
  dispatch: {
    zoneSnapshot: {
      paymentMethods: ['online', 'company_qr', 'cash'],
      launchConfig: {
        launchMode: 'route_split_instant',
        cashAndPersonalQrEnabled: true,
        settlementFeatures: { splitSettlement: true, instantPayout: true, manualBatchPayout: false },
        approvals: { routePaApprovalRef: 'route-pa-ref-1', financeSignoffRef: 'finance-ref-1' },
      },
    },
  },
  fareSnapshot: {
    baseFarePaise: 2000,
    distanceFarePaise: 3600,
    timeFarePaise: 1000,
    waitingFarePaise: 200,
    pickupCompensationPaise: 300,
    fareSubtotalPaise: 7100,
    platformFeePaise: 300,
    platformFeeChargePaise: 300,
    totalChargePaise: 7400,
    currency: 'INR',
  },
};

describe('ride payment UX guardrails (Phase 4.5)', () => {
  it('reports no-tip/no-hidden-fee/no-mid-checkout-change policy and locked fare at start/end', () => {
    const guardrails = buildRidePaymentGuardrails({ ride: ZONE_RIDE });
    expect(guardrails).toEqual({
      tipPromptPolicy: RIDE_PAYMENT_TIP_POLICY,
      advanceTipPrompts: false,
      postBookingFeePrompts: false,
      midCheckoutPriceChanges: false,
      fareLockedAtStart: true,
      fareLockedAtEnd: true,
      showExactLockedFare: true,
      personalQrWarning: expect.stringContaining('personal QR'),
      policyCopy: RIDE_PAYMENT_GUARDRAILS_COPY,
    });
    expect(buildRidePaymentGuardrails({ ride: { rideId: 'rd_no_fare' } })).toMatchObject({
      fareLockedAtStart: false,
      fareLockedAtEnd: false,
      showExactLockedFare: true,
    });
    expect(findClientTipOrFeeField({ mode: 'online' })).toBeUndefined();
    for (const field of RIDE_CLIENT_TIP_OR_FEE_FIELDS) {
      expect(findClientTipOrFeeField({ [field]: 100 })).toBe(field);
    }
  });

  it('derives payment mode availability strictly from zone snapshot + real provider/flags', () => {
    expect(resolveZoneConfiguredPaymentModes({})).toEqual([]);
    expect(resolveZoneConfiguredPaymentModes(ZONE_RIDE)).toEqual(['online', 'company_qr', 'cash']);
    expect(resolveZoneConfiguredPaymentModes({ allowedPaymentModes: ['online'] })).toEqual(['online']);
    expect(
      resolveZoneConfiguredPaymentModes({
        dispatch: { zoneSnapshot: { paymentMethods: ['online'] } },
        allowedPaymentModes: ['cash', 'company_qr'],
      }),
    ).toEqual(['online']);
    expect(resolveZoneConfiguredPaymentModes({ dispatch: { zoneSnapshot: { paymentMethods: ['card', 'online'] } } })).toEqual([
      'online',
    ]);

    const devModes = resolveRidePaymentModeAvailability({ ride: ZONE_RIDE, env: {} });
    expect(devModes).toEqual([
      { mode: 'online', available: true, label: 'Pay online in app' },
      { mode: 'company_qr', available: true, label: 'Scan company UPI QR' },
      {
        mode: 'cash',
        available: false,
        reasonCode: 'CASH_MODE_DISABLED',
        label: 'Pay cash to driver',
      },
    ]);
    expect(
      evaluateRidePaymentModeAvailability('cash', {
        ride: ZONE_RIDE,
        env: { RIDES_CASH_MODE_ENABLED: 'true' },
      }),
    ).toMatchObject({ available: true });
    expect(
      evaluateRidePaymentModeAvailability('cash', {
        ride: { allowedPaymentModes: ['online'] },
        env: { RIDES_CASH_MODE_ENABLED: 'true' },
      }),
    ).toMatchObject({ available: false, reasonCode: 'NOT_CONFIGURED_IN_ZONE' });
    expect(
      evaluateRidePaymentModeAvailability('online', { ride: { allowedPaymentModes: [] }, env: {} }),
    ).toMatchObject({ available: false, reasonCode: 'NOT_CONFIGURED_IN_ZONE' });

    const prodBlocked = resolveRidePaymentModeAvailability({
      ride: ZONE_RIDE,
      env: { NODE_ENV: 'production' },
    });
    expect(prodBlocked).toEqual([
      {
        mode: 'online',
        available: false,
        reasonCode: 'SETTLEMENT_MODE_DISABLED',
        label: 'Pay online in app',
      },
      {
        mode: 'company_qr',
        available: false,
        reasonCode: 'SETTLEMENT_MODE_DISABLED',
        label: 'Scan company UPI QR',
      },
      {
        mode: 'cash',
        available: false,
        reasonCode: 'CASH_MODE_DISABLED',
        label: 'Pay cash to driver',
      },
    ]);

    // Production settlement gate enabled but no gateway/route ref -> online provider fail-closed.
    const prodNoGateway = resolveRidePaymentModeAvailability({
      ride: ZONE_RIDE,
      env: { NODE_ENV: 'production', RIDES_SETTLEMENT_MODE: 'prepaid_direct' },
    });
    expect(prodNoGateway.find((m) => m.mode === 'online')).toMatchObject({
      available: false,
      reasonCode: 'PROVIDER_NOT_CONFIGURED',
    });
    expect(prodNoGateway.find((m) => m.mode === 'company_qr')).toMatchObject({
      available: false,
      reasonCode: 'UPI_QR_PROVIDER_NOT_CONFIGURED',
    });

    const prodCashGateBlocked = evaluateRidePaymentModeAvailability('cash', {
      ride: ZONE_RIDE,
      env: {
        NODE_ENV: 'production',
        RIDES_SETTLEMENT_MODE: 'prepaid_direct',
        RIDES_CASH_MODE_ENABLED: 'true',
      },
    });
    expect(prodCashGateBlocked).toMatchObject({ available: false, reasonCode: 'CASH_MODE_GATE_BLOCKED' });
    const prodCashPilot = evaluateRidePaymentModeAvailability('cash', {
      ride: ZONE_RIDE,
      env: {
        NODE_ENV: 'production',
        RIDES_SETTLEMENT_MODE: 'prepaid_direct',
        RIDES_CASH_MODE_ENABLED: 'true',
        RIDES_CASH_PILOT_APPROVAL_REF: 'pilot-approval-1',
      },
    });
    expect(prodCashPilot).toMatchObject({ available: true });
  });

  it('builds retry/change-mode guidance only from persisted verified-webhook failure snapshots', () => {
    expect(buildRidePaymentFailureGuidance({ ride: ZONE_RIDE, env: {} })).toBeUndefined();
    const failed = {
      ...ZONE_RIDE,
      payment: {
        lastFailure: {
          paymentId: 'rp_1',
          reason: 'payment_failed',
          failedAt: NOW.toISOString(),
        },
        failedAttempts: 2,
      },
    };
    const guidance = buildRidePaymentFailureGuidance({ ride: failed, env: {} });
    expect(guidance).toEqual({
      failed: true,
      failedAttempts: 2,
      retryAllowed: true,
      changeModeAllowed: true,
      recommendedActions: ['retry', 'change_mode'],
      lastFailureReason: 'payment_failed',
      lastFailedAt: NOW.toISOString(),
      message: RIDE_PAYMENT_FAILURE_GUIDANCE_COPY,
    });
    // Once paid, stale failure history never prompts again.
    expect(
      buildRidePaymentFailureGuidance({
        ride: { ...failed, paymentStatus: 'paid' },
        env: {},
      }),
    ).toBeUndefined();
    // Earlier in the ride there is no retry option; change mode only if another mode is available.
    const inProgress = buildRidePaymentFailureGuidance({
      ride: { ...failed, status: 'in_progress' },
      env: {},
    });
    expect(inProgress).toMatchObject({
      retryAllowed: false,
      changeModeAllowed: true,
      recommendedActions: ['change_mode'],
    });
    const noAlternative = buildRidePaymentFailureGuidance({
      ride: {
        ...failed,
        status: 'payment_pending',
        allowedPaymentModes: ['online'],
        dispatch: { zoneSnapshot: { paymentMethods: ['online'] } },
      },
      env: {},
    });
    expect(noAlternative).toMatchObject({
      retryAllowed: true,
      changeModeAllowed: false,
      recommendedActions: ['retry'],
    });
  });

  it('builds deterministic customer ride receipts with no tips and preserved provider disclosure/refund', () => {
    const paidRide = {
      ...ZONE_RIDE,
      status: 'completed',
      paymentStatus: 'paid',
      amountDuePaise: 0,
      amountPaidPaise: 7400,
      payment: {
        mode: 'online',
        status: 'paid',
        paidAt: NOW.toISOString(),
        paymentReference: 'pay_ref_1',
        paymentId: 'rp_1',
        provider: 'rides-dev-gateway',
        live: false,
        devMode: true,
        disclosure: 'Dev payment disclosure',
      },
      refund: {
        refundId: 'rfd_1',
        amountPaise: 2400,
        status: 'provider_refund_processed',
        providerRefund: { status: 'processed' },
        processedAt: NOW.toISOString(),
      },
    };
    const receipt = buildRideReceipt({ companyId: 'comp_a', ride: paidRide, now: NOW });
    expect(receipt).toMatchObject({
      kind: 'ride',
      rideId: 'rd_ux',
      issuedAt: NOW.toISOString(),
      rideStatus: 'completed',
      paymentStatus: 'paid',
      mode: 'online',
      currency: 'INR',
      totalChargePaise: 7400,
      amountPaidPaise: 7400,
      amountDuePaise: 0,
      lockedFarePaise: 7400,
      fareBeforeDiscountPaise: 7400,
      totalPayablePaise: 7400,
      platformFeePaise: 300,
      paidAt: NOW.toISOString(),
      paymentReference: 'pay_ref_1',
      paymentId: 'rp_1',
      provider: 'rides-dev-gateway',
      live: false,
      devMode: true,
      disclosure: 'Dev payment disclosure',
      tipPaise: 0,
      tipPrompted: false,
      personalQrWarning: expect.stringContaining('personal QR'),
      guardrails: { advanceTipPrompts: false, showExactLockedFare: true },
      fareBreakdown: { totalChargePaise: 7400, currency: 'INR' },
      refund: {
        refundId: 'rfd_1',
        amountPaise: 2400,
        status: 'provider_refund_processed',
        providerRefundStatus: 'processed',
        processedAt: NOW.toISOString(),
      },
    });
    expect(receipt.receiptId).toBe(
      deterministicRideReceiptId({
        companyId: 'comp_a',
        rideId: 'rd_ux',
        paymentStatus: 'paid',
        amountPaise: 7400,
      }),
    );
    expect(receipt.receiptId).toMatch(/^rcpt_[a-f0-9]{20}$/);
    expect(() => buildRideReceipt({ companyId: '', ride: paidRide })).toThrow(BadRequestException);
    expect(() => buildRideReceipt({ companyId: 'comp_a', ride: {} })).toThrow(BadRequestException);
  });

  it('builds deterministic Kwiqdo Pass receipts without marking payment paid on its own', () => {
    const receipt = buildRidePassReceipt({
      companyId: 'comp_a',
      customerId: 'cust_1',
      amountPaise: 9900,
      periodStart: '2026-12-01T00:00:00.000Z',
      periodEnd: '2026-12-31T23:59:59.000Z',
      status: 'pending',
      now: NOW,
    });
    expect(receipt).toMatchObject({
      receiptId: expect.stringMatching(/^prcpt_[a-f0-9]{20}$/),
      kind: 'pass',
      planId: 'wheelhouse_pass_monthly',
      amountPaise: 9900,
      currency: 'INR',
      periodStart: '2026-12-01T00:00:00.000Z',
      periodEnd: '2026-12-31T23:59:59.000Z',
      status: 'pending',
      live: false,
      devMode: false,
      disclosure: RIDE_PASS_RECEIPT_DISCLOSURE,
      tipPaise: 0,
      issuedAt: NOW.toISOString(),
    });
    expect(
      buildRidePassReceipt({
        companyId: 'comp_a',
        customerId: 'cust_1',
        planId: 'wheelhouse_pass_monthly',
        amountPaise: 9900,
        periodStart: '2026-12-01T00:00:00.000Z',
        periodEnd: '2026-12-31T23:59:59.000Z',
        status: 'pending',
        now: NOW,
      }).receiptId,
    ).toBe(receipt.receiptId);
    expect(() =>
      buildRidePassReceipt({
        companyId: 'comp_a',
        customerId: 'cust_1',
        amountPaise: 0,
        periodStart: '2026-12-01T00:00:00.000Z',
        periodEnd: '2026-12-31T00:00:00.000Z',
        status: 'paid',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      buildRidePassReceipt({
        companyId: 'comp_a',
        customerId: 'cust_1',
        amountPaise: 9900,
        periodStart: '2026-12-01T00:00:00.000Z',
        periodEnd: '2026-12-31T00:00:00.000Z',
        status: 'unknown' as any,
      }),
    ).toThrow(BadRequestException);
  });
});
