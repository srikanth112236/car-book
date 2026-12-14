import { describe, expect, it } from 'vitest';
import { fmtDate, fmtDateTime, inr } from './format';

describe('format helpers', () => {
  it('formats INR amounts with Indian digit grouping', () => {
    expect(inr(1234567)).toContain('12,34,567');
  });

  it('treats null/undefined amounts as zero', () => {
    expect(inr(undefined)).toContain('0');
    expect(inr(null)).toContain('0');
  });

  it('returns a placeholder for missing dates', () => {
    expect(fmtDate(undefined)).toBe('—');
    expect(fmtDateTime('')).toBe('—');
  });

  it('formats valid dates without throwing', () => {
    expect(fmtDate('2026-11-06T10:00:00.000Z')).not.toBe('—');
    expect(fmtDateTime('2026-11-06T10:00:00.000Z')).not.toBe('—');
  });
});
