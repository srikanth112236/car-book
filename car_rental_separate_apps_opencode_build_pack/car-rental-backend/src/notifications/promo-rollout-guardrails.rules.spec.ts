import {
  enforcePromoChannel,
  evaluatePromoHealth,
  isInPromoHoldout,
} from './promo-rollout-guardrails.rules';

describe('promo-rollout-guardrails.rules', () => {
  it('rewrites reserved critical channels to promos_v3', () => {
    expect(enforcePromoChannel('sos_critical_v3')).toBe('promos_v3');
    expect(enforcePromoChannel('ride_alerts_v3')).toBe('promos_v3');
    expect(enforcePromoChannel('promos_v3')).toBe('promos_v3');
    expect(enforcePromoChannel('system_v3')).toBe('system_v3');
  });

  it('assigns deterministic holdout buckets', () => {
    const first = isInPromoHoldout('user_abc_123', 10);
    expect(isInPromoHoldout('user_abc_123', 10)).toBe(first);
    expect(isInPromoHoldout('user_abc_123', 0)).toBe(false);
    expect(isInPromoHoldout('user_abc_123', 100)).toBe(true);
    let inHoldout = 0;
    for (let i = 0; i < 500; i += 1) {
      if (isInPromoHoldout(`u_${i}`, 10)) inHoldout += 1;
    }
    expect(inHoldout).toBeGreaterThan(20);
    expect(inHoldout).toBeLessThan(90);
  });

  it('flags pause_or_slow when optOutRate exceeds 1.5%', () => {
    expect(evaluatePromoHealth({ sent: 1000, opened: 220, optedOut: 10 })).toEqual({
      openRate: 0.22,
      optOutRate: 0.01,
      healthy: true,
      action: 'ok',
    });
    expect(evaluatePromoHealth({ sent: 1000, opened: 100, optedOut: 20 })).toEqual({
      openRate: 0.1,
      optOutRate: 0.02,
      healthy: false,
      action: 'pause_or_slow',
    });
  });
});
