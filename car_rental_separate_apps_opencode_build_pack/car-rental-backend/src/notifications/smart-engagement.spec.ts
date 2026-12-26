import { pickSmartCopy, SMART_COPY_POOL } from './smart-copy-pool';
import {
  evaluateSmartPushEligibility,
  isInsideQuietHours,
} from './smart-engagement.rules';

describe('smart-engagement (Phase 3)', () => {
  const baseNow = new Date('2026-12-26T12:00:00.000Z');

  it('allows eligible smart push outside quiet hours and within caps', () => {
    const res = evaluateSmartPushEligibility({
      now: baseNow,
      localMinutesOfDay: 14 * 60, // 2:00 PM
      optedIn: true,
      inActiveRide: false,
      smartPushesSentToday: 0,
      lastSmartPushAt: null,
      consecutiveIgnores: 0,
    });
    expect(res).toEqual({ allowed: true });
  });

  it('blocks opted-out, active-ride, quiet-hours, daily-cap, cooldown, and fatigue', () => {
    expect(
      evaluateSmartPushEligibility({
        now: baseNow,
        localMinutesOfDay: 14 * 60,
        optedIn: false,
        inActiveRide: false,
        smartPushesSentToday: 0,
        consecutiveIgnores: 0,
      }),
    ).toEqual({ allowed: false, reason: 'opted_out' });

    expect(
      evaluateSmartPushEligibility({
        now: baseNow,
        localMinutesOfDay: 14 * 60,
        optedIn: true,
        inActiveRide: true,
        smartPushesSentToday: 0,
        consecutiveIgnores: 0,
      }),
    ).toEqual({ allowed: false, reason: 'active_ride' });

    expect(isInsideQuietHours(23 * 60, '22:00', '07:00')).toBe(true);
    expect(isInsideQuietHours(6 * 60 + 30, '22:00', '07:00')).toBe(true);
    expect(isInsideQuietHours(10 * 60, '22:00', '07:00')).toBe(false);

    expect(
      evaluateSmartPushEligibility({
        now: baseNow,
        localMinutesOfDay: 14 * 60,
        optedIn: true,
        inActiveRide: false,
        smartPushesSentToday: 2,
        consecutiveIgnores: 0,
      }),
    ).toEqual({ allowed: false, reason: 'daily_cap' });

    expect(
      evaluateSmartPushEligibility({
        now: baseNow,
        localMinutesOfDay: 14 * 60,
        optedIn: true,
        inActiveRide: false,
        smartPushesSentToday: 1,
        lastSmartPushAt: new Date(baseNow.getTime() - 60 * 60 * 1000), // 1h ago
        consecutiveIgnores: 0,
      }),
    ).toEqual({ allowed: false, reason: 'cooldown' });

    expect(
      evaluateSmartPushEligibility({
        now: baseNow,
        localMinutesOfDay: 14 * 60,
        optedIn: true,
        inActiveRide: false,
        smartPushesSentToday: 0,
        consecutiveIgnores: 3,
        lastIgnoredAt: new Date(baseNow.getTime() - 2 * 24 * 3600 * 1000), // 2d ago
      }),
    ).toEqual({ allowed: false, reason: 'fatigue_backoff' });
  });

  it('rotates playful copy without repeating recent IDs and interpolates vars', () => {
    const first = pickSmartCopy('customer.habit_route', [], {
      destination: 'Office',
      eta: 3,
    });
    expect(first.id).toBe('ch_1');
    expect(first.title).toContain('Office');
    expect(first.body).toContain('3');

    const second = pickSmartCopy('customer.habit_route', [first.id], {
      destination: 'Office',
      eta: 4,
    });
    expect(second.id).not.toBe(first.id);
    expect(SMART_COPY_POOL['pilot.bonus_progress'].length).toBeGreaterThan(0);
  });
});
