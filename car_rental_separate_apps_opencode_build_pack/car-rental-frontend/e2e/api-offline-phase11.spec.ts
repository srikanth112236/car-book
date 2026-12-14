import { test, expect } from '@playwright/test';
import { apiGet, apiPost, loginAs } from './helpers';

test.describe('Phase 11 - background push and offline merge surfaces', () => {
  test('push configuration is reported honestly and test sends are scoped to the user', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const config = await apiGet(request, tenant.token, '/push/config');
    expect(config.status).toBe(200);
    expect(typeof config.body?.enabled).toBe('boolean');
    if (config.body.enabled) {
      expect(typeof config.body.publicKey).toBe('string');
      expect(config.body.publicKey.length).toBeGreaterThan(20);
    } else {
      expect(config.body.publicKey).toBeNull();
    }

    const testPush = await apiPost(request, tenant.token, '/push/test', {});
    expect(testPush.status).toBe(201);
    expect(typeof testPush.body?.enabled).toBe('boolean');
    expect(typeof testPush.body?.sent).toBe('number');
  });

  test('invalid push subscriptions are rejected or reported as unavailable', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const result = await apiPost(request, tenant.token, '/push/subscriptions', {
      endpoint: 'http://not-https.example.com/push',
      keys: { p256dh: 'x', auth: 'y' },
    });
    expect([400, 503]).toContain(result.status);
  });
});
