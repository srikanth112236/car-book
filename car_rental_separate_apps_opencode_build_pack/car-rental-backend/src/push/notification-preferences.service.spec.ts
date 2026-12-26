import { NotificationPreferencesService } from './notification-preferences.service';
import {
  evaluateNotificationDelivery,
  isInQuietHours,
  normalizeNotificationPreferencesPatch,
} from './notification-preferences.rules';
import { createInMemoryModel } from '../rides/rides/ride-test.models';

const NOW = new Date('2026-12-23T04:15:00.000Z'); // Wed 09:45 IST

function buildHarness() {
  const model = createInMemoryModel({
    name: 'notification_preferences',
    unique: [{ fields: ['companyId', 'audience', 'principalId'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const service = new NotificationPreferencesService(model.model, audit as any);
  return { service, model, audit };
}

describe('notification preferences rules + service (P1.4)', () => {
  it('returns defaults for a new user and merges patches with validation', async () => {
    const h = buildHarness();
    const defaults = await h.service.getMine('comp_a', 'captain', 'rider_1');
    expect(defaults.categories.marketing.push).toBe(false);
    expect(defaults.categories.rewards.push).toBe(true);
    expect(defaults.quietHours.enabled).toBe(false);
    expect(defaults).toMatchObject({
      commuteReminders: true,
      offersAndSavings: true,
      milestoneAlerts: true,
    });

    const patched = await h.service.patchMine(
      'comp_a',
      'captain',
      'rider_1',
      {
        categories: { rewards: { push: false } },
        quietHours: { enabled: true, start: '22:00', end: '07:00' },
      },
      { now: NOW },
    );
    expect(patched.categories.rewards).toEqual({ push: false, inApp: true });
    expect(patched.categories.offers.push).toBe(true);
    expect(patched.quietHours).toEqual({ enabled: true, start: '22:00', end: '07:00' });
    expect(
      h.audit.write.mock.calls.some((call: any[]) => call[0]?.action === 'notification.preferences_changed'),
    ).toBe(true);

    expect(() =>
      normalizeNotificationPreferencesPatch({ categories: { bogus: { push: true } } }),
    ).toThrow();
    expect(() =>
      normalizeNotificationPreferencesPatch({ categories: { rewards: { email: true } } }),
    ).toThrow();
    expect(() =>
      normalizeNotificationPreferencesPatch({ quietHours: { start: '25:00' } }),
    ).toThrow();
    expect(() =>
      normalizeNotificationPreferencesPatch({ commuteReminders: 'yes' }),
    ).toThrow();
    expect(() =>
      normalizeNotificationPreferencesPatch({ topics: { unknownTopic: true } }),
    ).toThrow();
  });

  it('persists engagement topic toggles via top-level or topics alias patch', async () => {
    const h = buildHarness();
    const defaults = await h.service.getMine('comp_a', 'customer', 'cust_topics');
    expect(defaults).toMatchObject({
      commuteReminders: true,
      offersAndSavings: true,
      milestoneAlerts: true,
    });

    const patched = await h.service.patchMine(
      'comp_a',
      'customer',
      'cust_topics',
      {
        commuteReminders: false,
        topics: { offersAndSavings: false },
      },
      { now: NOW },
    );
    expect(patched).toMatchObject({
      commuteReminders: false,
      offersAndSavings: false,
      milestoneAlerts: true,
      audience: 'customer',
      principalId: 'cust_topics',
    });
    const stored = await h.service.getMine('comp_a', 'customer', 'cust_topics');
    expect(stored).toMatchObject({
      commuteReminders: false,
      offersAndSavings: false,
      milestoneAlerts: true,
    });
    // Legacy category patch remains compatible and does not reset topic switches.
    const legacy = await h.service.patchMine(
      'comp_a',
      'customer',
      'cust_topics',
      { categories: { rewards: { push: false } } },
      { now: NOW },
    );
    expect(legacy.categories.rewards.push).toBe(false);
    expect(legacy.commuteReminders).toBe(false);
    expect(legacy.offersAndSavings).toBe(false);
    expect(legacy.milestoneAlerts).toBe(true);

    // Alias-only patch still works.
    const alias = await h.service.patchMine(
      'comp_a',
      'captain',
      'rider_topics',
      { topics: { milestoneAlerts: false } },
      { now: NOW },
    );
    expect(alias).toMatchObject({
      commuteReminders: true,
      offersAndSavings: true,
      milestoneAlerts: false,
    });
  });

  it('computes IST quiet hours including overnight wrap', () => {
    const quiet = { enabled: true, start: '22:00', end: '07:00' };
    expect(isInQuietHours(quiet, new Date('2026-12-23T17:00:00.000Z'))).toBe(true); // 22:30 IST
    expect(isInQuietHours(quiet, new Date('2026-12-23T01:00:00.000Z'))).toBe(true); // 06:30 IST
    expect(isInQuietHours(quiet, new Date('2026-12-23T04:15:00.000Z'))).toBe(false); // 09:45 IST
    expect(isInQuietHours({ ...quiet, enabled: false }, new Date('2026-12-23T17:00:00.000Z'))).toBe(false);
    expect(isInQuietHours({ enabled: true, start: '13:00', end: '15:00' }, new Date('2026-12-23T08:00:00.000Z'))).toBe(true); // 13:30 IST
  });

  it('gates muted categories and quiet hours, but critical rides/offers bypass quiet hours', async () => {
    const prefs = normalizeNotificationPreferencesPatch({
      categories: { rewards: { push: false } },
      quietHours: { enabled: true, start: '22:00', end: '07:00' },
    });
    const quietNow = new Date('2026-12-23T17:30:00.000Z'); // 23:00 IST
    expect(evaluateNotificationDelivery({ preferences: prefs, event: 'savings.discount_applied', now: quietNow })).toMatchObject({
      allowed: false,
      category: 'rewards',
      reason: 'category_push_disabled',
    });
    expect(evaluateNotificationDelivery({ preferences: prefs, event: 'payout.credited', now: quietNow })).toMatchObject({
      allowed: false,
      category: 'payouts',
      reason: 'quiet_hours',
    });
    expect(evaluateNotificationDelivery({ preferences: prefs, event: 'ride.state_changed', now: quietNow })).toMatchObject({
      allowed: true,
      category: 'rides',
    });
    expect(evaluateNotificationDelivery({ preferences: prefs, event: 'offer.received', now: quietNow })).toMatchObject({
      allowed: true,
      category: 'offers',
    });
    // In-app channel is unaffected by quiet hours.
    expect(
      evaluateNotificationDelivery({ preferences: prefs, event: 'payout.credited', now: quietNow, channel: 'inApp' }),
    ).toMatchObject({ allowed: true });

    const h = buildHarness();
    await h.service.patchMine(
      'comp_a',
      'customer',
      'cust_1',
      { categories: { marketing: { push: true } } },
      { now: NOW },
    );
    const decision = await h.service.evaluateDelivery({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_1',
      event: 'marketing.promo',
      now: NOW,
    });
    expect(decision.allowed).toBe(true);
  });

  it('stores purpose-level consent withdrawal flags, mutes mapped notification categories and supports grant/erase', async () => {
    const h = buildHarness();
    const before = await h.service.getMine('comp_a', 'captain', 'rider_1');
    expect(before.purposeConsents).toEqual({});

    const withdrawnAt = new Date(NOW.getTime() + 1000);
    const withdrawn = await h.service.withdrawPurposes(
      'comp_a',
      'captain',
      'rider_1',
      ['offers_and_savings', 'milestone_alerts', 'payout_bank_check'],
      { now: withdrawnAt, actorId: 'rider_1' },
    );
    expect(withdrawn.purposeConsents).toMatchObject({
      offers_and_savings: { granted: false, withdrawnAt: withdrawnAt.toISOString() },
      milestone_alerts: { granted: false, withdrawnAt: withdrawnAt.toISOString() },
      payout_bank_check: { granted: false, withdrawnAt: withdrawnAt.toISOString() },
    });
    expect(withdrawn.categories.offers).toEqual({ push: false, inApp: false });
    expect(withdrawn.categories.marketing).toEqual({ push: false, inApp: false });
    expect(withdrawn.categories.rewards).toEqual({ push: false, inApp: false });
    expect(withdrawn.categories.rides).toEqual({ push: true, inApp: true });
    expect(withdrawn).toMatchObject({
      offersAndSavings: false,
      milestoneAlerts: false,
      commuteReminders: true,
    });

    const stored = await h.service.getMine('comp_a', 'captain', 'rider_1');
    expect(stored.purposeConsents?.offers_and_savings).toEqual({
      granted: false,
      withdrawnAt: withdrawnAt.toISOString(),
    });
    expect(stored).toMatchObject({
      offersAndSavings: false,
      milestoneAlerts: false,
      commuteReminders: true,
    });
    const delivery = await h.service.evaluateDelivery({
      companyId: 'comp_a',
      audience: 'captain',
      principalId: 'rider_1',
      event: 'offer.received',
      now: NOW,
    });
    expect(delivery).toMatchObject({ allowed: false, category: 'offers' });

    const granted = await h.service.grantPurpose(
      'comp_a',
      'captain',
      'rider_1',
      'milestone_alerts',
      { now: NOW },
    );
    expect(granted.purposeConsents?.milestone_alerts).toEqual({ granted: true });

    const erased = await h.service.eraseMine('comp_a', 'captain', 'rider_1');
    expect(erased.erased).toBe(1);
    expect((await h.service.getMine('comp_a', 'captain', 'rider_1')).purposeConsents).toEqual({});
  });
});
