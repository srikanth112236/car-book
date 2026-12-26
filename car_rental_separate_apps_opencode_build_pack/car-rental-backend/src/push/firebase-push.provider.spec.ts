import { FirebasePushProvider } from './firebase-push.provider';

describe('FirebasePushProvider (FCM HTTP v1, Phase 1)', () => {
  it('reads the master mobile push flag RIDES_PUSH_ENABLED', () => {
    const provider = new FirebasePushProvider({ env: {} });
    expect(provider.isEnabled({ RIDES_PUSH_ENABLED: 'true' } as any)).toBe(true);
    expect(provider.isEnabled({ RIDES_PUSH_ENABLED: 'false' } as any)).toBe(false);
    expect(provider.isEnabled({ RIDES_PUSH_ENABLED: '1' } as any)).toBe(false);
    expect(provider.isEnabled({} as any)).toBe(false);
  });

  it('reports credential configuration without touching firebase-admin', () => {
    expect(new FirebasePushProvider({ env: {} }).isConfigured({} as any)).toBe(false);
    expect(
      new FirebasePushProvider({ env: {} }).isConfigured({
        FCM_SERVICE_ACCOUNT_JSON: '{"project_id":"x"}',
      } as any),
    ).toBe(true);
    expect(
      new FirebasePushProvider({ env: {} }).isConfigured({
        GOOGLE_APPLICATION_CREDENTIALS: '/etc/secrets/fcm.json',
      } as any),
    ).toBe(true);
    // sendImpl test seam counts as configured.
    expect(new FirebasePushProvider({ sendImpl: async () => 'id' }).isConfigured({} as any)).toBe(true);
  });

  it('builds Android messages as data-only with priority, TTL and collapse key', () => {
    const provider = new FirebasePushProvider({ env: {} });
    const message = provider.buildMessage({
      token: 'fcm-token-1',
      platform: 'android',
      notificationId: 'ntf_1',
      event: 'ride.driver_arrived',
      eventSeq: 3,
      title: 'Your pilot has arrived',
      body: 'Tap to view ride details.',
      deepLink: 'wheelhouse://ride/ride_1',
      data: { rideId: 'ride_1', nested: { a: 1 } },
      priority: 'critical',
      ttlSec: 180,
      collapseKey: 'notif:comp_a:customer:ntf_1',
    });
    expect(message.token).toBe('fcm-token-1');
    expect(message.notification).toBeUndefined();
    expect(message.android).toEqual({
      priority: 'high',
      ttl: 180_000,
      collapseKey: 'notif:comp_a:customer:ntf_1',
    });
    expect(message.data).toEqual({
      v: '1',
      notificationId: 'ntf_1',
      event: 'ride.driver_arrived',
      type: 'ride.driver_arrived',
      title: 'Your pilot has arrived',
      body: 'Tap to view ride details.',
      deepLink: 'wheelhouse://ride/ride_1',
      eventSeq: '3',
      rideId: 'ride_1',
      nested: JSON.stringify({ a: 1 }),
    });
  });

  it('builds iOS notification + APNs headers and silent content-available updates', () => {
    const provider = new FirebasePushProvider({ env: {} });
    const alert = provider.buildMessage({
      token: 'apns-token',
      platform: 'ios',
      notificationId: 'ntf_2',
      event: 'ride.en_route_pickup',
      title: 'Pilot on the way',
      body: 'Heading to your pickup point.',
      deepLink: 'wheelhouse://ride/ride_2',
      priority: 'high',
      ttlSec: 60,
      collapseKey: 'notif:comp_a:customer:ntf_2',
      interruptionLevel: 'time-sensitive',
    });
    expect(alert.notification).toEqual({
      title: 'Pilot on the way',
      body: 'Heading to your pickup point.',
    });
    expect(alert.android).toBeUndefined();
    expect(alert.apns.headers).toEqual({
      'apns-priority': '10',
      'apns-collapse-id': 'notif:comp_a:customer:ntf_2',
    });
    expect(alert.apns.payload.aps).toEqual({
      sound: 'default',
      'interruption-level': 'time-sensitive',
      'thread-id': 'kwiqdo_ride.en_route_pickup',
    });

    const silent = provider.buildMessage({
      token: 'apns-token',
      platform: 'ios',
      notificationId: 'ntf_3',
      event: 'ride.en_route_pickup',
      title: 'Pilot on the way',
      priority: 'silent',
      silentUpdate: true,
      ttlSec: 10, // clamped to minimum 30s
    });
    expect(silent.notification).toBeUndefined();
    expect(silent.data.silentUpdate).toBe('1');
    expect(silent.apns.headers['apns-priority']).toBe('5');
    expect(silent.apns.payload.aps).toEqual({ 'content-available': 1 });
    expect(silent.data.title).toBe('Pilot on the way');

    // TTL is bounded to 24h even if callers pass a huge value.
    const clamped = provider.buildMessage({
      token: 'fcm-token',
      platform: 'android',
      notificationId: 'ntf_4',
      event: 'ride.booked',
      title: 'Ride booked',
      priority: 'normal',
      ttlSec: 999_999,
    });
    expect(clamped.android.ttl).toBe(86_400_000);
    expect(clamped.android.priority).toBe('normal');
  });

  it('sends via the injected transport and returns the provider message id', async () => {
    const sendImpl = jest.fn(async () => 'projects/wheelhouse/messages/abc');
    const provider = new FirebasePushProvider({ sendImpl, env: {} });
    const result = await provider.sendToDevice({
      token: 'fcm-token',
      platform: 'android',
      notificationId: 'ntf_1',
      event: 'ride.booked',
      title: 'Ride booked',
      deepLink: 'wheelhouse://ride/ride_1',
    });
    expect(result).toEqual({ ok: true, messageId: 'projects/wheelhouse/messages/abc' });
    expect(sendImpl).toHaveBeenCalledTimes(1);
    const sent = (sendImpl.mock.calls[0] as any[])[0];
    expect(sent.token).toBe('fcm-token');
    expect(sent.data.type).toBe('ride.booked');
    expect(sent.data.deepLink).toBe('wheelhouse://ride/ride_1');
  });

  it('classifies permanent token errors as invalidToken and transient errors as retryable', async () => {
    const invalid = new FirebasePushProvider({
      env: {},
      sendImpl: async () => {
        const error: any = new Error('Requested entity was not found.');
        error.code = 'messaging/registration-token-not-registered';
        throw error;
      },
    });
    const invalidResult = await invalid.sendToDevice({
      token: 'bad-token',
      platform: 'android',
      notificationId: 'ntf_1',
      event: 'ride.booked',
      title: 'Ride booked',
    });
    expect(invalidResult).toEqual({
      ok: false,
      errorCode: 'messaging/registration-token-not-registered',
      invalidToken: true,
      retryable: false,
    });

    const transient = new FirebasePushProvider({
      env: {},
      sendImpl: async () => {
        const error: any = new Error('Service unavailable');
        error.code = 'messaging/server-unavailable';
        throw error;
      },
    });
    const transientResult = await transient.sendToDevice({
      token: 'good-token',
      platform: 'ios',
      notificationId: 'ntf_1',
      event: 'ride.booked',
      title: 'Ride booked',
    });
    expect(transientResult).toEqual({
      ok: false,
      errorCode: 'messaging/server-unavailable',
      invalidToken: false,
      retryable: true,
    });
  });

  it('fails closed with PROVIDER_UNAVAILABLE when credentials are missing and rejects empty tokens', async () => {
    const provider = new FirebasePushProvider({ env: {} });
    const missing = await provider.sendToDevice({
      token: 'fcm-token',
      platform: 'android',
      notificationId: 'ntf_1',
      event: 'ride.booked',
      title: 'Ride booked',
    });
    expect(missing).toEqual({
      ok: false,
      skipped: true,
      errorCode: 'PROVIDER_UNAVAILABLE',
    });

    const empty = await provider.sendToDevice({
      token: '   ',
      platform: 'android',
      notificationId: 'ntf_1',
      event: 'ride.booked',
      title: 'Ride booked',
    });
    expect(empty).toEqual({ ok: false, errorCode: 'EMPTY_TOKEN', invalidToken: true });
  });
});
