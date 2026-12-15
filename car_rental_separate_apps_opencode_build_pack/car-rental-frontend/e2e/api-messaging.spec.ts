import { test, expect } from '@playwright/test';
import { API_BASE, COMPANY_ID, apiGet, apiPost, auth, loginAs } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('Live messaging setup and secure receipts', () => {
  test('tenant configures providers, DLT sender verification and authenticated receipts', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');

    const before = await apiGet(request, tenant.token, '/messaging/settings');
    expect(before.status).toBe(200);
    expect(before.body.email).toBeTruthy();
    expect(before.body.sms).toBeTruthy();
    expect(before.body.whatsapp).toBeTruthy();
    expect(before.body.receipts.webhookPath).toContain(`/messaging/receipts/${COMPANY_ID}`);

    const invalid = await apiPost(request, tenant.token, '/messaging/settings/email', {
      provider: 'resend',
      from: 'ops@example.com',
      enabled: true,
    });
    expect(invalid.status).toBe(400);

    const saved = await apiPost(request, tenant.token, '/messaging/settings/email', {
      provider: 'webhook',
      from: 'ops@example.com',
      webhookUrl: 'https://gateway.example.com/email',
      webhookToken: 'e2e-webhook-token',
      enabled: true,
    });
    expect(saved.status, JSON.stringify(saved.body).slice(0, 300)).toBe(201);
    expect(saved.body.email).toMatchObject({
      provider: 'webhook',
      enabled: true,
      configured: true,
      senderVerified: false,
    });
    expect(saved.body.email.secrets.webhookToken).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain('e2e-webhook-token');

    const verified = await apiPost(request, tenant.token, '/messaging/settings/email/verify', {});
    expect(verified.status).toBe(201);
    expect(verified.body.email.senderVerified).toBe(true);
    expect(verified.body.email.verificationMethod).toBe('local_validation');

    const sms = await apiPost(request, tenant.token, '/messaging/settings/sms', {
      provider: 'webhook',
      from: 'WHEELH',
      webhookUrl: 'https://gateway.example.com/sms',
      dltEntityId: '100129384726',
      dltSenderId: 'WHEELH',
      dltTemplateId: '14071618291028374',
      enabled: true,
    });
    expect(sms.status).toBe(201);
    expect(sms.body.sms.dltSenderId).toBe('WHEELH');

    const badDlt = await apiPost(request, tenant.token, '/messaging/settings/sms', {
      dltEntityId: 'not-a-number',
    });
    expect(badDlt.status).toBe(400);

    const rotated = await apiPost(request, tenant.token, '/messaging/receipt-secret/rotate', {});
    expect(rotated.status).toBe(201);
    expect(rotated.body.secret).toMatch(/^whsec_/);

    const wrong = await request.post(`${API_BASE}/messaging/receipts/${COMPANY_ID}`, {
      headers: { 'x-wheelhouse-receipt-secret': 'wrong-secret' },
      data: { reference: 'unknown-ref', status: 'delivered' },
    });
    expect(wrong.status()).toBe(202);
    expect((await wrong.json()).received).toBe(0);

    const accepted = await request.post(`${API_BASE}/messaging/receipts/${COMPANY_ID}`, {
      headers: {
        'x-wheelhouse-receipt-secret': rotated.body.secret,
        'content-type': 'application/json',
      },
      data: { reference: 'unknown-ref', status: 'delivered', eventId: `e2e-${Date.now()}` },
    });
    expect(accepted.status()).toBe(202);
    const receiptBody = await accepted.json();
    expect(receiptBody.received).toBe(1);
    expect(receiptBody.updated).toBe(0);

    // Leave the tenant disabled so generic notification fan-out stays quiet.
    const disabled = await apiPost(request, tenant.token, '/messaging/settings/email', {
      enabled: false,
    });
    expect(disabled.status).toBe(201);
    expect(disabled.body.email.enabled).toBe(false);

    const pushConfig = await request.get(`${API_BASE}/push/config`, { headers: auth(tenant.token) });
    expect(pushConfig.status()).toBe(200);
    expect(typeof (await pushConfig.json()).enabled).toBe('boolean');
  });

  test('platform superadmin can read Web Push VAPID readiness', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const status = await apiGet(request, platform.token, '/superadmin/push/vapid');
    expect(status.status).toBe(200);
    expect(['database', 'environment', 'none']).toContain(status.body.source);
    if (status.body.configured) expect(status.body.publicKey).toBeTruthy();
    expect(JSON.stringify(status.body)).not.toContain('private');
  });
});
