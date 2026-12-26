import {
  computeFatigueScore,
  computeFunnelMetrics,
  evaluateBudgetAndMuteGuard,
} from './budget-fatigue-guard.rules';
import { decideWaterfallChannel } from './channel-waterfall.rules';
import { evaluateContextualMicroTriggers } from './contextual-micro-triggers.rules';
import { createBanditArm, selectBanditArm } from './engagement-bandit.rules';
import { classifyLifecycleSegment } from './lifecycle-segmenter.rules';
import { computeBestSendHour, createEmptyHistogram, recordStoEvent } from './send-time-optimizer.rules';

describe('budget-fatigue-guard.rules & full R1-R7 pipeline (Phase R7)', () => {
  it('routes muted users to inbox, suppresses high fatigue, and caps weekly budget', () => {
    expect(
      evaluateBudgetAndMuteGuard({
        ignoredLast7Days: 1,
        dismissedLast7Days: 0,
        appNotificationsMuted: false,
        promoChannelMuted: true,
        requestedIncentiveRs: 25,
        weeklyPromoSpentRs: 50,
        weeklyBudgetCapRs: 100,
        userLtvRs: 1000,
      }).action,
    ).toBe('route_in_app_inbox');

    const fatigued = evaluateBudgetAndMuteGuard({
      ignoredLast7Days: 5,
      dismissedLast7Days: 2,
      appNotificationsMuted: false,
      promoChannelMuted: false,
      requestedIncentiveRs: 50,
      weeklyPromoSpentRs: 0,
      weeklyBudgetCapRs: 100,
      userLtvRs: 500,
    });
    expect(computeFatigueScore({
      ignoredLast7Days: 5,
      dismissedLast7Days: 2,
      appNotificationsMuted: false,
      promoChannelMuted: false,
    })).toBe(80);
    expect(fatigued.action).toBe('suppress');

    const capped = evaluateBudgetAndMuteGuard({
      ignoredLast7Days: 0,
      dismissedLast7Days: 0,
      appNotificationsMuted: false,
      promoChannelMuted: false,
      requestedIncentiveRs: 40,
      weeklyPromoSpentRs: 80,
      weeklyBudgetCapRs: 100,
      userLtvRs: 1200,
    });
    expect(capped.action).toBe('send_push');
    expect(capped.allowedIncentiveRs).toBe(20);
    expect(capped.reason).toBe('incentive_capped');

    const vipBypass = evaluateBudgetAndMuteGuard({
      ignoredLast7Days: 0,
      dismissedLast7Days: 0,
      appNotificationsMuted: false,
      promoChannelMuted: false,
      requestedIncentiveRs: 50,
      weeklyPromoSpentRs: 90,
      weeklyBudgetCapRs: 100,
      userLtvRs: 8000,
    });
    expect(vipBypass.allowedIncentiveRs).toBe(50);
    expect(vipBypass.reason).toBe('high_ltv_budget_bypass');
  });

  it('computes superadmin funnel metrics and net ROI', () => {
    const report = computeFunnelMetrics({
      eligible: 1000,
      sent: 800,
      delivered: 760,
      opened: 228,
      booked: 76,
      revenueRs: 19000,
      promoCostRs: 1900,
    });
    expect(report.deliveryRate).toBe(95);
    expect(report.openRate).toBe(30);
    expect(report.bookingRate).toBe(10);
    expect(report.netRoiRs).toBe(17100);
    expect(report.roiPct).toBe(900);
  });

  it('runs full R1 -> R2 -> R3 -> R5 -> R6 -> R7 pipeline end-to-end', () => {
    // R1: STO
    let hist = createEmptyHistogram();
    for (let i = 0; i < 6; i++) hist = recordStoEvent(hist, 18, 'book');
    const sto = computeBestSendHour(hist);
    expect(sto.bestHour).toBe(18);

    // R2: Lifecycle
    const life = classifyLifecycleSegment({
      audience: 'customer',
      accountAgeDays: 90,
      daysSinceLastActivity: 15,
      tripsLast30Days: 2,
      valueLast30Days: 600,
    });
    expect(life.segment).toBe('at_risk');

    // R3: Micro-trigger
    const triggers = evaluateContextualMicroTriggers({
      userId: 'u_e2e',
      dayOfWeek: 5,
      dayOfMonth: 10,
      localMinutesOfDay: sto.bestHour * 60,
      priceSensitive: true,
      fareDropOff: { destination: 'Airport', checksCount: 2, minutesSinceLastCheck: 15 },
    });
    expect(triggers.length).toBeGreaterThan(0);
    const chosenTrigger = triggers.find((t) => t.trigger === 'dropoff_recovery')!;

    // R5: Bandit arm selection
    const arm = selectBanditArm([
      createBanditArm({
        armId: 'arm_1',
        copyId: 'ci_1',
        style: 'big_text',
        sound: 'kwiqdo_chime',
        incentiveRs: chosenTrigger.incentiveRs,
      }),
    ]);
    expect(arm).not.toBeNull();

    // R7: Budget & fatigue guard
    const guard = evaluateBudgetAndMuteGuard({
      ignoredLast7Days: 0,
      dismissedLast7Days: 0,
      appNotificationsMuted: false,
      promoChannelMuted: false,
      requestedIncentiveRs: arm!.incentiveRs,
      weeklyPromoSpentRs: 0,
      weeklyBudgetCapRs: life.policy.maxWeeklyIncentiveRs,
      userLtvRs: 2500,
    });
    expect(guard.action).toBe('send_push');

    // R6: Channel waterfall
    const wf = decideWaterfallChannel({
      eventKey: 'discount.reminder',
      priority: 'promo',
      acknowledged: false,
      appForeground: false,
      socketConnected: false,
      pushEnabled: true,
      promoChannelMuted: false,
      nowMs: Date.now(),
      whatsappOptedIn: true,
      smsAvailable: true,
      ivrAvailable: false,
      fallbackAlreadySent: false,
    });
    expect(wf.channel).toBe('notifee_push');
  });
});
