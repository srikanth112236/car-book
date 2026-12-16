import { BadRequestException } from '@nestjs/common';
import { MessagingSettingsService } from './messaging-settings.service';
import { MessagingReceiptsService } from './messaging-receipts.service';
import { PlatformMessagingService } from './platform-messaging.service';
import { encryptValue, decryptValue } from '../common/security/field-encryption';

function settings(doc: any = null) {
  const model: any = {
    findOne: jest.fn(() => ({ lean: async () => doc })),
    findOneAndUpdate: jest.fn(async () => ({ _id: 'm1' })),
    updateOne: jest.fn(async () => ({ modifiedCount: 1 })),
  };
  const audit: any = { write: jest.fn(async () => undefined) };
  return { model, audit, svc: new MessagingSettingsService(model, audit) };
}

describe('MessagingSettingsService', () => {
  it('masks secrets and reports configuration readiness', async () => {
    const { svc } = settings({
      email: {
        enabled: true,
        provider: 'resend',
        from: 'ops@example.com',
        apiKeyEnc: encryptValue('re_secret'),
      },
    });
    const result: any = await svc.getSettings('comp1');
    expect(result.email).toMatchObject({
      provider: 'resend',
      enabled: true,
      configured: true,
      senderVerified: false,
    });
    expect(result.email.secrets).toEqual({ apiKey: true, webhookToken: false });
    expect(JSON.stringify(result)).not.toContain('re_secret');
    expect(result.receipts.webhookPath).toContain('/messaging/receipts/comp1');
  });

  it('refuses to enable a channel with incomplete credentials', async () => {
    const { svc } = settings(null);
    await expect(
      svc.updateChannel('comp1', 'owner@example.com', 'email', {
        enabled: true,
        provider: 'resend',
        from: 'ops@example.com',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('preserves sender verification and secrets when identity fields are unchanged', async () => {
    const authTokenEnc = encryptValue('existing-token');
    const existing = {
      enabled: true,
      provider: 'twilio',
      from: '+911234567890',
      accountSidEnc: encryptValue('AC123'),
      authTokenEnc,
      dltEntityId: '100129384726',
      dltSenderId: 'WHEELH',
      senderVerified: true,
      senderVerifiedAt: new Date(),
      verificationMethod: 'local_validation',
    };
    const { svc, model } = settings({ sms: existing });
    await svc.updateChannel('comp1', 'owner@example.com', 'sms', {
      enabled: true,
      provider: 'twilio',
      from: '+911234567890',
      dltEntityId: '100129384726',
      dltSenderId: 'WHEELH',
    });
    const saved = model.findOneAndUpdate.mock.calls[0][1].$set.sms;
    expect(saved.authTokenEnc).toBe(authTokenEnc);
    expect(saved.senderVerified).toBe(true);
    expect(saved.senderVerifiedAt).toBeInstanceOf(Date);

    const changed = settings({ sms: existing });
    await changed.svc.updateChannel('comp1', 'owner@example.com', 'sms', {
      enabled: true,
      provider: 'twilio',
      from: '+911234567890',
      authToken: 'new-token',
    });
    const updated = changed.model.findOneAndUpdate.mock.calls[0][1].$set.sms;
    expect(updated.senderVerified).toBe(false);
    expect(updated.verificationMethod).toBeUndefined();
  });

  it('encrypts credentials at rest and never returns them', async () => {
    const { svc, model } = settings(null);
    await svc.updateChannel('comp1', 'owner@example.com', 'sms', {
      provider: 'twilio',
      from: '+911234567890',
      accountSid: 'AC123',
      authToken: 'super-secret-token',
      dltEntityId: '100129384726',
      dltSenderId: 'WHEELH',
      enabled: true,
    });
    const update = model.findOneAndUpdate.mock.calls[0][1].$set.sms;
    expect(String(update.authTokenEnc)).toMatch(/^enc:v1:/);
    expect(String(update.authTokenEnc)).not.toContain('super-secret-token');
    expect(update.enabled).toBe(true);
  });

  it('rejects non-HTTPS provider webhooks', async () => {
    const { svc } = settings(null);
    await expect(
      svc.updateChannel('comp1', 'owner@example.com', 'whatsapp', {
        provider: 'webhook',
        webhookUrl: 'http://insecure.example.com/hook',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('resolves decrypted tenant credentials only when enabled', async () => {
    const disabled = settings({ email: { enabled: false, provider: 'webhook' } });
    await expect(disabled.svc.resolve('comp1', 'email')).resolves.toBeNull();

    const enabled = settings({
      whatsapp: {
        enabled: true,
        provider: 'meta',
        phoneNumberId: '123456789',
        tokenEnc: encryptValue('meta-token'),
      },
    });
    await expect(enabled.svc.resolve('comp1', 'whatsapp')).resolves.toMatchObject({
      provider: 'meta',
      phoneNumberId: '123456789',
      token: 'meta-token',
    });
  });

  it('records local sender verification without provider credentials', async () => {
    const { svc, model, audit } = settings({
      sms: {
        enabled: true,
        provider: 'twilio',
        from: '+911234567890',
        accountSidEnc: encryptValue('AC123'),
        authTokenEnc: encryptValue('token'),
        dltEntityId: '100129384726',
        dltSenderId: 'WHEELH',
      },
    });
    const result = await svc.verifySender('comp1', 'owner@example.com', 'sms');
    expect((result as any).sms.senderVerified).toBe(true);
    expect(model.updateOne).toHaveBeenCalled();
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'messaging.sender_verified' }),
    );
  });

  it('rotates receipt secrets and accepts the 24h grace secret', async () => {
    const previous = encryptValue('whsec_previous');
    const { svc, model } = settings({
      receipts: {
        secretEnc: encryptValue('whsec_active'),
        previousSecretEnc: previous,
        previousExpiresAt: new Date(Date.now() + 3600_000),
      },
    });
    await expect(svc.verifyReceiptSecret('comp1', 'whsec_active')).resolves.toBe(true);
    await expect(svc.verifyReceiptSecret('comp1', 'whsec_previous')).resolves.toBe(true);
    await expect(svc.verifyReceiptSecret('comp1', 'wrong')).resolves.toBe(false);
    const rotated = await svc.rotateReceiptSecret('comp1', 'owner@example.com');
    expect(rotated.secret).toMatch(/^whsec_/);
    const set = model.updateOne.mock.calls[0][1].$set;
    expect(String(set['receipts.secretEnc'])).toMatch(/^enc:v1:/);
  });

  it('verifies HMAC receipt signatures over the raw body', async () => {
    const secret = 'whsec_signature_test';
    const { svc } = settings({ receipts: { secretEnc: encryptValue(secret) } });
    const crypto = require('crypto');
    const raw = Buffer.from('{"status":"delivered"}');
    const good = crypto.createHmac('sha256', secret).update(raw).digest('hex');
    await expect(svc.verifyReceiptSignature('comp1', raw, good)).resolves.toBe(true);
    await expect(svc.verifyReceiptSignature('comp1', raw, 'bad')).resolves.toBe(false);
  });
});

describe('MessagingReceiptsService', () => {
  function receipts(doc: any) {
    const model: any = { findOne: jest.fn(async () => doc) };
    return { model, svc: new MessagingReceiptsService(model) };
  }

  it('parses generic, Twilio, Meta and Resend receipts', () => {
    const { svc } = receipts(null);
    expect(
      svc.parse('sms', { reference: 'SM1', status: 'delivered' }),
    ).toEqual([expect.objectContaining({ reference: 'SM1', status: 'delivered' })]);
    expect(
      svc.parse('sms', { MessageSid: 'SM2', MessageStatus: 'failed', ErrorMessage: 'bad' }),
    ).toEqual([
      expect.objectContaining({ reference: 'SM2', status: 'failed', reason: 'bad' }),
    ]);
    const meta = svc.parse('whatsapp', {
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ value: { statuses: [{ id: 'wamid', status: 'read', timestamp: '1' }] } }] }],
    });
    expect(meta[0]).toMatchObject({ reference: 'wamid', status: 'read' });
    expect(svc.parse('email', { type: 'email.delivered', data: { email_id: 'e1' } })[0]).toMatchObject(
      { reference: 'e1', status: 'delivered' },
    );
  });

  it('applies receipts monotonically and de-duplicates events', async () => {
    const doc: any = {
      status: 'sent',
      receipts: [],
      save: jest.fn(async () => undefined),
    };
    const { svc } = receipts(doc);
    const updated = await svc.apply('comp1', 'sms', [
      { reference: 'SM1', status: 'delivered', eventId: 'twilio:SM1:delivered' },
    ]);
    expect(updated).toBe(1);
    expect(doc.status).toBe('delivered');
    expect(doc.deliveredAt).toBeInstanceOf(Date);

    doc.status = 'delivered';
    const duplicate = await svc.apply('comp1', 'sms', [
      { reference: 'SM1', status: 'delivered', eventId: 'twilio:SM1:delivered' },
    ]);
    expect(duplicate).toBe(0);

    await svc.apply('comp1', 'sms', [
      { reference: 'SM1', status: 'read', eventId: 'twilio:SM1:read' },
    ]);
    expect(doc.status).toBe('read');
  });
});

describe('PlatformMessagingService', () => {
  it('uses environment keys when no database keys exist', async () => {
    const original = { ...process.env };
    process.env.WEB_PUSH_VAPID_PUBLIC_KEY = 'env-public';
    process.env.WEB_PUSH_VAPID_PRIVATE_KEY = 'env-private';
    process.env.WEB_PUSH_VAPID_SUBJECT = 'mailto:test@example.com';
    const model: any = { findOne: jest.fn(() => ({ lean: async () => null })) };
    const svc = new PlatformMessagingService(model, { write: jest.fn() } as any);
    await expect(svc.status()).resolves.toMatchObject({
      configured: true,
      source: 'environment',
      publicKey: 'env-public',
    });
    process.env = original;
  });

  it('generates VAPID keys and stores the private key encrypted', async () => {
    const model: any = {
      findOne: jest.fn(() => ({ lean: async () => null })),
      findOneAndUpdate: jest.fn(async () => ({ _id: 'cfg' })),
    };
    const audit: any = { write: jest.fn(async () => undefined) };
    const svc = new PlatformMessagingService(model, audit);
    const status: any = await svc.generateKeys('platform@example.com', 'mailto:ops@example.com');
    expect(status.configured).toBe(false); // mock findOne still empty; storage is asserted below
    const set = model.findOneAndUpdate.mock.calls[0][1].$set;
    expect(set.publicKey).toBeTruthy();
    expect(String(set.privateKeyEnc)).toMatch(/^enc:v1:/);
    expect(String(decryptValue(set.privateKeyEnc)).length).toBeGreaterThan(20);
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'messaging.vapid_generated' }),
    );
  });
});
