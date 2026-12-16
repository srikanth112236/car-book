import {
  KNOWN_FEATURE_KEYS,
  RECOMMENDED,
  SUBSCRIPTION_FEATURES,
  SUBSCRIPTION_LIMITS,
  canonicalLimitOverrideKey,
  findLimitByUsageKey,
  getFeatureCataloguePayload,
  resolveLimitOverride,
} from './feature-catalogue';

describe('single feature catalogue', () => {
  it('has unique, complete feature keys and labels', () => {
    const keys = SUBSCRIPTION_FEATURES.map((feature) => feature.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const feature of SUBSCRIPTION_FEATURES) {
      expect(feature.label.trim().length).toBeGreaterThan(0);
      expect(feature.description.trim().length).toBeGreaterThan(0);
      expect(KNOWN_FEATURE_KEYS.has(feature.key)).toBe(true);
    }
    expect(SUBSCRIPTION_FEATURES.some((feature) => feature.key === 'rewards')).toBe(true);
    expect(SUBSCRIPTION_FEATURES.some((feature) => feature.key === 'referrals')).toBe(true);
  });

  it('has unique limit keys and a unique override/usage mapping', () => {
    const keys = SUBSCRIPTION_LIMITS.map((limit) => limit.key);
    expect(new Set(keys).size).toBe(keys.length);
    const overrideKeys = SUBSCRIPTION_LIMITS.map((limit) => limit.overrideKey).filter(Boolean) as string[];
    expect(new Set(overrideKeys).size).toBe(overrideKeys.length);
    const usageKeys = SUBSCRIPTION_LIMITS.map((limit) => limit.usageKey).filter(Boolean) as string[];
    expect(new Set(usageKeys).size).toBe(usageKeys.length);
  });

  it('resolves override keys from either plan column key or quota override key', () => {
    expect(canonicalLimitOverrideKey('maxVehicles')).toBe('vehicles');
    expect(canonicalLimitOverrideKey('vehicles')).toBe('vehicles');
    expect(canonicalLimitOverrideKey('maxBookingsPerMonth')).toBe('bookingsPerMonth');
    expect(canonicalLimitOverrideKey('maxLocations')).toBe('branches');
    expect(canonicalLimitOverrideKey('monthlyRevenueINR')).toBe('monthlyRevenueINR');
    expect(canonicalLimitOverrideKey('nope')).toBeNull();

    const vehicles = findLimitByUsageKey('vehicle');
    expect(vehicles?.key).toBe('maxVehicles');
    expect(resolveLimitOverride({ vehicles: 7 }, vehicles!)).toBe(7);
    expect(resolveLimitOverride({ maxVehicles: 9 }, vehicles!)).toBe(9);
    expect(resolveLimitOverride({ vehicles: 7, maxVehicles: 9 }, vehicles!)).toBe(7);
    expect(resolveLimitOverride({ vehicles: 0 }, vehicles!)).toBe(0);
    expect(resolveLimitOverride({}, vehicles!)).toBeUndefined();
    expect(resolveLimitOverride({ vehicles: -1 }, vehicles!)).toBeUndefined();
  });

  it('keeps every recommended tier aligned with the catalogue keys', () => {
    for (const [code, tier] of Object.entries(RECOMMENDED)) {
      for (const featureKey of Object.keys(tier.features)) {
        expect({ code, featureKey, known: KNOWN_FEATURE_KEYS.has(featureKey) }).toEqual({
          code,
          featureKey,
          known: true,
        });
      }
      for (const limit of SUBSCRIPTION_LIMITS) {
        expect({ code, limit: limit.key, present: typeof tier.limits[limit.key] }).toEqual({
          code,
          limit: limit.key,
          present: 'number',
        });
      }
    }
  });

  it('serves a client-safe payload without the recommended map', () => {
    const payload = getFeatureCataloguePayload();
    expect(payload.version).toBeGreaterThanOrEqual(1);
    expect(payload.features.length).toBe(SUBSCRIPTION_FEATURES.length);
    expect(payload.limits.length).toBe(SUBSCRIPTION_LIMITS.length);
    expect((payload as any).recommended).toBeUndefined();
    payload.features[0].label = 'mutated';
    expect(SUBSCRIPTION_FEATURES[0].label).not.toBe('mutated');
  });
});
