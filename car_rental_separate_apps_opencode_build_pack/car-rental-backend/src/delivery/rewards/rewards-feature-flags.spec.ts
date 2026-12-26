import {
  DEFAULT_REWARDS_FEATURE_FLAGS,
  isCustomerDiscountEnabled,
  isLegacyCashbackReadOnly,
  resolveRewardsFeatureFlags,
} from './rewards-feature-flags';

describe('rewards-feature-flags (v3 cutover safety)', () => {
  it('uses safe defaults before cutover', () => {
    expect(DEFAULT_REWARDS_FEATURE_FLAGS).toEqual({
      customerDiscountEnabled: false,
      legacyCashbackReadOnly: true,
    });
    expect(resolveRewardsFeatureFlags({})).toEqual(DEFAULT_REWARDS_FEATURE_FLAGS);
    expect(isCustomerDiscountEnabled({})).toBe(false);
    expect(isLegacyCashbackReadOnly({})).toBe(true);
  });

  it('parses boolean-like env values and falls back on invalid input', () => {
    expect(
      resolveRewardsFeatureFlags({
        REWARDS_CUSTOMER_DISCOUNT_ENABLED: 'true',
        REWARDS_LEGACY_CASHBACK_READONLY: 'false',
      }),
    ).toEqual({ customerDiscountEnabled: true, legacyCashbackReadOnly: false });

    expect(
      resolveRewardsFeatureFlags({
        REWARDS_CUSTOMER_DISCOUNT_ENABLED: '1',
        REWARDS_LEGACY_CASHBACK_READONLY: '0',
      }),
    ).toEqual({ customerDiscountEnabled: true, legacyCashbackReadOnly: false });

    expect(
      resolveRewardsFeatureFlags({
        REWARDS_CUSTOMER_DISCOUNT_ENABLED: 'maybe',
        REWARDS_LEGACY_CASHBACK_READONLY: '',
      }),
    ).toEqual(DEFAULT_REWARDS_FEATURE_FLAGS);
  });
});
