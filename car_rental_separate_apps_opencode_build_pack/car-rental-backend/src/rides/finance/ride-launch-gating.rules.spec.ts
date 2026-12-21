import {
  BadRequestException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  RIDE_LAUNCH_BLOCKERS,
  RIDE_LAUNCH_CONFIG_INVALID,
  RIDE_MANUAL_PAYOUT_ENV,
  RIDE_MANUAL_PAYOUT_INVALID,
  assertRideManualPayoutApproved,
  assertRideZonePaymentGate,
  assertRideZonePaymentModeAllowedForCreate,
  assertRideZoneSettlementFeature,
  deterministicRideManualPayoutBatchId,
  evaluateRideManualPayoutApproval,
  evaluateRideZonePaymentModeGate,
  evaluateRideZoneSettlementFeature,
  normalizeRideManualPayoutRequest,
  normalizeRideZoneLaunchConfig,
  resolveRideZoneLaunchConfigFromRide,
  resolveRideZoneLaunchReadiness,
  type RideZoneLaunchConfig,
} from './ride-launch-gating.rules';
import { evaluateRidePayoutSpeedAvailability } from './ride-payout-policy.rules';

const PROD_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  RIDES_SETTLEMENT_MODE: 'route_split_instant',
  RIDES_CASH_MODE_ENABLED: 'true',
  RIDES_SPLIT_SETTLEMENT_ENABLED: 'true',
  RIDES_INSTANT_PAYOUT_ENABLED: 'true',
  RIDES_ROUTE_ELIGIBILITY_REF: 'route-ref-prod',
  RIDES_FINANCE_SIGNOFF_REF: 'finance-ref-prod',
};

function approvedConfig(overrides: {
  launchMode?: RideZoneLaunchConfig['launchMode'];
  cash?: boolean;
  split?: boolean;
  instant?: boolean;
  manual?: boolean;
  approvals?: Record<string, string>;
} = {}): RideZoneLaunchConfig {
  return {
    launchMode: overrides.launchMode ?? 'route_split_instant',
    cashAndPersonalQrEnabled: overrides.cash ?? true,
    settlementFeatures: {
      splitSettlement: overrides.split ?? true,
      instantPayout: overrides.instant ?? true,
      manualBatchPayout: overrides.manual ?? true,
    },
    approvals: {
      routePaApprovalRef: 'route-pa-ref-1',
      financeSignoffRef: 'finance-ref-1',
      legalApprovalRef: 'legal-ref-1',
      ...(overrides.approvals ?? {}),
    },
  };
}

function errorOf(fn: () => any): { status: number; body: Record<string, any>; instance: any } {
  try {
    fn();
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? (error.getResponse() as any) : {},
      instance: error,
    };
  }
  throw new Error('Expected function to throw');
}

describe('ride compliance-gated launch mode rules (Phase 5.6)', () => {
  it('normalizes and validates per-zone launch config input', () => {
    expect(normalizeRideZoneLaunchConfig(undefined)).toEqual({
      launchMode: 'disabled',
      cashAndPersonalQrEnabled: false,
      settlementFeatures: {
        splitSettlement: false,
        instantPayout: false,
        manualBatchPayout: false,
      },
      approvals: {},
    });
    expect(
      normalizeRideZoneLaunchConfig({
        launchMode: ' ROUTE_SPLIT_INSTANT ',
        cashAndPersonalQrEnabled: true,
        settlementFeatures: {
          splitSettlement: true,
          instantPayout: true,
          manualBatchPayout: false,
        },
        approvals: {
          routePaApprovalRef: ' route-pa-1 ',
          financeSignoffRef: 'finance-1',
          legalApprovalRef: '',
        },
        notes: '  pilot zone  ',
      }),
    ).toEqual({
      launchMode: 'route_split_instant',
      cashAndPersonalQrEnabled: true,
      settlementFeatures: {
        splitSettlement: true,
        instantPayout: true,
        manualBatchPayout: false,
      },
      approvals: { routePaApprovalRef: 'route-pa-1', financeSignoffRef: 'finance-1' },
      notes: 'pilot zone',
    });

    expect(errorOf(() => normalizeRideZoneLaunchConfig({ launchMode: 'cash_only' }))).toMatchObject({
      status: 400,
      body: { code: RIDE_LAUNCH_CONFIG_INVALID, reasonCode: 'INVALID_LAUNCH_MODE' },
    });
    expect(errorOf(() => normalizeRideZoneLaunchConfig({ unknownKey: true }))).toMatchObject({
      status: 400,
      body: { code: RIDE_LAUNCH_CONFIG_INVALID, reasonCode: 'UNKNOWN_FIELD' },
    });
    expect(
      errorOf(() => normalizeRideZoneLaunchConfig({ cashAndPersonalQrEnabled: 'yes' })),
    ).toMatchObject({
      status: 400,
      body: { code: RIDE_LAUNCH_CONFIG_INVALID, reasonCode: 'INVALID_BOOLEAN' },
    });
    expect(
      errorOf(() => normalizeRideZoneLaunchConfig({ settlementFeatures: { cash: true } })),
    ).toMatchObject({
      status: 400,
      body: { code: RIDE_LAUNCH_CONFIG_INVALID, reasonCode: 'UNKNOWN_SETTLEMENT_FEATURE' },
    });
    expect(
      errorOf(() => normalizeRideZoneLaunchConfig({ approvals: { unknownRef: 'x' } })),
    ).toMatchObject({
      status: 400,
      body: { code: RIDE_LAUNCH_CONFIG_INVALID, reasonCode: 'UNKNOWN_APPROVAL_FIELD' },
    });
    expect(errorOf(() => normalizeRideZoneLaunchConfig({ notes: 'x'.repeat(501) }))).toMatchObject({
      status: 400,
      body: { code: RIDE_LAUNCH_CONFIG_INVALID, reasonCode: 'NOTES_TOO_LONG' },
    });
  });

  it('fails closed in production with no zone config, but keeps legacy dev behavior outside production', () => {
    const devReadiness = resolveRideZoneLaunchReadiness(undefined, { NODE_ENV: 'development' });
    expect(devReadiness).toMatchObject({ enforced: false, configured: false });
    expect(devReadiness.paymentModes.online.enabled).toBe(true);
    expect(devReadiness.features.splitSettlement.enabled).toBe(true);

    const prodReadiness = resolveRideZoneLaunchReadiness(undefined, PROD_ENV);
    expect(prodReadiness).toMatchObject({
      production: true,
      configured: false,
      enforced: true,
      launchMode: 'disabled',
      blockers: [RIDE_LAUNCH_BLOCKERS.launchConfigMissing],
    });
    expect(prodReadiness.paymentModes.online).toMatchObject({
      enabled: false,
      blockers: [RIDE_LAUNCH_BLOCKERS.launchConfigMissing],
    });
    expect(prodReadiness.paymentModes.cash.enabled).toBe(false);
    expect(prodReadiness.features.splitSettlement.enabled).toBe(false);
    expect(prodReadiness.features.instantPayout.enabled).toBe(false);
    expect(prodReadiness.features.manualBatchPayout.enabled).toBe(false);

    expect(evaluateRideZonePaymentModeGate('online', undefined, PROD_ENV)).toMatchObject({
      enforced: true,
      allowed: false,
      reasonCode: RIDE_LAUNCH_BLOCKERS.launchConfigMissing,
    });
    const err = errorOf(() => assertRideZonePaymentGate('cash', undefined, PROD_ENV));
    expect(err.instance).toBeInstanceOf(ServiceUnavailableException);
    expect(err.body).toMatchObject({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: RIDE_LAUNCH_BLOCKERS.launchConfigMissing,
    });
  });

  it('gates cash/personal QR, company QR and settlement features from explicit per-zone config', () => {
    // Explicit disabled config is honored in every environment.
    const disabled = normalizeRideZoneLaunchConfig({ launchMode: 'disabled' });
    for (const mode of ['online', 'company_qr', 'cash']) {
      expect(evaluateRideZonePaymentModeGate(mode, disabled, {})).toMatchObject({
        enforced: true,
        allowed: false,
        reasonCode: RIDE_LAUNCH_BLOCKERS.launchDisabled,
      });
    }
    expect(evaluateRideZoneSettlementFeature(disabled, 'splitSettlement', {})).toMatchObject({
      allowed: false,
      reasonCode: RIDE_LAUNCH_BLOCKERS.launchDisabled,
    });

    // Cash/personal QR disabled by flag even when Route + finance refs exist.
    const noCash = approvedConfig({ cash: false });
    expect(evaluateRideZonePaymentModeGate('cash', noCash, PROD_ENV)).toMatchObject({
      allowed: false,
      reasonCode: RIDE_LAUNCH_BLOCKERS.cashPersonalQrDisabled,
    });
    expect(evaluateRideZonePaymentModeGate('online', noCash, PROD_ENV)).toMatchObject({
      allowed: true,
      blockers: [],
    });
    expect(evaluateRideZonePaymentModeGate('company_qr', noCash, PROD_ENV)).toMatchObject({
      allowed: true,
      blockers: [],
    });

    // prepaid_direct: online allowed with finance sign-off; company QR/cash/split/instant blocked.
    const prepaid = approvedConfig({
      launchMode: 'prepaid_direct',
      cash: false,
      split: false,
      instant: false,
      manual: true,
      approvals: { routePaApprovalRef: '', cashPilotApprovalRef: '' },
    });
    const prepared = normalizeRideZoneLaunchConfig({
      ...prepaid,
      approvals: { financeSignoffRef: 'finance-ref-1', legalApprovalRef: 'legal-ref-1' },
    });
    expect(evaluateRideZonePaymentModeGate('online', prepared, PROD_ENV)).toMatchObject({
      allowed: true,
    });
    expect(evaluateRideZonePaymentModeGate('company_qr', prepared, PROD_ENV)).toMatchObject({
      allowed: false,
      reasonCode: RIDE_LAUNCH_BLOCKERS.companyQrDisabled,
    });
    expect(evaluateRideZonePaymentModeGate('cash', prepared, PROD_ENV)).toMatchObject({
      allowed: false,
      reasonCode: RIDE_LAUNCH_BLOCKERS.cashPersonalQrDisabled,
    });
    expect(evaluateRideZoneSettlementFeature(prepared, 'splitSettlement', PROD_ENV)).toMatchObject({
      allowed: false,
      reasonCode: RIDE_LAUNCH_BLOCKERS.splitSettlementModeRequired,
    });
    expect(evaluateRideZoneSettlementFeature(prepared, 'instantPayout', PROD_ENV)).toMatchObject({
      allowed: false,
      reasonCode: RIDE_LAUNCH_BLOCKERS.instantSettlementModeRequired,
    });
    expect(evaluateRideZoneSettlementFeature(prepared, 'manualBatchPayout', PROD_ENV)).toMatchObject({
      allowed: true,
    });

    // route_split: split enabled but instant requires route_split_instant + feature.
    const routeSplit = normalizeRideZoneLaunchConfig(
      approvedConfig({
        launchMode: 'route_split',
        instant: true,
        approvals: { routePaApprovalRef: 'route-pa-1', financeSignoffRef: 'finance-1' },
      }),
    );
    expect(evaluateRideZonePaymentModeGate('company_qr', routeSplit, PROD_ENV).allowed).toBe(true);
    expect(evaluateRideZoneSettlementFeature(routeSplit, 'splitSettlement', PROD_ENV).allowed).toBe(
      true,
    );
    expect(evaluateRideZoneSettlementFeature(routeSplit, 'instantPayout', PROD_ENV)).toMatchObject({
      allowed: false,
      reasonCode: RIDE_LAUNCH_BLOCKERS.instantSettlementModeRequired,
    });

    // Missing Route/PA approval or finance sign-off blocks route features.
    const missingRoute = normalizeRideZoneLaunchConfig({
      ...routeSplit,
      approvals: { financeSignoffRef: 'finance-1' },
    });
    expect(evaluateRideZonePaymentModeGate('online', missingRoute, PROD_ENV)).toMatchObject({
      allowed: false,
      reasonCode: RIDE_LAUNCH_BLOCKERS.routePaApprovalRequired,
    });
    expect(evaluateRideZoneSettlementFeature(missingRoute, 'splitSettlement', PROD_ENV)).toMatchObject(
      {
        allowed: false,
        reasonCode: RIDE_LAUNCH_BLOCKERS.routePaApprovalRequired,
      },
    );
    const missingFinance = normalizeRideZoneLaunchConfig({
      ...routeSplit,
      approvals: { routePaApprovalRef: 'route-pa-1' },
    });
    expect(evaluateRideZoneSettlementFeature(missingFinance, 'splitSettlement', PROD_ENV)).toMatchObject(
      {
        allowed: false,
        reasonCode: RIDE_LAUNCH_BLOCKERS.financeSignoffRequired,
      },
    );

    // Split feature flag off blocks company QR + split settlement.
    const noSplit = normalizeRideZoneLaunchConfig({ ...routeSplit, settlementFeatures: { ...routeSplit.settlementFeatures, splitSettlement: false } });
    expect(evaluateRideZonePaymentModeGate('company_qr', noSplit, PROD_ENV)).toMatchObject({
      allowed: false,
      reasonCode: RIDE_LAUNCH_BLOCKERS.splitSettlementDisabled,
    });
    expect(evaluateRideZoneSettlementFeature(noSplit, 'splitSettlement', PROD_ENV)).toMatchObject({
      allowed: false,
      reasonCode: RIDE_LAUNCH_BLOCKERS.splitSettlementDisabled,
    });

    // Instant feature flag off blocks instant payout.
    const noInstant = normalizeRideZoneLaunchConfig({
      ...routeSplit,
      launchMode: 'route_split_instant',
      settlementFeatures: { ...routeSplit.settlementFeatures, instantPayout: false },
    });
    expect(evaluateRideZoneSettlementFeature(noInstant, 'instantPayout', PROD_ENV)).toMatchObject({
      allowed: false,
      reasonCode: RIDE_LAUNCH_BLOCKERS.instantPayoutDisabled,
    });

    // Assertions: 503 for runtime gates, 422 for quote/ride-create mode gate.
    const assertSplit = errorOf(() => assertRideZoneSettlementFeature(noSplit, 'splitSettlement', PROD_ENV));
    expect(assertSplit.instance).toBeInstanceOf(ServiceUnavailableException);
    expect(assertSplit.body).toMatchObject({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: RIDE_LAUNCH_BLOCKERS.splitSettlementDisabled,
    });
    const createGate = errorOf(() =>
      assertRideZonePaymentModeAllowedForCreate('cash', noCash, PROD_ENV),
    );
    expect(createGate.instance).toBeInstanceOf(UnprocessableEntityException);
    expect(createGate.body).toMatchObject({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: RIDE_LAUNCH_BLOCKERS.cashPersonalQrDisabled,
    });
  });

  it('reads zone launch config from the ride creation-time snapshot and applies instant payout zone blockers', () => {
    const config = approvedConfig({ instant: false });
    const ride = {
      dispatch: {
        zoneSnapshot: {
          paymentMethods: ['online', 'company_qr', 'cash'],
          launchConfig: config,
        },
      },
    };
    expect(resolveRideZoneLaunchConfigFromRide(ride)).toEqual(config);
    expect(resolveRideZoneLaunchConfigFromRide({ dispatch: {} })).toBeUndefined();
    expect(
      resolveRideZoneLaunchConfigFromRide({
        dispatch: { zoneSnapshot: { launchConfig: { launchMode: 'bogus' } } },
      }),
    ).toMatchObject({ launchMode: 'disabled', cashAndPersonalQrEnabled: false });

    const availability = evaluateRidePayoutSpeedAvailability(PROD_ENV, {
      launchConfig: normalizeRideZoneLaunchConfig({ ...approvedConfig({ instant: false }) }),
    });
    expect(availability.acceleratedEnabled).toBe(false);
    expect(availability.allowedSpeeds).toEqual(['standard']);
    expect(availability.blockers).toContain(RIDE_LAUNCH_BLOCKERS.instantPayoutDisabled);
  });

  it('always requires explicit zone + global legal/finance approval refs for manual batch payouts', () => {
    const approvedManualZone = normalizeRideZoneLaunchConfig(
      approvedConfig({ launchMode: 'prepaid_direct', cash: false, split: false, instant: false }),
    );
    const envWithApprovals: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      [RIDE_MANUAL_PAYOUT_ENV.legalApprovalRef]: 'env-legal-ref-1',
      [RIDE_MANUAL_PAYOUT_ENV.financeApprovalRef]: 'env-finance-ref-1',
    };

    expect(evaluateRideManualPayoutApproval(undefined, envWithApprovals)).toMatchObject({
      approved: false,
      blockers: expect.arrayContaining([RIDE_LAUNCH_BLOCKERS.launchConfigMissing]),
    });
    expect(
      evaluateRideManualPayoutApproval(
        normalizeRideZoneLaunchConfig({ ...approvedManualZone, settlementFeatures: { ...approvedManualZone.settlementFeatures, manualBatchPayout: false } }),
        envWithApprovals,
      ),
    ).toMatchObject({
      approved: false,
      blockers: expect.arrayContaining([RIDE_LAUNCH_BLOCKERS.manualPayoutDisabled]),
    });
    expect(
      evaluateRideManualPayoutApproval(
        normalizeRideZoneLaunchConfig({ ...approvedManualZone, approvals: { financeSignoffRef: 'f', routePaApprovalRef: 'r' } }),
        envWithApprovals,
      ),
    ).toMatchObject({
      approved: false,
      blockers: expect.arrayContaining([RIDE_LAUNCH_BLOCKERS.legalApprovalRequired]),
    });
    expect(
      evaluateRideManualPayoutApproval(
        normalizeRideZoneLaunchConfig({ ...approvedManualZone, approvals: { legalApprovalRef: 'l', routePaApprovalRef: 'r' } }),
        envWithApprovals,
      ),
    ).toMatchObject({
      approved: false,
      blockers: expect.arrayContaining([RIDE_LAUNCH_BLOCKERS.financeSignoffRequired]),
    });
    expect(evaluateRideManualPayoutApproval(approvedManualZone, { NODE_ENV: 'production' })).toMatchObject({
      approved: false,
      blockers: [
        RIDE_LAUNCH_BLOCKERS.manualPayoutEnvLegalRequired,
        RIDE_LAUNCH_BLOCKERS.manualPayoutEnvFinanceRequired,
      ],
    });

    const approved = evaluateRideManualPayoutApproval(approvedManualZone, envWithApprovals);
    expect(approved).toMatchObject({
      approved: true,
      configured: true,
      launchMode: 'prepaid_direct',
      blockers: [],
      zoneApprovals: { legalApprovalRef: 'legal-ref-1', financeSignoffRef: 'finance-ref-1' },
      envApprovals: { legalApprovalRef: 'env-legal-ref-1', financeApprovalRef: 'env-finance-ref-1' },
    });
    expect(assertRideManualPayoutApproved(approvedManualZone, envWithApprovals).approved).toBe(true);

    const err = errorOf(() =>
      assertRideManualPayoutApproved(approvedManualZone, { NODE_ENV: 'production' }),
    );
    expect(err.instance).toBeInstanceOf(ServiceUnavailableException);
    expect(err.body).toMatchObject({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: RIDE_LAUNCH_BLOCKERS.manualPayoutEnvLegalRequired,
    });
  });

  it('normalizes manual payout requests and derives deterministic batch ids', () => {
    expect(
      normalizeRideManualPayoutRequest({
        zoneId: ' zone_a ',
        method: 'UPI',
        riderIds: [' rider_1 ', 'rider_2'],
        notes: ' pilot batch ',
      }),
    ).toEqual({
      zoneId: 'zone_a',
      method: 'upi',
      riderIds: ['rider_1', 'rider_2'],
      notes: 'pilot batch',
    });
    for (const [input, reason] of [
      [{}, 'ZONE_ID_REQUIRED'],
      [{ zoneId: 'zone_a', method: 'card', riderIds: ['r1'] }, 'INVALID_METHOD'],
      [{ zoneId: 'zone_a', method: 'bank', riderIds: [] }, 'RIDER_IDS_REQUIRED'],
      [{ zoneId: 'zone_a', method: 'bank', riderIds: ['r1', 'r1'] }, 'DUPLICATE_RIDER_ID'],
      [{ zoneId: 'zone_a', method: 'bank', riderIds: ['r1'], amountPaise: 100 }, 'UNKNOWN_FIELD'],
    ] as Array<[any, string]>) {
      const err = errorOf(() => normalizeRideManualPayoutRequest(input));
      expect(err.instance).toBeInstanceOf(BadRequestException);
      expect(err.body).toMatchObject({ code: RIDE_MANUAL_PAYOUT_INVALID, reasonCode: reason });
    }
    const a = deterministicRideManualPayoutBatchId({
      companyId: 'comp_a',
      zoneId: 'zone_a',
      method: 'bank',
      riderIds: ['rider_2', 'rider_1'],
      idempotencyKey: 'key-1',
    });
    const b = deterministicRideManualPayoutBatchId({
      companyId: 'comp_a',
      zoneId: 'zone_a',
      method: 'bank',
      riderIds: ['rider_1', 'rider_2'],
      idempotencyKey: 'key-1',
    });
    expect(a).toMatch(/^rmp_[a-f0-9]{24}$/);
    expect(a).toBe(b);
  });
});
