import { describe, expect, it } from 'vitest';
import {
  buildRidePushDeepLink,
  resolvePushPayloadDeepLink,
  resolveSafePushDeepLink,
} from './push-deep-links';

describe('safe push deep links (Phase 7.4)', () => {
  it('accepts same-origin paths and rejects external, script and traversal links', () => {
    expect(resolveSafePushDeepLink('/rider/ride', 'https://app.example')).toEqual({
      ok: true,
      target: {
        path: '/rider/ride',
        href: 'https://app.example/rider/ride',
        origin: 'https://app.example',
      },
    });
    expect(
      resolveSafePushDeepLink(
        'https://app.example/customer/rides/rd_1?tab=tracking#top',
        'https://app.example',
      ),
    ).toMatchObject({
      ok: true,
      target: { path: '/customer/rides/rd_1?tab=tracking#top' },
    });
    expect(resolveSafePushDeepLink('https://evil.example/rider/ride', 'https://app.example')).toEqual({
      ok: false,
      reason: 'external',
    });
    expect(resolveSafePushDeepLink('//evil.example/x', 'https://app.example')).toEqual({
      ok: false,
      reason: 'unsafe',
    });
    expect(resolveSafePushDeepLink('javascript:alert(1)', 'https://app.example')).toEqual({
      ok: false,
      reason: 'unsafe',
    });
    expect(
      resolveSafePushDeepLink('wheelhouse-captain://rewards/free-day', 'https://app.example'),
    ).toMatchObject({
      ok: true,
      target: { path: '/rider/milestones?tab=wallet' },
    });
    expect(
      resolveSafePushDeepLink('wheelhouse-captain://rewards', 'https://app.example'),
    ).toMatchObject({
      ok: true,
      target: { path: '/rider/milestones' },
    });
    expect(
      resolveSafePushDeepLink('wheelhouse://rewards', 'https://app.example'),
    ).toMatchObject({
      ok: true,
      target: { path: '/portal/rewards' },
    });
    expect(resolveSafePushDeepLink('/rider/../admin', 'https://app.example')).toEqual({
      ok: false,
      reason: 'unsafe',
    });
    expect(resolveSafePushDeepLink('/bad\\path', 'https://app.example')).toEqual({
      ok: false,
      reason: 'unsafe',
    });
    expect(resolveSafePushDeepLink('', 'https://app.example')).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('reads deepLink from top-level or nested push data and ignores unsafe links', () => {
    expect(
      resolvePushPayloadDeepLink({ deepLink: '/rides/track/token_1' }, 'https://app.example'),
    ).toMatchObject({ path: '/rides/track/token_1' });
    expect(
      resolvePushPayloadDeepLink(
        { data: { deepLink: '/admin/rides/ops?rideId=rd_1' } },
        'https://app.example',
      ),
    ).toMatchObject({ path: '/admin/rides/ops?rideId=rd_1' });
    expect(
      resolvePushPayloadDeepLink({ deepLink: 'https://evil.example/' }, 'https://app.example'),
    ).toBeNull();
    expect(resolvePushPayloadDeepLink(null, 'https://app.example')).toBeNull();
  });

  it('builds canonical ride deep links for each audience', () => {
    expect(buildRidePushDeepLink({ role: 'customer', rideId: 'rd 1' })).toBe(
      '/customer/rides/rd%201',
    );
    expect(buildRidePushDeepLink({ role: 'customer' })).toBe('/customer/rides');
    expect(buildRidePushDeepLink({ role: 'rider', rideId: 'rd_1' })).toBe('/rider/ride');
    expect(buildRidePushDeepLink({ role: 'tracking', shareToken: 'tok/a' })).toBe(
      '/rides/track/tok%2Fa',
    );
    expect(buildRidePushDeepLink({ role: 'tracking' })).toBeNull();
    expect(buildRidePushDeepLink({ role: 'ops', rideId: 'rd_1' })).toBe(
      '/admin/rides/ops?rideId=rd_1',
    );
    expect(buildRidePushDeepLink({ role: 'ops' })).toBe('/admin/rides/ops');
    expect(buildRidePushDeepLink({ role: 'settlements' })).toBe('/admin/rides/settlements');
    expect(buildRidePushDeepLink({ role: 'unknown' as any })).toBeNull();
  });
});
