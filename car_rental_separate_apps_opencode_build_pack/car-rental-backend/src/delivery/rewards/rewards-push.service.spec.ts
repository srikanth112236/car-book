import { RewardsPushService } from './rewards-push.service';
import { FcmPushTransport } from '../providers/live-push.providers';

function buildHarness(decision: any) {
  const devices: any = {
    listActiveDevices: jest.fn(async () => [
      { _id: 'dev_1', deviceId: 'device-1', platform: 'android', pushToken: 'token-1' },
    ]),
    markInvalid: jest.fn(async () => undefined),
  };
  const providers: any = {
    push: {
      send: jest.fn(async () => ({ delivered: true })),
    },
  };
  const metrics: any = { inc: jest.fn(() => undefined) };
  const preferences: any = { evaluateDelivery: jest.fn(async () => decision) };
  const service = new RewardsPushService(devices, providers, metrics, preferences);
  return { service, devices, providers, preferences };
}

describe('RewardsPushService preference gating (P1.4)', () => {
  it('skips device lookup and provider send when the category is muted', async () => {
    const h = buildHarness({ allowed: false, category: 'rewards', reason: 'category_push_disabled' });
    const result = await h.service.sendToCustomer({
      companyId: 'comp_a',
      customerId: 'cust_1',
      event: 'savings.discount_applied',
      title: 'Discount applied',
      body: 'You saved Rs 30',
    });
    expect(result).toMatchObject({ sent: 0, skipped: 'category_push_disabled' });
    expect(h.devices.listActiveDevices).not.toHaveBeenCalled();
    expect(h.providers.push.send).not.toHaveBeenCalled();
  });

  it('sends normally when preferences allow delivery', async () => {
    const h = buildHarness({ allowed: true, category: 'payouts' });
    const result = await h.service.sendToCaptain({
      companyId: 'comp_a',
      riderId: 'rider_1',
      event: 'payout.credited',
      title: 'Payout credited',
      body: 'Rs 500 credited',
    });
    expect(result).toMatchObject({ sent: 1, failed: 0, devices: 1 });
    expect(h.providers.push.send).toHaveBeenCalledTimes(1);
  });

  it('prunes invalid FCM tokens during direct principal dispatch and reports pruned count', async () => {
    const h = buildHarness({ allowed: true });
    h.providers.push.send.mockResolvedValue({
      delivered: false,
      provider: 'fcm',
      messageId: 'fcm-invalid',
      devMode: true,
      invalidToken: true,
    });
    const result = await h.service.sendToPrincipal(
      {
        companyId: 'comp_a',
        audience: 'customer',
        principalId: 'cust_1',
        event: 'commute.morning',
        title: 'Morning',
        deepLink: 'wheelhouse://book?repeat=last',
      },
      { skipPreferenceCheck: true },
    );
    expect(result).toMatchObject({ sent: 0, failed: 1, devices: 1, prunedTokens: 1 });
    expect(h.devices.markInvalid).toHaveBeenCalledWith('dev_1', 'provider_invalid_token');
    // Caller already ran its own preference/quiet/cap guard.
    expect(h.preferences.evaluateDelivery).not.toHaveBeenCalled();
  });

  it('treats legacy UNREGISTERED and InvalidArgument FCM provider errors as invalid tokens', async () => {
    for (const code of ['UNREGISTERED', 'InvalidArgument']) {
      const fetchImpl = jest.fn(async () => ({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ success: 0, failure: 1, error: code }),
      }));
      const transport = new FcmPushTransport(
        { DELIVERY_PUSH_PROVIDER: 'fcm', DELIVERY_FCM_SERVER_KEY: 'fcm-server-key-test' } as any,
        { fetchImpl: fetchImpl as any },
      );
      const result = await transport.send({
        token: 'fcm-token',
        title: 'OTP',
        body: '123456',
        event: 'ride.otp_alert',
        notificationId: `ntf_${code}`,
        eventSeq: 0,
        data: {},
      });
      expect(result).toMatchObject({ delivered: false, invalidToken: true, transport: 'fcm' });
    }
  });
});

describe('RewardsPushService unified dispatch delegation (Phase 1)', () => {
  function buildDelegatedHarness(dispatchResult: any) {
    const devices: any = {
      listActiveDevices: jest.fn(async () => []),
      markInvalid: jest.fn(async () => undefined),
    };
    const providers: any = { push: { send: jest.fn(async () => ({ delivered: true })) } };
    const metrics: any = { inc: jest.fn(() => undefined) };
    const preferences: any = { evaluateDelivery: jest.fn(async () => ({ allowed: true })) };
    const dispatcher: any = { dispatch: jest.fn(async () => dispatchResult) };
    const service = new RewardsPushService(devices, providers, metrics, preferences, dispatcher);
    return { service, devices, providers, metrics, preferences, dispatcher };
  }

  it('delegates to NotificationDispatchService with inbox, FCM v1 and delivery-log side effects', async () => {
    const h = buildDelegatedHarness({
      ok: true,
      event: 'payout.credited',
      notificationId: 'ntf_payout_1',
      inboxCreated: true,
      inboxOk: true,
      push: { allowed: true, sent: 2, failed: 0, deduped: 0, devices: 2, prunedTokens: 1 },
      sent: 2,
      failed: 0,
      devices: 2,
      prunedTokens: 1,
    });
    const result = await h.service.sendToCaptain({
      companyId: 'comp_a',
      riderId: 'rider_1',
      event: 'payout.credited',
      title: 'Payout credited',
      body: 'Rs 500 credited',
      data: { amountPaise: 50000 },
      dedupeKey: 'payout:pay_1:credited',
      now: new Date('2026-12-23T04:15:00.000Z'),
    });
    expect(result).toEqual({ sent: 2, failed: 0, devices: 2, prunedTokens: 1 });
    expect(h.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'captain',
        principalId: 'rider_1',
        event: 'payout.credited',
        title: 'Payout credited',
        body: 'Rs 500 credited',
        data: { amountPaise: 50000 },
        deepLink: 'wheelhouse-captain://rewards',
        dedupeKey: 'payout:pay_1:credited',
        skipPreferenceCheck: false,
      }),
    );
    expect(h.devices.listActiveDevices).not.toHaveBeenCalled();
    expect(h.providers.push.send).not.toHaveBeenCalled();
    expect(h.preferences.evaluateDelivery).not.toHaveBeenCalled();
    expect(h.metrics.inc).toHaveBeenCalledWith('rewards_push_total', {
      audience: 'captain',
      event: 'payout.credited',
      result: 'sent',
    });
  });

  it('maps skipped dispatcher results and passes skipPreferenceCheck through for pre-guarded callers', async () => {
    const h = buildDelegatedHarness({
      ok: false,
      event: 'commute.morning',
      notificationId: '',
      inboxCreated: false,
      inboxOk: false,
      skipped: 'no_active_device',
      push: { allowed: true, sent: 0, failed: 0, deduped: 0, devices: 0, prunedTokens: 0, skipped: 'no_active_device' },
      sent: 0,
      failed: 0,
      devices: 0,
      prunedTokens: 0,
    });
    const result = await h.service.sendToPrincipal(
      {
        companyId: 'comp_a',
        audience: 'customer',
        principalId: 'cust_1',
        event: 'commute.morning',
        title: 'Heading out?',
        deepLink: 'wheelhouse://book?repeat=last',
      },
      { skipPreferenceCheck: true },
    );
    expect(result).toEqual({
      sent: 0,
      failed: 0,
      devices: 0,
      skipped: 'no_active_device',
    });
    expect(h.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'customer',
        principalId: 'cust_1',
        event: 'commute.morning',
        skipPreferenceCheck: true,
      }),
    );
    expect(h.metrics.inc).toHaveBeenCalledWith('rewards_push_total', {
      audience: 'customer',
      event: 'commute.morning',
      result: 'skipped',
      reason: 'no_active_device',
    });
    expect(h.providers.push.send).not.toHaveBeenCalled();
  });
});
