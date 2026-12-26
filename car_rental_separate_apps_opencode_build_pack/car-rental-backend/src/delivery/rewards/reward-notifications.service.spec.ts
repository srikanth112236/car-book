import { RewardNotificationsService } from './reward-notifications.service';
import { RewardFakeModel } from './rewards-test.models';

function buildHarness(pushResult: Record<string, any> = { sent: 1, failed: 0, devices: 1 }) {
  const logs = new RewardFakeModel([], {
    uniqueIndexes: [
      {
        name: 'ux_reward_notification_logs_dedupe',
        fields: ['companyId', 'audience', 'subjectId', 'eventType', 'dedupeKey'],
      },
    ],
  });
  const push = {
    sendToCaptain: jest.fn(async () => pushResult),
    sendToCustomer: jest.fn(async () => pushResult),
  };
  const metrics = { inc: jest.fn(() => 0) };
  const service = new RewardNotificationsService(logs as any, push as any, metrics as any);
  return { service, logs, push, metrics };
}

describe('RewardNotificationsService (deduped push)', () => {
  it('sends once per dedupe key and skips replay', async () => {
    const h = buildHarness();
    const first = await h.service.sendOnce({
      companyId: 'comp_a',
      audience: 'captain',
      subjectId: 'rider_1',
      eventType: 'milestone.progress_nudge',
      dedupeKey: 'WEEKLY_100_TRIPS:2026-W52:80',
      title: '80% complete: 100 trips in a week',
      body: '20 more trips to unlock Rs 200!',
      deepLink: 'wheelhouse-captain://rewards',
      data: { ruleCode: 'WEEKLY_100_TRIPS' },
      now: new Date('2026-12-22T06:00:00.000Z'),
    });
    expect(first).toMatchObject({ sent: true, deduped: false, devices: 1 });
    expect(h.push.sendToCaptain).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        riderId: 'rider_1',
        event: 'milestone.progress_nudge',
        notificationId: 'milestone.progress_nudge:WEEKLY_100_TRIPS:2026-W52:80',
        deepLink: 'wheelhouse-captain://rewards',
      }),
    );

    const second = await h.service.sendOnce({
      companyId: 'comp_a',
      audience: 'captain',
      subjectId: 'rider_1',
      eventType: 'milestone.progress_nudge',
      dedupeKey: 'WEEKLY_100_TRIPS:2026-W52:80',
      title: 'dup',
      now: new Date('2026-12-22T06:00:00.000Z'),
    });
    expect(second).toMatchObject({ sent: false, deduped: true, devices: 0 });
    expect(h.push.sendToCaptain).toHaveBeenCalledTimes(1);
  });

  it('marks skipped when no device is active and supports customer audience', async () => {
    const skipped = buildHarness({ sent: 0, failed: 0, devices: 0, skipped: 'no_active_device' });
    const result = await skipped.service.sendOnce({
      companyId: 'comp_a',
      audience: 'captain',
      subjectId: 'rider_1',
      eventType: 'free_day.expiry_reminder',
      dedupeKey: 'fdc_1:7d',
      title: 'Free-day credit expiring soon',
      now: new Date('2026-12-22T06:00:00.000Z'),
    });
    expect(result).toMatchObject({ sent: false, deduped: false, skipped: 'no_active_device' });
    expect(skipped.logs.rows[0]).toMatchObject({ status: 'skipped' });

    const h = buildHarness();
    const customer = await h.service.sendOnce({
      companyId: 'comp_a',
      audience: 'customer',
      subjectId: 'cust_1',
      eventType: 'savings.discount_nudge',
      dedupeKey: 'cust_1:2026-12',
      title: 'Discount reminder',
      now: new Date('2026-12-22T06:00:00.000Z'),
    });
    expect(customer).toMatchObject({ sent: true, devices: 1 });
    expect(h.push.sendToCustomer).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'cust_1',
        deepLink: 'wheelhouse://rewards',
      }),
    );
  });
});
