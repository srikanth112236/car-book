import { evaluateCancellation, normalizeCancellationPolicy, DEFAULT_CANCELLATION_POLICY } from './cancellation-policy';

const now = new Date('2026-12-17T10:00:00Z');

describe('marketplace cancellation policy', () => {
  it('falls back to the default policy and validates windows', () => {
    expect(normalizeCancellationPolicy(null)).toEqual(DEFAULT_CANCELLATION_POLICY);
    expect(() => normalizeCancellationPolicy({ freeHours: 12, partialHours: 24 })).toThrow('partialHours <= freeHours');
    expect(() => normalizeCancellationPolicy({ partialPct: 150 })).toThrow('partialPct');
  });

  it('refunds 100% outside the free window', () => {
    const result = evaluateCancellation({ freeHours: 48, partialHours: 24, partialPct: 50 }, '2026-12-20T10:00:00Z', now, 7080);
    expect(result.tier).toBe('free');
    expect(result.refundPct).toBe(100);
    expect(result.refundAmount).toBe(7080);
    expect(result.retainedAmount).toBe(0);
  });

  it('refunds the partial percentage inside the partial window', () => {
    const result = evaluateCancellation({ freeHours: 48, partialHours: 24, partialPct: 60 }, '2026-12-18T10:00:00Z', now, 5000);
    expect(result.tier).toBe('partial');
    expect(result.refundAmount).toBe(3000);
    expect(result.retainedAmount).toBe(2000);
    expect(result.hoursBefore).toBe(48 - 24);
  });

  it('retains everything inside the late window', () => {
    const result = evaluateCancellation({ freeHours: 48, partialHours: 24, partialPct: 50 }, '2026-12-17T18:00:00Z', now, 4000);
    expect(result.tier).toBe('none');
    expect(result.refundAmount).toBe(0);
    expect(result.retainedAmount).toBe(4000);
  });

  it('treats a missing pickup time as the late tier and never returns a negative amount', () => {
    const result = evaluateCancellation(undefined, 'not-a-date', now, -100);
    expect(result.tier).toBe('none');
    expect(result.refundAmount).toBe(0);
    expect(result.retainedAmount).toBe(0);
  });
});
