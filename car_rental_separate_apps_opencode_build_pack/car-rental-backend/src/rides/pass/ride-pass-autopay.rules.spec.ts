import {
  addRidePassDaysIst,
  buildRidePassAutopayView,
  buildRidePassDiscountMath,
  buildRidePassTrialView,
  computeRidePassAutopayGraceUntil,
  computeRidePassAutopayRetryAt,
  deterministicRidePassAutopayId,
  deterministicRidePassTrialId,
  normalizeRidePassPlanChoice,
  resolveRidePassAutopayConfig,
  resolveRidePassTrialConfig,
} from './ride-pass-autopay.rules';

describe('ride pass trial + autopay rules (P1.5)', () => {
  it('resolves trial + autopay defaults and clamps env overrides (trial price can be Rs 0)', () => {
    const trial = resolveRidePassTrialConfig({});
    expect(trial).toMatchObject({ trialDays: 7, pricePaise: 100, currency: 'INR' });
    expect(resolveRidePassTrialConfig({ RIDE_PASS_TRIAL_DAYS: '45', RIDE_PASS_TRIAL_PRICE_PAISE: '-5' })).toMatchObject({
      trialDays: 30,
      pricePaise: 0,
    });
    expect(resolveRidePassTrialConfig({ RIDE_PASS_TRIAL_DAYS: '0', RIDE_PASS_TRIAL_PRICE_PAISE: '999999' })).toMatchObject({
      trialDays: 1,
      pricePaise: 10000,
    });
    const autopay = resolveRidePassAutopayConfig({});
    expect(autopay).toMatchObject({
      maxRetries: 3,
      graceDays: 3,
      retryBaseHours: 24,
      maxCycles: 120,
    });
    expect(
      resolveRidePassAutopayConfig({
        RIDE_PASS_AUTOPAY_MAX_RETRIES: '99',
        RIDE_PASS_AUTOPAY_GRACE_DAYS: '0',
        RIDE_PASS_AUTOPAY_MAX_CYCLES: '2',
      }),
    ).toMatchObject({ maxRetries: 10, graceDays: 0, maxCycles: 12 });
  });

  it('validates subscribe plan choice and computes IST trial end + deterministic ids', () => {
    expect(normalizeRidePassPlanChoice(undefined)).toEqual({ plan: 'monthly', autoConvert: true });
    expect(normalizeRidePassPlanChoice({ plan: 'trial', autoConvert: false })).toEqual({
      plan: 'trial',
      autoConvert: false,
    });
    expect(() => normalizeRidePassPlanChoice({ plan: 'yearly' })).toThrow();
    expect(() => normalizeRidePassPlanChoice({ autoConvert: 'yes' })).toThrow();

    const start = new Date('2026-12-21T07:00:00.000Z');
    expect(addRidePassDaysIst(start, 7).toISOString()).toBe('2026-12-28T07:00:00.000Z');
    expect(deterministicRidePassTrialId('comp_a', 'cust_1')).toMatch(/^rpt_[a-f0-9]{20}$/);
    expect(deterministicRidePassTrialId('comp_a', 'cust_1')).toBe(
      deterministicRidePassTrialId('comp_a', 'cust_1'),
    );
    expect(deterministicRidePassAutopayId({ companyId: 'comp_a', customerId: 'cust_1', sequence: 0 })).toMatch(
      /^rpa_[a-f0-9]{20}$/,
    );
    expect(
      deterministicRidePassAutopayId({ companyId: 'comp_a', customerId: 'cust_1', sequence: 1 }),
    ).not.toBe(deterministicRidePassAutopayId({ companyId: 'comp_a', customerId: 'cust_1', sequence: 0 }));
  });

  it('builds trial eligibility views and autopay views with retry/grace metadata', () => {
    const config = resolveRidePassTrialConfig({});
    const eligible = buildRidePassTrialView({ trial: null, hasActivePass: false, config });
    expect(eligible).toMatchObject({
      eligible: true,
      claimed: false,
      active: false,
      status: 'eligible',
      trialDays: 7,
      pricePaise: 100,
    });
    const blocked = buildRidePassTrialView({ trial: null, hasActivePass: true, config });
    expect(blocked).toMatchObject({ eligible: false, reasonCode: 'ACTIVE_PASS_EXISTS' });
    const claimed = buildRidePassTrialView({
      trial: {
        status: 'active',
        passId: 'ps_1',
        pricePaise: 100,
        trialDays: 7,
        autoConvert: true,
        periodStart: '2026-12-21T07:00:00.000Z',
        periodEnd: '2026-12-28T07:00:00.000Z',
      },
      hasActivePass: true,
      config,
    });
    expect(claimed).toMatchObject({
      eligible: false,
      claimed: true,
      active: true,
      status: 'active',
      reasonCode: 'TRIAL_ALREADY_CLAIMED',
      passId: 'ps_1',
    });

    const autopayConfig = resolveRidePassAutopayConfig({});
    expect(
      buildRidePassAutopayView({
        autopay: null,
        planId: 'wheelhouse_pass_monthly',
        amountPaise: 9900,
        config: autopayConfig,
      }),
    ).toMatchObject({
      status: 'none',
      active: false,
      live: false,
      amountPaise: 9900,
      retryCount: 0,
      retryLimit: 3,
    });
    const pending = buildRidePassAutopayView({
      autopay: {
        autopayId: 'rpa_1',
        status: 'pending_authorization',
        isLive: true,
        provider: 'rides-dev-gateway',
        providerSubscriptionId: 'sub_dev_1',
        amountPaise: 9900,
        authorization: { subscriptionId: 'sub_dev_1' },
      },
      planId: 'wheelhouse_pass_monthly',
      amountPaise: 9900,
      config: autopayConfig,
    });
    expect(pending).toMatchObject({
      status: 'pending_authorization',
      active: false,
      live: true,
      authorization: { subscriptionId: 'sub_dev_1' },
      retryLimit: 3,
    });

    const now = new Date('2026-12-21T07:00:00.000Z');
    expect(computeRidePassAutopayRetryAt(now, 2, 24).toISOString()).toBe('2026-12-23T07:00:00.000Z');
    expect(computeRidePassAutopayRetryAt(now, 9, 24).toISOString()).toBe('2026-12-24T07:00:00.000Z');
    expect(
      computeRidePassAutopayGraceUntil('2026-12-28T07:00:00.000Z', now, 3)?.toISOString(),
    ).toBe('2026-12-31T07:00:00.000Z');
    expect(computeRidePassAutopayGraceUntil('2026-12-28T07:00:00.000Z', now, 0)).toBeUndefined();

    expect(buildRidePassDiscountMath()).toMatchObject({
      funding: 'platform',
      base: 'fare_before_tax',
      pass: { rateBps: 1000, perRideCapPaise: 5000, monthlyCapPaise: 50000 },
      noPass: { rateBps: 500, rideOrdinals: [1, 3, 5], perRideCapPaise: 3000, monthlyCapPaise: 20000 },
    });
  });
});
