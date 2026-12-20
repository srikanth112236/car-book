import { describe, expect, it } from 'vitest';
import { TRUST_FLAG_LABELS, TRUST_READINESS_OPTIONS, trustFlagLabel } from './trust-readiness';

describe('trust/readiness labels (Chunk 1.7)', () => {
  it('exposes all five readiness filter options with plan labels', () => {
    expect(TRUST_READINESS_OPTIONS.map((option) => option.key)).toEqual([
      'rcVerified',
      'zeroDeposit',
      'freeCancellation',
      'liveGps',
      'instantBook',
    ]);
    expect(TRUST_READINESS_OPTIONS.map((option) => option.label)).toEqual([
      'RC/Insurance Verified',
      'Zero Deposit',
      'Free Cancellation',
      'Live GPS Tracked',
      'Instant Book',
    ]);
    for (const option of TRUST_READINESS_OPTIONS) {
      expect(option.hint.length).toBeGreaterThan(5);
    }
  });

  it('maps backend readiness flag codes and falls back to raw codes', () => {
    expect(trustFlagLabel('rc_insurance_verified')).toBe('RC/Insurance Verified');
    expect(trustFlagLabel('zero_deposit')).toBe('Zero Deposit');
    expect(trustFlagLabel('free_cancellation')).toBe('Free Cancellation');
    expect(trustFlagLabel('live_gps_tracked')).toBe('Live GPS Tracked');
    expect(trustFlagLabel('instant_book')).toBe('Instant Book');
    expect(trustFlagLabel('verified_seller')).toBe('Verified seller');
    expect(trustFlagLabel('custom_code')).toBe('custom_code');
    expect(Object.keys(TRUST_FLAG_LABELS).length).toBeGreaterThanOrEqual(9);
  });
});
