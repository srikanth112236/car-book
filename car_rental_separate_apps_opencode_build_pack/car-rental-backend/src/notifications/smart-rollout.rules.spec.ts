import {
  evaluateSmartRollout,
  evaluateSmartTriggerHealth,
} from './smart-rollout.rules';

describe('smart-rollout.rules (Phase 6)', () => {
  it('assigns deterministic rollout buckets and always allows internal testers', () => {
    const a = evaluateSmartRollout({
      userId: 'user_123',
      topic: 'customer.habit_route',
      rolloutPct: 100,
      enabled: true,
    });
    const b = evaluateSmartRollout({
      userId: 'user_123',
      topic: 'customer.habit_route',
      rolloutPct: 100,
      enabled: true,
    });
    expect(a).toEqual(b);
    expect(a.eligible).toBe(true);

    const tester = evaluateSmartRollout({
      userId: 'qa_1',
      topic: 'pilot.zone_busy',
      rolloutPct: 0,
      enabled: true,
      isInternalTester: true,
    });
    expect(tester.eligible).toBe(true);
    expect(tester.variant).toBe('treatment');

    const off = evaluateSmartRollout({
      userId: 'qa_1',
      topic: 'pilot.zone_busy',
      rolloutPct: 100,
      enabled: false,
    });
    expect(off.eligible).toBe(false);
  });

  it('computes rates and recommends pause when opt-out rate reaches 2%', () => {
    const healthy = evaluateSmartTriggerHealth({
      delivered: 100,
      opened: 34,
      actionTapped: 18,
      dismissed: 20,
      converted: 9,
      optedOut: 0,
    });
    expect(healthy.status).toBe('healthy');
    expect(healthy.openRate).toBe(34);
    expect(healthy.conversionRate).toBe(9);

    const bad = evaluateSmartTriggerHealth({
      delivered: 100,
      opened: 8,
      actionTapped: 2,
      dismissed: 50,
      converted: 0,
      optedOut: 3,
    });
    expect(bad.status).toBe('pause_recommended');
    expect(bad.optOutRate).toBe(3);
  });
});
