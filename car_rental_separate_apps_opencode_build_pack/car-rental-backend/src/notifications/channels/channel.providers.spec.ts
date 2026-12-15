import { EmailProvider, PushProvider, SmsProvider, WhatsappProvider } from './channel.providers';

describe('notification channel provider guards', () => {
  it('rejects email without a recipient', async () => {
    await expect(new EmailProvider().send({ title: 'Test' })).rejects.toThrow('email recipient');
  });

  it('rejects SMS without a recipient', async () => {
    await expect(new SmsProvider().send({ title: 'Test' })).rejects.toThrow('sms recipient');
  });

  it('adds an absolute deep link to email content', async () => {
    const originalWebUrl = process.env.WEB_URL;
    const originalWebhook = process.env.EMAIL_WEBHOOK_URL;
    process.env.WEB_URL = 'https://app.example.com';
    process.env.EMAIL_WEBHOOK_URL = 'https://mail.example.com/send';
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue({ ok: true, status: 200, text: async () => 'sent' } as any);
    try {
      await new EmailProvider().send({
        to: 'owner@example.com',
        title: 'Daily approvals digest',
        body: '2 approvals waiting, 1 overdue.',
        data: { deepLink: '/admin/approvals' },
      });
      const payload = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
      expect(payload.html).toContain('href="https://app.example.com/admin/approvals"');
      expect(payload.text).toContain('Open in WheelHouse: https://app.example.com/admin/approvals');
    } finally {
      fetchMock.mockRestore();
      if (originalWebUrl === undefined) delete process.env.WEB_URL;
      else process.env.WEB_URL = originalWebUrl;
      if (originalWebhook === undefined) delete process.env.EMAIL_WEBHOOK_URL;
      else process.env.EMAIL_WEBHOOK_URL = originalWebhook;
    }
  });

  it('preserves rich template HTML while keeping plain-text fallback separate', async () => {
    const originalWebhook = process.env.EMAIL_WEBHOOK_URL;
    process.env.EMAIL_WEBHOOK_URL = 'https://mail.example.com/send';
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue({ ok: true, status: 200, text: async () => 'sent' } as any);
    try {
      await new EmailProvider().send({
        to: 'asha@example.com',
        title: 'Festive offer',
        body: 'Hi Asha, use FEST20 for 20% off.',
        html: '<p>Hi Asha, use <b>FEST20</b> for 20% off.</p>',
      });
      const payload = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
      expect(payload.html).toBe('<p>Hi Asha, use <b>FEST20</b> for 20% off.</p>');
      expect(payload.text).toBe('Hi Asha, use FEST20 for 20% off.');
    } finally {
      fetchMock.mockRestore();
      if (originalWebhook === undefined) delete process.env.EMAIL_WEBHOOK_URL;
      else process.env.EMAIL_WEBHOOK_URL = originalWebhook;
    }
  });

  it('rejects WhatsApp without a recipient', async () => {
    await expect(new WhatsappProvider().send({ title: 'Test' })).rejects.toThrow('whatsapp recipient');
  });

  it('rejects push when no provider is configured', async () => {
    await expect(new PushProvider().send({ title: 'Test', to: 'device-token' })).rejects.toThrow('push provider');
  });
});
