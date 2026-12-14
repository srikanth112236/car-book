import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPost, loginAs, uniqueToken } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('API key rotation (M15 follow-up)', () => {
  test('keeps the old key valid during the grace window and revokes both on request', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const created = await apiPost(request, tenant.token, '/api-keys', {
      name: `E2E Rotation ${uniqueToken('key')}`,
      scopes: ['read'],
    });
    expect(created.status, JSON.stringify(created.body).slice(0, 300)).toBeLessThan(400);
    const oldId = String(created.body.id ?? created.body._id);
    const oldKey = String(created.body.key);

    const rotated = await apiPost(request, tenant.token, `/api-keys/${oldId}/rotate`, { graceHours: 1 });
    expect(rotated.status, JSON.stringify(rotated.body).slice(0, 300)).toBeLessThan(400);
    const newId = String(rotated.body.id);
    const newKey = String(rotated.body.key);
    expect(newKey).toMatch(/^wh_live_/);
    expect(rotated.body.oldKeyExpiresAt).toBeTruthy();

    const oldMe = await apiGet(request, undefined, '/external/v1/me', { 'x-api-key': oldKey });
    expect(oldMe.status).toBe(200);
    const newMe = await apiGet(request, undefined, '/external/v1/me', { 'x-api-key': newKey });
    expect(newMe.status).toBe(200);

    await apiDelete(request, tenant.token, `/api-keys/${oldId}`);
    await apiDelete(request, tenant.token, `/api-keys/${newId}`);

    const oldAfter = await apiGet(request, undefined, '/external/v1/me', { 'x-api-key': oldKey });
    expect(oldAfter.status).toBe(401);
    const newAfter = await apiGet(request, undefined, '/external/v1/me', { 'x-api-key': newKey });
    expect(newAfter.status).toBe(401);
  });
});
