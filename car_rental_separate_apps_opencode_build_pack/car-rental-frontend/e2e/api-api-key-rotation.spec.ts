import { test, expect, request as playwrightRequest } from '@playwright/test';
import { API_BASE, apiDelete, apiPost, loginAs, uniqueToken } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('API key rotation (M15 follow-up)', () => {
  test('uses API-key auth without cookies, keeps the old key valid during grace and revokes both', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    // A separate context has no auth cookie from loginAs, so this proves the
    // external API is usable by real API-key-only clients.
    const keyOnly = await playwrightRequest.newContext();
    let oldId = '';
    let newId = '';
    let oldKey = '';
    let newKey = '';
    try {
      const invalid = await keyOnly.get(`${API_BASE}/external/v1/me`, {
        headers: { 'x-api-key': 'wh_live_not-a-real-key' },
      });
      expect(invalid.status()).toBe(401);

      const created = await apiPost(request, tenant.token, '/api-keys', {
        name: `E2E Rotation ${uniqueToken('key')}`,
        scopes: ['read'],
      });
      expect(created.status, JSON.stringify(created.body).slice(0, 300)).toBeLessThan(400);
      oldId = String(created.body.id ?? created.body._id);
      oldKey = String(created.body.key);

      const rotated = await apiPost(request, tenant.token, `/api-keys/${oldId}/rotate`, { graceHours: 1 });
      expect(rotated.status, JSON.stringify(rotated.body).slice(0, 300)).toBeLessThan(400);
      newId = String(rotated.body.id);
      newKey = String(rotated.body.key);
      expect(newKey).toMatch(/^wh_live_/);
      expect(rotated.body.oldKeyExpiresAt).toBeTruthy();

      const oldMe = await keyOnly.get(`${API_BASE}/external/v1/me`, { headers: { 'x-api-key': oldKey } });
      expect(oldMe.status(), await oldMe.text()).toBe(200);
      const oldBody = await oldMe.json();
      expect(oldBody.companyId).toBe('comp_demo_seed01');
      expect(oldBody.keyId).toBe(`api:${oldId}`);

      const newMe = await keyOnly.get(`${API_BASE}/external/v1/me`, { headers: { 'x-api-key': newKey } });
      expect(newMe.status(), await newMe.text()).toBe(200);
      const newBody = await newMe.json();
      expect(newBody.companyId).toBe('comp_demo_seed01');
      expect(newBody.keyId).toBe(`api:${newId}`);

      await apiDelete(request, tenant.token, `/api-keys/${oldId}`);
      await apiDelete(request, tenant.token, `/api-keys/${newId}`);

      const oldAfter = await keyOnly.get(`${API_BASE}/external/v1/me`, { headers: { 'x-api-key': oldKey } });
      expect(oldAfter.status()).toBe(401);
      const newAfter = await keyOnly.get(`${API_BASE}/external/v1/me`, { headers: { 'x-api-key': newKey } });
      expect(newAfter.status()).toBe(401);
    } finally {
      if (oldId) await apiDelete(request, tenant.token, `/api-keys/${oldId}`).catch(() => undefined);
      if (newId) await apiDelete(request, tenant.token, `/api-keys/${newId}`).catch(() => undefined);
      await keyOnly.dispose();
    }
  });
});
