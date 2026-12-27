import { buildFcmRichMessage } from './fcm-rich-payload';

describe('buildFcmRichMessage', () => {
  const baseConfig = {
    style: 'actions',
    enabled: true,
    templateVersion: 2,
    color: '#04A353',
    channelId: 'ride_alerts',
    priority: 'high',
    imageUrl: 'https://cdn.kwiqdo.com/banner.png',
    actions: [
      { id: 'accept', title: 'Accept', intent: 'api_call', apiPath: '/rides/accept' },
      { id: 'decline', title: 'Decline', intent: 'dismiss', destructive: true },
    ],
  };

  it('uses data-only notifee_v2 payload when flag is on and client supports Notifee', () => {
    const msg = buildFcmRichMessage({
      eventKey: 'ride_request',
      title: 'New Ride Request',
      body: 'Pickup 0.8 km away',
      platform: 'android',
      pushConfig: baseConfig,
      clientPushEngine: 'notifee_v2',
      richEnabled: true,
      meta: { rideId: 'r_123' },
    });

    expect(msg.skipped).toBe(false);
    expect(msg.mode).toBe('notifee_v2');
    expect(msg.notification).toBeUndefined();
    expect(msg.android.priority).toBe('HIGH');
    const parsed = JSON.parse(msg.data.richPayload);
    expect(parsed.style).toBe('actions');
    expect(parsed.actions).toHaveLength(2);
    expect(parsed.imageUrl).toBe('https://cdn.kwiqdo.com/banner.png');
    expect(msg.apns?.headers['apns-priority']).toBe('10');
    expect(msg.apns?.payload.aps['mutable-content']).toBe(1);
    expect(msg.apns?.payload.aps.category).toBe('ride_alerts');
    expect(msg.apns?.payload.aps['interruption-level']).toBe('time-sensitive');
  });

  it('falls back to legacy_v1 for v1.0.0 devices without Notifee capability', () => {
    const msg = buildFcmRichMessage({
      eventKey: 'ride_request',
      title: 'New Ride Request',
      body: 'Pickup 0.8 km away',
      platform: 'android',
      pushConfig: baseConfig,
      clientPushEngine: 'legacy_v1',
      richEnabled: true,
    });

    expect(msg.skipped).toBe(false);
    expect(msg.mode).toBe('legacy_v1');
    expect(msg.notification).toBeUndefined();
    expect(msg.data.title).toBe('New Ride Request');
    expect(msg.data.body).toBe('Pickup 0.8 km away');
    expect(msg.data.priority).toBe('high');
    expect(JSON.parse(msg.data.actions)).toHaveLength(2);
    expect(msg.data.imageUrl).toBe('https://cdn.kwiqdo.com/banner.png');
    expect(msg.apns?.headers['apns-priority']).toBe('10');
    expect(msg.apns?.payload.aps['mutable-content']).toBe(1);
    expect(msg.apns?.payload.aps.category).toBe('ride_alerts');
  });

  it('skips delivery when platform override disables notifications', () => {
    const msg = buildFcmRichMessage({
      eventKey: 'promo',
      title: '50% Off',
      body: 'Book now',
      platform: 'ios',
      pushConfig: {
        ...baseConfig,
        platforms: { ios: { enabled: false } },
      },
      richEnabled: true,
    });

    expect(msg.skipped).toBe(true);
    expect(msg.reason).toBe('platform_disabled:ios');
  });

  it('falls back to legacy_v1 when PUSH_RICH_ENABLED kill switch is false', () => {
    const msg = buildFcmRichMessage({
      eventKey: 'promo',
      title: '50% Off',
      body: 'Book now',
      platform: 'android',
      pushConfig: baseConfig,
      clientPushEngine: 'notifee_v2',
      richEnabled: false,
    });

    expect(msg.mode).toBe('legacy_v1');
    expect(msg.notification).toBeUndefined();
    expect(msg.data.title).toBe('50% Off');
  });
});
