import {
  RIDE_PAYOUT_POLICY_DEFAULT_CONFIG,
  RIDE_PAYOUT_POLICY_ENV,
  RIDE_PAYOUT_POLICY_INVALID,
  RIDE_PAYOUT_SPEED_BLOCKERS,
  RIDE_PAYOUT_SPEED_LABELS,
  assertRidePayoutSpeedAvailable,
  buildRidePayoutUxData,
  evaluateRidePayoutSpeedAvailability,
  evaluateRidePayoutSpeedQuote,
  isRideFreeInstantConsumedStatus,
  normalizeRidePayoutSpeed,
  resolveRideIstDayBounds,
  resolveRidePayoutPolicyConfig,
  resolveRideProviderTransferPaise,
} from './ride-payout-policy.rules';

const INSTANT_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_INSTANT_PAYOUT_ENABLED: 'true',
  RIDES_SETTLEMENT_MODE: 'route_split_instant',
};
const PROD_INSTANT_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  RIDES_SETTLEMENT_MODE: 'route_split_instant',
  RIDES_INSTANT_PAYOUT_ENABLED: 'true',
  RIDES_SPLIT_SETTLEMENT_ENABLED: 'true',
  RIDES_ROUTE_ELIGIBILITY_REF: 'route_ref_1',
  RIDES_FINANCE_SIGNOFF_REF: 'finance_signoff_1',
};

function responseOf(fn: () => any): any {
  try {
    fn();
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? error.getResponse() : error,
    };
  }
  return null;
}

describe('ride payout policy rules (Phase 5.4)', () => {
  it('resolves locked defaults and clamps configurable env policy', () => {
    expect(resolveRidePayoutPolicyConfig({})).toEqual({
      ...RIDE_PAYOUT_POLICY_DEFAULT_CONFIG,
      sameDayFeePaise: 500,
      instantFeePaise: 500,
      freeInstantPayoutsPerDay: 1,
      freeInstantMinAmountPaise: 30000,
      minOnlineSharePctForFreeInstant: 40,
      requireCleanDues: true,
    });
    expect(
      resolveRidePayoutPolicyConfig({
        [RIDE_PAYOUT_POLICY_ENV.sameDayFeePaise]: '300',
        [RIDE_PAYOUT_POLICY_ENV.instantFeePaise]: '250',
        [RIDE_PAYOUT_POLICY_ENV.freeInstantPayoutsPerDay]: '2',
        [RIDE_PAYOUT_POLICY_ENV.freeInstantMinAmountPaise]: '50000',
        [RIDE_PAYOUT_POLICY_ENV.minOnlineSharePct]: '55',
        [RIDE_PAYOUT_POLICY_ENV.requireCleanDues]: 'false',
      }),
    ).toEqual({
      sameDayFeePaise: 300,
      instantFeePaise: 250,
      freeInstantPayoutsPerDay: 2,
      freeInstantMinAmountPaise: 50000,
      minOnlineSharePctForFreeInstant: 55,
      requireCleanDues: false,
    });
    expect(
      resolveRidePayoutPolicyConfig({
        [RIDE_PAYOUT_POLICY_ENV.sameDayFeePaise]: '999999',
        [RIDE_PAYOUT_POLICY_ENV.instantFeePaise]: '-50',
        [RIDE_PAYOUT_POLICY_ENV.freeInstantPayoutsPerDay]: '999',
        [RIDE_PAYOUT_POLICY_ENV.freeInstantMinAmountPaise]: '999999999',
        [RIDE_PAYOUT_POLICY_ENV.minOnlineSharePct]: '250',
        [RIDE_PAYOUT_POLICY_ENV.requireCleanDues]: 'nonsense',
      }),
    ).toEqual({
      sameDayFeePaise: 10000,
      instantFeePaise: 0,
      freeInstantPayoutsPerDay: 20,
      freeInstantMinAmountPaise: 10_000_000,
      minOnlineSharePctForFreeInstant: 100,
      requireCleanDues: false,
    });
    expect(resolveRidePayoutPolicyConfig({
      [RIDE_PAYOUT_POLICY_ENV.sameDayFeePaise]: 'abc',
    }).sameDayFeePaise).toBe(500);
    expect(normalizeRidePayoutSpeed('STANDARD')).toBe('standard');
    expect(normalizeRidePayoutSpeed('same_day')).toBe('same_day');
    expect(normalizeRidePayoutSpeed('instant')).toBe('instant');
    expect(responseOf(() => normalizeRidePayoutSpeed('rocket'))).toMatchObject({
      status: 400,
      body: { code: RIDE_PAYOUT_POLICY_INVALID, reasonCode: 'INVALID_PAYOUT_SPEED' },
    });
    expect(resolveRideProviderTransferPaise({ netPayoutPaise: 8000, riderTransferPaise: 8500 })).toBe(8000);
    expect(resolveRideProviderTransferPaise({ riderTransferPaise: 8500 })).toBe(8500);
    expect(resolveRideProviderTransferPaise({})).toBe(0);
  });

  it('gates accelerated speeds by flag/non-prod mode and locks production route_split_instant + refs', () => {
    const off = evaluateRidePayoutSpeedAvailability({ NODE_ENV: 'test' });
    expect(off).toMatchObject({
      acceleratedEnabled: false,
      allowedSpeeds: ['standard'],
      blockers: [RIDE_PAYOUT_SPEED_BLOCKERS.instantPayoutFlagDisabled],
    });
    expect(callValue(() => assertRidePayoutSpeedAvailable('standard', {}))).toBe('standard');
    expect(responseOf(() => assertRidePayoutSpeedAvailable('instant', { NODE_ENV: 'test' }))).toMatchObject({
      status: 503,
      body: {
        code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
        reasonCode: RIDE_PAYOUT_SPEED_BLOCKERS.instantPayoutFlagDisabled,
      },
    });

    const nonProd = evaluateRidePayoutSpeedAvailability(INSTANT_ENV);
    expect(nonProd).toMatchObject({
      acceleratedEnabled: true,
      allowedSpeeds: ['standard', 'same_day', 'instant'],
      blockers: [],
    });
    expect(callValue(() => assertRidePayoutSpeedAvailable('instant', INSTANT_ENV))).toBe('instant');
    expect(
      evaluateRidePayoutSpeedAvailability({
        NODE_ENV: 'test',
        RIDES_INSTANT_PAYOUT_ENABLED: 'true',
        RIDES_SETTLEMENT_MODE: 'route_split',
      }).blockers,
    ).toEqual([RIDE_PAYOUT_SPEED_BLOCKERS.instantSettlementModeRequired]);
    expect(
      evaluateRidePayoutSpeedAvailability({
        NODE_ENV: 'test',
        RIDES_INSTANT_PAYOUT_ENABLED: 'true',
        RIDES_SETTLEMENT_MODE: 'prepaid_direct',
      }).acceleratedEnabled,
    ).toBe(false);

    expect(evaluateRidePayoutSpeedAvailability(PROD_INSTANT_ENV)).toMatchObject({
      production: true,
      acceleratedEnabled: true,
      blockers: [],
      allowedSpeeds: ['standard', 'same_day', 'instant'],
    });
    const prodCases: Array<[Record<string, string>, string]> = [
      [{ RIDES_INSTANT_PAYOUT_ENABLED: 'false' }, RIDE_PAYOUT_SPEED_BLOCKERS.instantPayoutFlagDisabled],
      [{ RIDES_SETTLEMENT_MODE: 'route_split' }, RIDE_PAYOUT_SPEED_BLOCKERS.instantSettlementModeRequired],
      [{ RIDES_SPLIT_SETTLEMENT_ENABLED: 'false' }, RIDE_PAYOUT_SPEED_BLOCKERS.splitSettlementFlagDisabled],
      [{ RIDES_ROUTE_ELIGIBILITY_REF: '' }, RIDE_PAYOUT_SPEED_BLOCKERS.routeEligibilityRefRequired],
      [{ RIDES_FINANCE_SIGNOFF_REF: '' }, RIDE_PAYOUT_SPEED_BLOCKERS.financeSignoffRefRequired],
    ];
    for (const [override, blocker] of prodCases) {
      const env = { ...PROD_INSTANT_ENV, ...override };
      // NODE_ENV must stay production after overrides that do not touch it.
      const evaluation = evaluateRidePayoutSpeedAvailability(env);
      expect({ blocker, present: evaluation.blockers.includes(blocker) }).toEqual({
        blocker,
        present: true,
      });
      expect(evaluation.acceleratedEnabled).toBe(false);
      expect(evaluation.allowedSpeeds).toEqual(['standard']);
    }
  });

  it('quotes standard free, same-day fee, and instant fee/free-instant policy decisions', () => {
    const standard = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'standard',
      riderTransferPaise: 20000,
      duesPaise: 500,
      onlineSharePct: 10,
      env: {},
    });
    expect(standard).toMatchObject({
      allowed: true,
      feePaise: 0,
      netPayoutPaise: 20000,
      freeInstantApplied: false,
      feeReasonCode: 'STANDARD_FREE',
      cycleLabel: RIDE_PAYOUT_SPEED_LABELS.standard,
    });

    const sameDayBlocked = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'same_day',
      riderTransferPaise: 8500,
      duesPaise: 0,
      onlineSharePct: 100,
      env: {},
    });
    expect(sameDayBlocked).toMatchObject({
      allowed: false,
      blockedReason: RIDE_PAYOUT_SPEED_BLOCKERS.instantPayoutFlagDisabled,
      feePaise: 500,
      netPayoutPaise: 8000,
    });

    const sameDay = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'same_day',
      riderTransferPaise: 8500,
      duesPaise: 0,
      onlineSharePct: 100,
      env: INSTANT_ENV,
    });
    expect(sameDay).toMatchObject({
      allowed: true,
      feePaise: 500,
      netPayoutPaise: 8000,
      freeInstantApplied: false,
      feeReasonCode: 'SAME_DAY_FEE',
    });
    const sameDayFeeTooHigh = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'same_day',
      riderTransferPaise: 500,
      env: INSTANT_ENV,
    });
    expect(sameDayFeeTooHigh).toMatchObject({
      allowed: false,
      blockedReason: RIDE_PAYOUT_SPEED_BLOCKERS.feeExceedsTransfer,
    });

    // Free instant: >= Rs 300, clean dues, >=40% online, quota available.
    const freeAtThreshold = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'instant',
      riderTransferPaise: 30000,
      duesPaise: 0,
      onlineSharePct: 40,
      freeInstantUsedToday: 0,
      env: INSTANT_ENV,
    });
    expect(freeAtThreshold).toMatchObject({
      allowed: true,
      feePaise: 0,
      netPayoutPaise: 30000,
      freeInstantApplied: true,
      freeEligible: true,
      freeInstantBlockers: [],
      freeInstantRemainingToday: 0,
      feeReasonCode: 'FREE_INSTANT_ELIGIBLE',
    });
    const freeAbove = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'instant',
      riderTransferPaise: 60350,
      duesPaise: 0,
      onlineSharePct: 50,
      freeInstantUsedToday: 0,
      env: INSTANT_ENV,
    });
    expect(freeAbove).toMatchObject({ allowed: true, feePaise: 0, freeInstantApplied: true, netPayoutPaise: 60350 });

    const belowThreshold = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'instant',
      riderTransferPaise: 29999,
      duesPaise: 0,
      onlineSharePct: 50,
      freeInstantUsedToday: 0,
      env: INSTANT_ENV,
    });
    expect(belowThreshold).toMatchObject({
      allowed: true,
      feePaise: 500,
      netPayoutPaise: 29499,
      freeInstantApplied: false,
      freeEligible: false,
      freeInstantBlockers: [RIDE_PAYOUT_SPEED_BLOCKERS.belowFreeMinAmount],
      freeInstantRemainingToday: 1,
      feeReasonCode: 'INSTANT_FEE',
    });

    const withDues = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'instant',
      riderTransferPaise: 40000,
      duesPaise: 100,
      onlineSharePct: 60,
      freeInstantUsedToday: 0,
      env: INSTANT_ENV,
    });
    expect(withDues).toMatchObject({
      allowed: true,
      feePaise: 500,
      freeInstantApplied: false,
      freeInstantBlockers: [RIDE_PAYOUT_SPEED_BLOCKERS.outstandingDues],
    });
    const lowOnline = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'instant',
      riderTransferPaise: 40000,
      duesPaise: 0,
      onlineSharePct: 39,
      freeInstantUsedToday: 0,
      env: INSTANT_ENV,
    });
    expect(lowOnline.freeInstantBlockers).toEqual([
      RIDE_PAYOUT_SPEED_BLOCKERS.onlineShareBelowMinimum,
    ]);
    const quotaUsed = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'instant',
      riderTransferPaise: 40000,
      duesPaise: 0,
      onlineSharePct: 50,
      freeInstantUsedToday: 1,
      env: INSTANT_ENV,
    });
    expect(quotaUsed).toMatchObject({
      feePaise: 500,
      netPayoutPaise: 39500,
      freeInstantApplied: false,
      freeInstantBlockers: [RIDE_PAYOUT_SPEED_BLOCKERS.freeDailyLimitReached],
      freeInstantRemainingToday: 0,
    });

    // Configurable free policy: 2 free/day, lower threshold, clean-dues optional.
    const configurable = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'instant',
      riderTransferPaise: 10000,
      duesPaise: 250,
      onlineSharePct: 30,
      freeInstantUsedToday: 1,
      env: INSTANT_ENV,
      config: {
        freeInstantPayoutsPerDay: 2,
        freeInstantMinAmountPaise: 10000,
        minOnlineSharePctForFreeInstant: 30,
        requireCleanDues: false,
      },
    });
    expect(configurable).toMatchObject({
      allowed: true,
      feePaise: 0,
      freeInstantApplied: true,
      freeInstantRemainingToday: 0,
    });

    // Instant fee larger than the rider transfer blocks (unless free applies).
    const tinyTransfer = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'instant',
      riderTransferPaise: 300,
      duesPaise: 0,
      onlineSharePct: 50,
      freeInstantUsedToday: 0,
      env: INSTANT_ENV,
    });
    expect(tinyTransfer).toMatchObject({
      allowed: false,
      blockedReason: RIDE_PAYOUT_SPEED_BLOCKERS.feeExceedsTransfer,
      feePaise: 500,
      netPayoutPaise: 0,
      freeInstantBlockers: [RIDE_PAYOUT_SPEED_BLOCKERS.belowFreeMinAmount],
    });
    const tinyFree = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'instant',
      riderTransferPaise: 300,
      duesPaise: 0,
      onlineSharePct: 50,
      freeInstantUsedToday: 0,
      env: INSTANT_ENV,
      config: { freeInstantMinAmountPaise: 300 },
    });
    expect(tinyFree).toMatchObject({ allowed: true, feePaise: 0, freeInstantApplied: true, netPayoutPaise: 300 });

    // Production gates block accelerated quotes unless all refs/flags exist.
    const prodBlocked = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'instant',
      riderTransferPaise: 40000,
      duesPaise: 0,
      onlineSharePct: 50,
      env: { NODE_ENV: 'production' },
    });
    expect(prodBlocked).toMatchObject({
      allowed: false,
      blockedReason: RIDE_PAYOUT_SPEED_BLOCKERS.instantPayoutFlagDisabled,
    });
    expect(prodBlocked.blockers).toEqual(
      expect.arrayContaining([
        RIDE_PAYOUT_SPEED_BLOCKERS.instantPayoutFlagDisabled,
        RIDE_PAYOUT_SPEED_BLOCKERS.instantSettlementModeRequired,
        RIDE_PAYOUT_SPEED_BLOCKERS.splitSettlementFlagDisabled,
        RIDE_PAYOUT_SPEED_BLOCKERS.routeEligibilityRefRequired,
        RIDE_PAYOUT_SPEED_BLOCKERS.financeSignoffRefRequired,
      ]),
    );
    const prodAllowed = evaluateRidePayoutSpeedQuote({
      payoutSpeed: 'instant',
      riderTransferPaise: 40000,
      duesPaise: 0,
      onlineSharePct: 50,
      env: PROD_INSTANT_ENV,
    });
    expect(prodAllowed).toMatchObject({ allowed: true, feePaise: 0, freeInstantApplied: true });
  });

  it('builds rider payout UX data with default cycle, fees, blockers, quota and configurable policy', () => {
    const off = buildRidePayoutUxData({
      payablePaise: 40000,
      duesPaise: 0,
      onlineSharePct: 50,
      freeInstantUsedToday: 0,
      env: {},
    });
    expect(off).toMatchObject({
      currency: 'INR',
      defaultSpeed: 'standard',
      freeInstantPayoutsPerDay: 1,
      freeInstantMinAmountPaise: 30000,
      extraInstantFeePaise: 500,
      minOnlineSharePctForFreeInstant: 40,
      instantPayoutEnabled: false,
      instantPayoutBlockers: [RIDE_PAYOUT_SPEED_BLOCKERS.instantPayoutFlagDisabled],
      cleanDues: true,
      onlineSharePct: 50,
      payablePaise: 40000,
      freeInstantUsedToday: 0,
      freeInstantRemainingToday: 1,
    });
    expect(off.standard).toMatchObject({
      speed: 'standard',
      feePaise: 0,
      estimatedFeePaise: 0,
      available: true,
      free: true,
      cycleLabel: RIDE_PAYOUT_SPEED_LABELS.standard,
    });
    expect(off.sameDay).toMatchObject({
      speed: 'same_day',
      feePaise: 500,
      available: false,
      blockers: [RIDE_PAYOUT_SPEED_BLOCKERS.instantPayoutFlagDisabled],
    });
    expect(off.instant).toMatchObject({
      speed: 'instant',
      feePaise: 500,
      available: false,
      freeEligible: true,
      estimatedFeePaise: 0,
      freeInstantRemainingToday: 1,
      thresholdPaise: 30000,
      minOnlineSharePct: 40,
      requireCleanDues: true,
    });
    expect(off.modes.map((mode) => mode.speed)).toEqual(['standard', 'same_day', 'instant']);

    const on = buildRidePayoutUxData({
      payablePaise: 60000,
      duesPaise: 0,
      onlineSharePct: 50,
      freeInstantUsedToday: 0,
      env: INSTANT_ENV,
    });
    expect(on.instantPayoutEnabled).toBe(true);
    expect(on.instant).toMatchObject({
      available: true,
      freeEligible: true,
      estimatedFeePaise: 0,
      feeReasonCode: 'FREE_INSTANT_ELIGIBLE',
      freeInstantRemainingToday: 1,
    });
    expect(on.sameDay).toMatchObject({ available: true, feePaise: 500, estimatedFeePaise: 500 });

    const usedQuota = buildRidePayoutUxData({
      payablePaise: 60000,
      duesPaise: 0,
      onlineSharePct: 50,
      freeInstantUsedToday: 1,
      env: INSTANT_ENV,
    });
    expect(usedQuota.instant).toMatchObject({
      available: true,
      freeEligible: false,
      estimatedFeePaise: 500,
      feeReasonCode: 'INSTANT_FEE',
      freeInstantRemainingToday: 0,
      freeInstantBlockers: [RIDE_PAYOUT_SPEED_BLOCKERS.freeDailyLimitReached],
    });

    const blocked = buildRidePayoutUxData({
      payablePaise: 60000,
      duesPaise: 500,
      onlineSharePct: 30,
      freeInstantUsedToday: 0,
      env: INSTANT_ENV,
    });
    expect(blocked.cleanDues).toBe(false);
    expect(blocked.instant.freeEligible).toBe(false);
    expect(blocked.instant.freeInstantBlockers).toEqual([
      RIDE_PAYOUT_SPEED_BLOCKERS.outstandingDues,
      RIDE_PAYOUT_SPEED_BLOCKERS.onlineShareBelowMinimum,
    ]);
    expect(blocked.instant.estimatedFeePaise).toBe(500);

    const configured = buildRidePayoutUxData({
      payablePaise: 20000,
      duesPaise: 100,
      onlineSharePct: 30,
      freeInstantUsedToday: 0,
      env: {
        ...INSTANT_ENV,
        [RIDE_PAYOUT_POLICY_ENV.instantFeePaise]: '700',
        [RIDE_PAYOUT_POLICY_ENV.sameDayFeePaise]: '250',
        [RIDE_PAYOUT_POLICY_ENV.freeInstantPayoutsPerDay]: '2',
        [RIDE_PAYOUT_POLICY_ENV.freeInstantMinAmountPaise]: '20000',
        [RIDE_PAYOUT_POLICY_ENV.minOnlineSharePct]: '30',
        [RIDE_PAYOUT_POLICY_ENV.requireCleanDues]: 'false',
      },
    });
    expect(configured).toMatchObject({
      freeInstantPayoutsPerDay: 2,
      freeInstantMinAmountPaise: 20000,
      extraInstantFeePaise: 700,
      minOnlineSharePctForFreeInstant: 30,
      freeInstantRemainingToday: 2,
    });
    expect(configured.instant).toMatchObject({
      feePaise: 700,
      freeEligible: true,
      estimatedFeePaise: 0,
      freeInstantRemainingToday: 2,
      requireCleanDues: false,
    });
    expect(configured.sameDay.feePaise).toBe(250);

    const feeExceeds = buildRidePayoutUxData({
      payablePaise: 300,
      duesPaise: 0,
      onlineSharePct: 50,
      freeInstantUsedToday: 0,
      env: INSTANT_ENV,
    });
    expect(feeExceeds.instant).toMatchObject({
      available: false,
      freeEligible: false,
      estimatedFeePaise: 500,
      feeExceedsPayable: true,
      blockers: expect.arrayContaining([RIDE_PAYOUT_SPEED_BLOCKERS.feeExceedsTransfer]),
    });
  });

  it('computes IST day bounds and free-instant consumption status', () => {
    const now = new Date('2026-12-21T07:00:00.000Z'); // 12:30 IST Dec 21
    const bounds = resolveRideIstDayBounds(now);
    expect(bounds.dayKey).toBe('2026-12-21');
    expect(bounds.start.toISOString()).toBe('2026-12-20T18:30:00.000Z');
    expect(bounds.end.toISOString()).toBe('2026-12-21T18:30:00.000Z');
    expect(bounds.start.getTime()).toBeLessThan(now.getTime());
    expect(bounds.end.getTime()).toBeGreaterThan(now.getTime());
    expect(isRideFreeInstantConsumedStatus('paid')).toBe(true);
    expect(isRideFreeInstantConsumedStatus('processing')).toBe(true);
    expect(isRideFreeInstantConsumedStatus('failed')).toBe(true);
    expect(isRideFreeInstantConsumedStatus('cancelled')).toBe(false);
    expect(isRideFreeInstantConsumedStatus('reversed')).toBe(false);
  });
});

function callValue(fn: () => any): any {
  return fn();
}
