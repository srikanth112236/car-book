import { describe, expect, it } from 'vitest';
import { normalizeTrialConfig } from './useTrialConfig';

describe('normalizeTrialConfig', () => {
  it('falls back to the safe defaults for missing values', () => {
    expect(normalizeTrialConfig(undefined)).toEqual({ trialDurationDays: 7, trialFeeAmountINR: 11 });
    expect(normalizeTrialConfig({})).toEqual({ trialDurationDays: 7, trialFeeAmountINR: 11 });
  });

  it('keeps server values, including a zero fee', () => {
    expect(normalizeTrialConfig({ trialDurationDays: 14, trialFeeAmountINR: 0 })).toEqual({
      trialDurationDays: 14,
      trialFeeAmountINR: 0,
    });
  });

  it('coerces numeric strings and rejects an invalid duration', () => {
    expect(normalizeTrialConfig({ trialDurationDays: '21' as any, trialFeeAmountINR: '99' as any })).toEqual({
      trialDurationDays: 21,
      trialFeeAmountINR: 99,
    });
    expect(normalizeTrialConfig({ trialDurationDays: 0 }).trialDurationDays).toBe(7);
  });
});
