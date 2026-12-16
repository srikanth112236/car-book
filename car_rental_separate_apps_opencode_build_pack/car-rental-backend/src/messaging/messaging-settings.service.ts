import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as crypto from 'crypto';
import { MessagingSettings, MessagingSettingsDocument } from './schemas/messaging-settings.schema';
import { decryptValue, encryptValue } from '../common/security/field-encryption';
import { AuditLogService } from '../common/audit/audit-log.service';
import {
  getJson,
  sendEmail,
  sendSms,
  sendWhatsapp,
  type EmailTransportConfig,
  type SmsTransportConfig,
  type WhatsappTransportConfig,
} from './messaging-transports';

export type MessagingChannel = 'email' | 'sms' | 'whatsapp';

const CHANNELS: MessagingChannel[] = ['email', 'sms', 'whatsapp'];
const PROVIDERS: Record<MessagingChannel, string[]> = {
  email: ['resend', 'sendgrid', 'webhook'],
  sms: ['twilio', 'webhook'],
  whatsapp: ['meta', 'webhook'],
};
const SECRET_FIELDS: Record<MessagingChannel, string[]> = {
  email: ['apiKey', 'webhookToken'],
  sms: ['accountSid', 'authToken', 'webhookToken'],
  whatsapp: ['token', 'metaVerifyToken', 'webhookToken'],
};
const URL_FIELDS: Record<MessagingChannel, string[]> = {
  email: ['webhookUrl'],
  sms: ['webhookUrl'],
  whatsapp: ['webhookUrl'],
};
const PLAIN_FIELDS: Record<MessagingChannel, string[]> = {
  email: ['from'],
  sms: ['from', 'dltEntityId', 'dltSenderId', 'dltTemplateId'],
  whatsapp: ['phoneNumberId', 'businessAccountId'],
};

const LIVE_VERIFY = String(process.env.MESSAGING_LIVE_VERIFY || '').toLowerCase() === 'true';

@Injectable()
export class MessagingSettingsService {
  private readonly logger = new Logger(MessagingSettingsService.name);

  constructor(
    @InjectModel(MessagingSettings.name)
    private readonly model: Model<MessagingSettingsDocument>,
    private readonly auditLog: AuditLogService,
  ) {}

  private enc(row: Record<string, any>, field: string): string | undefined {
    const value = decryptValue(row?.[`${field}Enc`]);
    return value ? String(value) : undefined;
  }

  private isHttps(url: unknown): boolean {
    try {
      const parsed = new URL(String(url));
      return parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  private assertEmail(value: string, label: string) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
      throw new BadRequestException(`${label} must be a valid email address`);
    }
  }

  private assertSender(value: string, label: string) {
    if (!/^\+?[0-9][0-9\s\-()]{4,19}$/.test(value)) {
      throw new BadRequestException(`${label} must be a valid phone number or sender ID`);
    }
  }

  private requiredMissing(channel: MessagingChannel, row: Record<string, any>): string[] {
    const missing: string[] = [];
    const provider = String(row?.provider || '');
    if (!provider || !PROVIDERS[channel].includes(provider)) return ['provider'];
    if (channel === 'email') {
      if (!row?.from) missing.push('from');
      if (provider === 'webhook' && !row?.webhookUrlEnc) missing.push('webhookUrl');
      if (provider !== 'webhook' && !row?.apiKeyEnc) missing.push('apiKey');
    }
    if (channel === 'sms') {
      if (provider === 'twilio') {
        if (!row?.from) missing.push('from');
        if (!row?.accountSidEnc) missing.push('accountSid');
        if (!row?.authTokenEnc) missing.push('authToken');
      }
      if (provider === 'webhook' && !row?.webhookUrlEnc) missing.push('webhookUrl');
      if (row?.dltSenderId && !/^[A-Za-z0-9]{3,12}$/.test(String(row.dltSenderId))) {
        missing.push('dltSenderId');
      }
      if (row?.dltEntityId && !/^\d{8,20}$/.test(String(row.dltEntityId))) {
        missing.push('dltEntityId');
      }
    }
    if (channel === 'whatsapp') {
      if (provider === 'meta') {
        if (!row?.tokenEnc) missing.push('token');
        if (!row?.phoneNumberId) missing.push('phoneNumberId');
      }
      if (provider === 'webhook' && !row?.webhookUrlEnc) missing.push('webhookUrl');
    }
    return missing;
  }

  private maskedChannel(channel: MessagingChannel, row: Record<string, any> = {}) {
    const missing = this.requiredMissing(channel, row);
    return {
      channel,
      provider: row.provider || null,
      enabled: Boolean(row.enabled),
      configured: missing.length === 0,
      requiredMissing: missing,
      from: row.from || null,
      dltEntityId: row.dltEntityId || null,
      dltSenderId: row.dltSenderId || null,
      dltTemplateId: row.dltTemplateId || null,
      phoneNumberId: row.phoneNumberId || null,
      businessAccountId: row.businessAccountId || null,
      webhookConfigured: Boolean(row.webhookUrlEnc),
      secrets: Object.fromEntries(
        SECRET_FIELDS[channel].map((field) => [field, Boolean(row[`${field}Enc`])]),
      ),
      senderVerified: Boolean(row.senderVerified),
      senderVerifiedAt: row.senderVerifiedAt || null,
      verificationMethod: row.verificationMethod || null,
      lastTestAt: row.lastTestAt || null,
      lastTestOk: row.lastTestOk ?? null,
      lastError: row.lastError || null,
      updatedAt: row.updatedAt || null,
    };
  }

  async getSettings(companyId: string) {
    const doc: any = await this.model.findOne({ companyId }).lean();
    const receipts = doc?.receipts || {};
    return {
      companyId,
      email: this.maskedChannel('email', doc?.email),
      sms: this.maskedChannel('sms', doc?.sms),
      whatsapp: this.maskedChannel('whatsapp', doc?.whatsapp),
      receipts: {
        configured: Boolean(receipts.secretEnc),
        rotatedAt: receipts.rotatedAt || null,
        previousValidUntil: receipts.previousExpiresAt || null,
        lastReceivedAt: receipts.lastReceivedAt || null,
        lastChannel: receipts.lastChannel || null,
        lastStatus: receipts.lastStatus || null,
        webhookPath: `/api/v1/messaging/receipts/${companyId}`,
      },
    };
  }

  async updateChannel(
    companyId: string,
    actor: string,
    channelInput: string,
    dto: Record<string, any> = {},
  ) {
    const channel = String(channelInput || '').toLowerCase() as MessagingChannel;
    if (!CHANNELS.includes(channel)) throw new BadRequestException('Unknown messaging channel');
    const current: any = await this.model.findOne({ companyId }).lean();
    const existing: Record<string, any> = current?.[channel] || {};
    const row: Record<string, any> = { ...existing };

    if (dto.provider !== undefined) {
      const provider = String(dto.provider || '').toLowerCase();
      if (!PROVIDERS[channel].includes(provider)) {
        throw new BadRequestException(`Unsupported ${channel} provider`);
      }
      row.provider = provider;
    }
    for (const field of PLAIN_FIELDS[channel]) {
      if (dto[field] === undefined) continue;
      const value = String(dto[field] ?? '').trim();
      if (!value) delete row[field];
      else {
        if (field === 'from') {
          if (channel === 'email') this.assertEmail(value, 'Sender email');
          else if (channel === 'sms' && /^[A-Za-z0-9]{3,12}$/.test(value)) {
            // DLT sender IDs are alphanumeric (e.g. WHEELH); Twilio uses E.164.
          } else this.assertSender(value, 'Sender number');
        }
        if (field === 'dltSenderId' && !/^[A-Za-z0-9]{3,12}$/.test(value)) {
          throw new BadRequestException('DLT sender ID must be 3-12 letters or digits');
        }
        if (field === 'dltEntityId' && !/^\d{8,20}$/.test(value)) {
          throw new BadRequestException('DLT entity ID must be 8-20 digits');
        }
        if (field === 'dltTemplateId' && !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
          throw new BadRequestException('DLT template ID must contain only letters, numbers, _ or -');
        }
        if (field === 'phoneNumberId' && !/^\d{5,30}$/.test(value)) {
          throw new BadRequestException('WhatsApp phone number ID must be numeric');
        }
        row[field] = value;
      }
    }
    for (const field of URL_FIELDS[channel]) {
      if (dto[field] === undefined) continue;
      const value = String(dto[field] ?? '').trim();
      if (!value) delete row[`${field}Enc`];
      else {
        if (!this.isHttps(value)) throw new BadRequestException(`${field} must use HTTPS`);
        row[`${field}Enc`] = encryptValue(value);
      }
    }
    for (const field of SECRET_FIELDS[channel]) {
      if (dto[field] === undefined) continue;
      const value = String(dto[field] ?? '').trim();
      if (!value) delete row[`${field}Enc`];
      else if (value.length > 512) throw new BadRequestException(`${field} is too long`);
      else row[`${field}Enc`] = encryptValue(value);
    }
    if (dto.enabled !== undefined) row.enabled = Boolean(dto.enabled);
    row.updatedAt = new Date();
    row.updatedBy = actor;

    if (row.enabled) {
      const missing = this.requiredMissing(channel, row);
      if (missing.length) {
        throw new BadRequestException(
          `Enable ${channel} only after configuring: ${missing.join(', ')}`,
        );
      }
    }
    // Any actual identity/credential change requires sender verification
    // again. Saving unchanged fields (or re-saving with masked blanks omitted)
    // must preserve the existing verification.
    const changed = (value: any, oldValue: any) =>
      String(value ?? '').trim() !== String(oldValue ?? '').trim();
    const identityChanged =
      (dto.provider !== undefined &&
        String(dto.provider || '').toLowerCase() !== String(existing.provider || '').toLowerCase()) ||
      (dto.from !== undefined && changed(dto.from, existing.from)) ||
      (dto.dltSenderId !== undefined && changed(dto.dltSenderId, existing.dltSenderId)) ||
      (dto.dltEntityId !== undefined && changed(dto.dltEntityId, existing.dltEntityId)) ||
      (dto.phoneNumberId !== undefined && changed(dto.phoneNumberId, existing.phoneNumberId)) ||
      SECRET_FIELDS[channel].some((field) => {
        if (dto[field] === undefined) return false;
        const value = String(dto[field] ?? '').trim();
        if (!value) return Boolean(existing[`${field}Enc`]);
        return true;
      });
    if (identityChanged) {
      row.senderVerified = false;
      delete row.senderVerifiedAt;
      delete row.verificationMethod;
    }

    await this.model.findOneAndUpdate(
      { companyId },
      { $set: { [channel]: row, companyId } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    await this.auditLog.write({
      companyId,
      actorId: actor,
      action: 'messaging.settings_updated',
      entity: 'messaging_settings',
      entityId: channel,
      after: {
        provider: row.provider,
        enabled: row.enabled,
        configured: this.requiredMissing(channel, row).length === 0,
        secretsUpdated: SECRET_FIELDS[channel].filter((field) => dto[field] !== undefined),
      },
    });
    return this.getSettings(companyId);
  }

  async verifySender(companyId: string, actor: string, channelInput: string) {
    const channel = String(channelInput || '').toLowerCase() as MessagingChannel;
    if (!CHANNELS.includes(channel)) throw new BadRequestException('Unknown messaging channel');
    const current: any = await this.model.findOne({ companyId }).lean();
    const row = current?.[channel];
    if (!row) throw new NotFoundException(`${channel} settings not found`);
    const missing = this.requiredMissing(channel, row);
    if (missing.length) {
      throw new BadRequestException(`Configure ${missing.join(', ')} before verification`);
    }

    let method = 'local_validation';
    if (LIVE_VERIFY) {
      await this.liveVerify(channel, row);
      method = 'provider_verified';
    }

    row.senderVerified = true;
    row.senderVerifiedAt = new Date();
    row.verificationMethod = method;
    await this.model.updateOne({ companyId }, { $set: { [channel]: row } });
    await this.auditLog.write({
      companyId,
      actorId: actor,
      action: 'messaging.sender_verified',
      entity: 'messaging_settings',
      entityId: channel,
      after: { method, provider: row.provider },
    });
    return this.getSettings(companyId);
  }

  private async liveVerify(channel: MessagingChannel, row: Record<string, any>) {
    if (channel === 'email' && row.provider === 'resend') {
      const domains: any = await getJson('https://api.resend.com/domains', {
        authorization: `Bearer ${this.enc(row, 'apiKey')}`,
      });
      const domain = String(row.from || '').split('@')[1]?.toLowerCase();
      const verified = (domains?.data || []).some(
        (item: any) =>
          String(item?.name || '').toLowerCase() === domain && String(item?.status) === 'verified',
      );
      if (!verified) throw new BadRequestException('Resend has not verified this sending domain yet');
      return;
    }
    if (channel === 'email' && row.provider === 'sendgrid') {
      const senders: any = await getJson('https://api.sendgrid.com/v3/verified_senders', {
        authorization: `Bearer ${this.enc(row, 'apiKey')}`,
      });
      const from = String(row.from || '').toLowerCase();
      const verified = (senders?.results || []).some(
        (item: any) => String(item?.from_email || '').toLowerCase() === from,
      );
      if (!verified) throw new BadRequestException('SendGrid has not verified this sender yet');
      return;
    }
    if (channel === 'whatsapp' && row.provider === 'meta') {
      const phone: any = await getJson(
        `https://graph.facebook.com/v20.0/${row.phoneNumberId}?fields=verified_name,display_phone_number`,
        { authorization: `Bearer ${this.enc(row, 'token')}` },
      );
      if (!phone?.id) throw new BadRequestException('Meta did not recognise this phone number ID');
      return;
    }
    // Twilio/webhooks: provider-side DLT approval is external; format validation
    // plus a successful test send is the strongest in-app signal.
  }

  async testSend(companyId: string, actor: string, channelInput: string, toInput: string) {
    const channel = String(channelInput || '').toLowerCase() as MessagingChannel;
    if (!CHANNELS.includes(channel)) throw new BadRequestException('Unknown messaging channel');
    const to = String(toInput || '').trim();
    if (!to) throw new BadRequestException('A recipient is required');
    const config = await this.resolve(companyId, channel);
    if (!config) {
      throw new BadRequestException('This channel is not enabled or its credentials are incomplete');
    }
    const message = {
      to,
      title: 'WheelHouse messaging test',
      body: 'Your messaging channel is connected and can deliver live messages.',
      data: { deepLink: '/admin/messaging' },
    };
    try {
      const result =
        channel === 'email'
          ? await sendEmail(config as EmailTransportConfig, message)
          : channel === 'sms'
            ? await sendSms(config as SmsTransportConfig, message)
            : await sendWhatsapp(config as WhatsappTransportConfig, message);
      await this.markTest(companyId, channel, true);
      await this.auditLog.write({
        companyId,
        actorId: actor,
        action: 'messaging.test_sent',
        entity: 'messaging_settings',
        entityId: channel,
        after: { ok: true, reference: result.reference },
      });
      return { ok: true, reference: result.reference, provider: (config as any).provider };
    } catch (error: any) {
      const detail = String(error?.message || 'delivery failed').slice(0, 300);
      await this.markTest(companyId, channel, false, detail);
      await this.auditLog.write({
        companyId,
        actorId: actor,
        action: 'messaging.test_sent',
        entity: 'messaging_settings',
        entityId: channel,
        after: { ok: false, error: detail },
      });
      throw new BadRequestException(`Test delivery failed: ${detail}`);
    }
  }

  private async markTest(companyId: string, channel: MessagingChannel, ok: boolean, error?: string) {
    const current: any = await this.model.findOne({ companyId }).lean();
    const row = { ...(current?.[channel] || {}) };
    row.lastTestAt = new Date();
    row.lastTestOk = ok;
    row.lastError = ok ? undefined : error;
    await this.model.updateOne({ companyId }, { $set: { [channel]: row } });
  }

  async rotateReceiptSecret(companyId: string, actor: string) {
    const secret = `whsec_${crypto.randomBytes(24).toString('base64url')}`;
    const now = new Date();
    const current: any = await this.model.findOne({ companyId }).lean();
    const receipts = current?.receipts || {};
    // The previous secret keeps working for 24 hours so in-flight provider
    // callbacks are not lost during rotation.
    await this.model.updateOne(
      { companyId },
      {
        $set: {
          companyId,
          'receipts.secretEnc': encryptValue(secret),
          'receipts.previousSecretEnc': receipts.secretEnc || undefined,
          'receipts.previousExpiresAt': receipts.secretEnc
            ? new Date(now.getTime() + 24 * 3600_000)
            : undefined,
          'receipts.rotatedAt': now,
        },
      },
      { upsert: true },
    );
    await this.auditLog.write({
      companyId,
      actorId: actor,
      action: 'messaging.receipt_secret_rotated',
      entity: 'messaging_settings',
      entityId: 'receipts',
      after: { rotatedAt: now },
    });
    return {
      secret,
      rotatedAt: now,
      previousValidUntil: receipts.secretEnc
        ? new Date(now.getTime() + 24 * 3600_000)
        : null,
    };
  }

  /** Constant-time receipt secret check with a 24h rotation grace window. */
  async verifyReceiptSecret(companyId: string, provided: string): Promise<boolean> {
    const candidate = String(provided || '');
    if (!candidate) return false;
    const secrets = await this.activeReceiptSecrets(companyId);
    return secrets.some((secret) => this.safeEqual(secret, candidate));
  }

  async verifyReceiptSignature(
    companyId: string,
    rawBody: Buffer,
    signature: string,
  ): Promise<boolean> {
    const provided = String(signature || '').trim().toLowerCase();
    if (!provided) return false;
    const secrets = await this.activeReceiptSecrets(companyId);
    return secrets.some((secret) => {
      const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
      return (
        expected.length === provided.length &&
        crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided))
      );
    });
  }

  private async activeReceiptSecrets(companyId: string): Promise<string[]> {
    const doc: any = await this.model.findOne({ companyId }).lean();
    const receipts = doc?.receipts || {};
    const values: string[] = [];
    const active = String(decryptValue(receipts.secretEnc) || '');
    if (active) values.push(active);
    const previous = String(decryptValue(receipts.previousSecretEnc) || '');
    if (
      previous &&
      receipts.previousExpiresAt &&
      new Date(receipts.previousExpiresAt).getTime() > Date.now()
    ) {
      values.push(previous);
    }
    return values;
  }

  private safeEqual(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && crypto.timingSafeEqual(left, right);
  }

  async markReceipt(companyId: string, channel: string, status: string) {
    await this.model.updateOne(
      { companyId },
      {
        $set: {
          'receipts.lastReceivedAt': new Date(),
          'receipts.lastChannel': channel,
          'receipts.lastStatus': status,
        },
      },
    );
  }

  async resolve(
    companyId: string,
    channel: MessagingChannel,
  ): Promise<EmailTransportConfig | SmsTransportConfig | WhatsappTransportConfig | null> {
    const doc: any = await this.model.findOne({ companyId }).lean();
    const row = doc?.[channel];
    if (!row?.enabled) return null;
    if (this.requiredMissing(channel, row).length) return null;
    if (channel === 'email') {
      return {
        provider: row.provider,
        from: row.from,
        apiKey: this.enc(row, 'apiKey'),
        webhookUrl: this.enc(row, 'webhookUrl'),
        webhookToken: this.enc(row, 'webhookToken'),
      } as EmailTransportConfig;
    }
    if (channel === 'sms') {
      return {
        provider: row.provider,
        from: row.from,
        accountSid: this.enc(row, 'accountSid'),
        authToken: this.enc(row, 'authToken'),
        webhookUrl: this.enc(row, 'webhookUrl'),
        webhookToken: this.enc(row, 'webhookToken'),
        dltTemplateId: row.dltTemplateId,
      } as SmsTransportConfig;
    }
    return {
      provider: row.provider,
      phoneNumberId: row.phoneNumberId,
      token: this.enc(row, 'token'),
      webhookUrl: this.enc(row, 'webhookUrl'),
      webhookToken: this.enc(row, 'webhookToken'),
    } as WhatsappTransportConfig;
  }

  async resolveWhatsappVerifyToken(companyId: string): Promise<string | undefined> {
    const doc: any = await this.model.findOne({ companyId }).lean();
    const value = decryptValue(doc?.whatsapp?.metaVerifyTokenEnc);
    return value ? String(value) : undefined;
  }

  async isChannelReady(companyId: string, channel: string): Promise<boolean> {
    if (!CHANNELS.includes(channel as MessagingChannel)) return false;
    const doc: any = await this.model.findOne({ companyId }).lean();
    const row = doc?.[channel];
    if (!row?.enabled) return false;
    return this.requiredMissing(channel as MessagingChannel, row).length === 0;
  }
}
