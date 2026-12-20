import { describe, expect, it } from 'vitest';
import {
  BOOKING_TIMEZONE_OFFSET,
  DEFAULT_BOOKING_BUFFER_MINUTES,
  MAX_BOOKING_BUFFER_MINUTES,
  bufferNote,
  combineDateAndTime,
  normalizeBufferMinutes,
  resolveSearchWindow,
} from './booking-window';

describe('booking window helpers (Chunk 1.6)', () => {
  it('combines date + time as IST timestamps and leaves date-only legacy values untouched', () => {
    expect(combineDateAndTime('2027-02-10', '09:30')).toBe('2027-02-10T09:30:00+05:30');
    expect(BOOKING_TIMEZONE_OFFSET).toBe('+05:30');
    expect(combineDateAndTime('2027-02-10', '23:59')).toBe('2027-02-10T23:59:00+05:30');
    expect(combineDateAndTime('2027-02-10')).toBe('2027-02-10');
    expect(combineDateAndTime('2027-02-10', '25:99')).toBe('2027-02-10');
    expect(combineDateAndTime(undefined, '09:30')).toBeUndefined();
  });

  it('resolves valid same-day and multi-day timestamp windows', () => {
    expect(resolveSearchWindow({ fromDate: '2027-02-10', toDate: '2027-02-10', fromTime: '09:30', toTime: '12:30' })).toEqual({
      from: '2027-02-10T09:30:00+05:30',
      to: '2027-02-10T12:30:00+05:30',
    });
    expect(resolveSearchWindow({ fromDate: '2027-02-10', toDate: '2027-02-12', fromTime: '18:00', toTime: '09:00' })).toEqual({
      from: '2027-02-10T18:00:00+05:30',
      to: '2027-02-12T09:00:00+05:30',
    });
    // Legacy date-only links stay date-only (no timezone suffix, same-day allowed by legacy rule).
    expect(resolveSearchWindow({ fromDate: '2027-02-10', toDate: '2027-02-12' })).toEqual({
      from: '2027-02-10',
      to: '2027-02-12',
    });
    expect(resolveSearchWindow({ fromDate: '2027-02-10', toDate: '2027-02-10' })).toEqual({
      from: '2027-02-10',
      to: '2027-02-10',
    });
    expect(resolveSearchWindow({ fromDate: '2027-02-10' })).toEqual({ from: '2027-02-10', to: undefined });
  });

  it('marks non-increasing timestamps as invalid and omits from/to', () => {
    const backwards = resolveSearchWindow({ fromDate: '2027-02-10', toDate: '2027-02-10', fromTime: '18:00', toTime: '09:30' });
    expect(backwards.from).toBeUndefined();
    expect(backwards.to).toBeUndefined();
    expect(backwards.invalid).toMatch(/Return must be after pickup time/);

    const equal = resolveSearchWindow({ fromDate: '2027-02-10', toDate: '2027-02-10', fromTime: '10:00', toTime: '10:00' });
    expect(equal.invalid).toMatch(/Return must be after pickup/);

    // Pickup time on a same-day window without a return time would end at midnight -> invalid.
    const missingReturnTime = resolveSearchWindow({ fromDate: '2027-02-10', toDate: '2027-02-10', fromTime: '10:00' });
    expect(missingReturnTime.invalid).toBeTruthy();
  });

  it('normalizes buffer minutes and builds a readable disclosure note', () => {
    expect(normalizeBufferMinutes(undefined)).toBe(DEFAULT_BOOKING_BUFFER_MINUTES);
    expect(normalizeBufferMinutes(45)).toBe(45);
    expect(normalizeBufferMinutes('30')).toBe(30);
    expect(normalizeBufferMinutes(-5)).toBe(DEFAULT_BOOKING_BUFFER_MINUTES);
    expect(normalizeBufferMinutes(999)).toBe(MAX_BOOKING_BUFFER_MINUTES);
    expect(bufferNote(60)).toContain('60-min turnaround buffer');
    expect(bufferNote(undefined)).toContain('60-min turnaround buffer');
    expect(bufferNote(15)).toContain('15-min turnaround buffer');
  });
});
