import {
  IN_15_MINUTES_OFFSET_MINUTES,
  WEEKDAY_REPEAT_DAYS,
  buildIn15MinSchedulePayload,
  expandRepeatSchedule,
  isFutureScheduledAt,
  isValidRepeatDay,
  nextRepeatOccurrence,
  normalizeRepeatDays,
  quickScheduleAt,
  weekdayLabelForIst,
} from './scheduling.rules';

// Monday 21 Dec 2026 09:00 IST = 03:30Z
const MON_9AM_IST = '2026-12-21T03:30:00.000Z';

describe('scheduled ride / repeat rules (Phase 1)', () => {
  it('validates, dedupes and orders repeatDays', () => {
    expect(isValidRepeatDay('mon')).toBe(true);
    expect(isValidRepeatDay('FRI')).toBe(true);
    expect(isValidRepeatDay('monday')).toBe(false);
    expect(normalizeRepeatDays(['fri', 'mon', 'wed', 'mon'])).toEqual(['mon', 'wed', 'fri']);
    expect(normalizeRepeatDays(WEEKDAY_REPEAT_DAYS)).toEqual(['mon', 'tue', 'wed', 'thu', 'fri']);
    expect(normalizeRepeatDays([])).toEqual([]);
    expect(normalizeRepeatDays('mon')).toBeNull();
    expect(normalizeRepeatDays(['mon', 'funday'])).toBeNull();
  });

  it('expands Mon-Fri repeats across the weekend at the same IST time', () => {
    const occurrences = expandRepeatSchedule({
      scheduledAt: MON_9AM_IST,
      repeatDays: WEEKDAY_REPEAT_DAYS,
      count: 7,
    });
    expect(occurrences).toEqual([
      '2026-12-21T03:30:00.000Z',
      '2026-12-22T03:30:00.000Z',
      '2026-12-23T03:30:00.000Z',
      '2026-12-24T03:30:00.000Z',
      '2026-12-25T03:30:00.000Z',
      '2026-12-28T03:30:00.000Z',
      '2026-12-29T03:30:00.000Z',
    ]);
    // `from` in the middle of the anchor day skips that day's passed occurrence.
    expect(
      expandRepeatSchedule({
        scheduledAt: MON_9AM_IST,
        repeatDays: WEEKDAY_REPEAT_DAYS,
        from: '2026-12-23T04:30:00.000Z', // Wed 10:00 IST (after 09:00)
        count: 3,
      }),
    ).toEqual([
      '2026-12-24T03:30:00.000Z',
      '2026-12-25T03:30:00.000Z',
      '2026-12-28T03:30:00.000Z',
    ]);
    expect(
      nextRepeatOccurrence({
        scheduledAt: MON_9AM_IST,
        repeatDays: WEEKDAY_REPEAT_DAYS,
        from: '2026-12-25T05:00:00.000Z', // Friday after anchor time
      }),
    ).toBe('2026-12-28T03:30:00.000Z');
  });

  it('handles weekend-only repeats, empty/invalid days and custom IST times', () => {
    expect(
      expandRepeatSchedule({
        scheduledAt: MON_9AM_IST,
        repeatDays: ['sat', 'sun'],
        count: 2,
      }),
    ).toEqual(['2026-12-26T03:30:00.000Z', '2026-12-27T03:30:00.000Z']);
    expect(expandRepeatSchedule({ scheduledAt: MON_9AM_IST, repeatDays: [] })).toEqual([]);
    expect(expandRepeatSchedule({ scheduledAt: MON_9AM_IST, repeatDays: ['bad'] })).toEqual([]);
    // 23:15 IST = 17:45Z same day; IST calendar day differs from UTC for late evening.
    expect(
      expandRepeatSchedule({
        scheduledAt: '2026-12-21T17:45:00.000Z',
        repeatDays: ['mon', 'tue'],
        count: 2,
      }),
    ).toEqual(['2026-12-21T17:45:00.000Z', '2026-12-22T17:45:00.000Z']);
    expect(weekdayLabelForIst(MON_9AM_IST)).toBe('mon');
  });

  it('builds the In 15 mins quick-schedule payload and future checks', () => {
    const now = new Date('2026-12-23T04:15:00.000Z');
    expect(IN_15_MINUTES_OFFSET_MINUTES).toBe(15);
    expect(quickScheduleAt(now)).toBe('2026-12-23T04:30:00.000Z');
    const payload = buildIn15MinSchedulePayload({
      now,
      pickup: { lat: 14.011867, lng: 77.602658, label: 'Home' },
      drop: { lat: 14.0315, lng: 77.6012, label: 'Tech Park' },
      vehicleType: 'AUTO',
    });
    expect(payload).toEqual({
      pickup: { lat: 14.011867, lng: 77.602658, label: 'Home' },
      drop: { lat: 14.0315, lng: 77.6012, label: 'Tech Park' },
      vehicleType: 'AUTO',
      scheduledAt: '2026-12-23T04:30:00.000Z',
    });
    expect(isFutureScheduledAt(payload.scheduledAt, now)).toBe(true);
    expect(isFutureScheduledAt(now, now)).toBe(false);
    expect(isFutureScheduledAt('2026-12-23T04:00:00.000Z', now)).toBe(false);
  });
});
