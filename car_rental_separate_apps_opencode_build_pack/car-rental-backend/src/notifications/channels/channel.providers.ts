import { Injectable, Logger, Optional } from '@nestjs/common';
import { MessagingSettingsService } from '../../messaging/messaging-settings.service';
import {
  sendEmail,
  sendSms,
  sendWhatsapp,
  type EmailTransportConfig,
  type SmsTransportConfig,
  type WhatsappTransportConfig,
} from '../../messaging/messaging-transports';

export interface ChannelMessage {
  to?: string;
  title: string;
  body?: string;
  html?: string;
  dltTemplateId?: string;
  whatsappTemplateName?: string;
  whatsappLanguage?: string;
  data?: Record<string, any>;
  companyId?: string;
}

export interface ChannelProvider {
  readonly channel: string;
  isConfigured?(): boolean;
  send(msg: ChannelMessage): Promise<{ delivered: boolean; reference?: string }>;
}

/** In-app channel always works (persisted + pushed over Socket.IO). */
@Injectable()
export class InAppProvider implements ChannelProvider {
  readonly channel = 'in-app';
  isConfigured() {
    return true;
  }
  async send(_msg: ChannelMessage) {
    return { delivered: true, reference: 'in-app' };
  }
}

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`provider ${res.status}: ${text.slice(0, 300)}`);
  }
  return text;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Email delivery supports Resend, SendGrid or a generic webhook.
 * SMTP is intentionally not claimed without an SMTP transport dependency.
 */
@Injectable()
export class EmailProvider implements ChannelProvider {
  readonly channel = 'email';
  private readonly logger = new Logger('Channel:email');

  constructor(
    @Optional() private readonly tenantConfig?: MessagingSettingsService,
  ) {}

  isConfigured() {
    return Boolean(
      process.env.RESEND_API_KEY ||
        process.env.SENDGRID_API_KEY ||
        process.env.EMAIL_WEBHOOK_URL,
    );
  }

  async send(msg: ChannelMessage) {
    if (msg.companyId && this.tenantConfig) {
      const config = (await this.tenantConfig.resolve(msg.companyId, 'email')) as
        | EmailTransportConfig
        | null;
      if (config) return sendEmail(config, msg);
    }
    const to = String(msg.to || '').trim();
    if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
      throw new Error('email recipient missing or invalid');
    }
    const from = process.env.EMAIL_FROM || 'WheelHouse <no-reply@wheelhouse.local>';
    const text = String(msg.body || '');
    let link = '';
    try {
      if (msg.data?.deepLink && process.env.WEB_URL) {
        const candidate = new URL(String(msg.data.deepLink), process.env.WEB_URL);
        if (candidate.protocol === 'http:' || candidate.protocol === 'https:') {
          link = candidate.toString();
        }
      }
    } catch {
      link = '';
    }
    const generatedHtml =
      `<h2>${escapeHtml(msg.title)}</h2><p>${escapeHtml(text)}</p>` +
      (link
        ? `<p><a href="${escapeHtml(link)}">Open in WheelHouse</a></p>`
        : '');
    // Rich templates (campaigns) supply sanitized HTML; plain notifications
    // keep the escaped default so user/system text can never inject markup.
    const html = msg.html ? String(msg.html) : generatedHtml;
    const textBody = link ? `${text}\n\nOpen in WheelHouse: ${link}` : text;

    if (process.env.RESEND_API_KEY) {
      const result: any = await postJson(
        'https://api.resend.com/emails',
        { from, to: [to], subject: msg.title, html, text: textBody },
        { authorization: `Bearer ${process.env.RESEND_API_KEY}` },
      );
      return { delivered: true, reference: this.reference(result) };
    }
    if (process.env.SENDGRID_API_KEY) {
      const result: any = await postJson(
        'https://api.sendgrid.com/v3/mail/send',
        {
          personalizations: [{ to: [{ email: to }] }],
          from: { email: from.replace(/.*<([^>]+)>.*/, '$1') },
          subject: msg.title,
          content: [{ type: 'text/html', value: html }],
        },
        { authorization: `Bearer ${process.env.SENDGRID_API_KEY}` },
      );
      return { delivered: true, reference: this.reference(result) };
    }
    if (process.env.EMAIL_WEBHOOK_URL) {
      await postJson(process.env.EMAIL_WEBHOOK_URL, {
        to,
        from,
        subject: msg.title,
        text: textBody,
        html,
        data: msg.data,
      }, process.env.EMAIL_WEBHOOK_TOKEN ? { authorization: `Bearer ${process.env.EMAIL_WEBHOOK_TOKEN}` } : {});
      return { delivered: true, reference: 'email-webhook' };
    }

    this.logger.warn('No email provider configured (RESEND_API_KEY/SENDGRID_API_KEY/EMAIL_WEBHOOK_URL)');
    throw new Error('email provider not configured');
  }

  private reference(raw: any) {
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return parsed?.id ? String(parsed.id) : 'email';
    } catch {
      return 'email';
    }
  }
}

@Injectable()
export class SmsProvider implements ChannelProvider {
  readonly channel = 'sms';
  private readonly logger = new Logger('Channel:sms');

  constructor(
    @Optional() private readonly tenantConfig?: MessagingSettingsService,
  ) {}

  isConfigured() {
    return Boolean(
      process.env.SMS_WEBHOOK_URL ||
        (process.env.TWILIO_ACCOUNT_SID &&
          process.env.TWILIO_AUTH_TOKEN &&
          process.env.TWILIO_FROM_NUMBER),
    );
  }

  async send(msg: ChannelMessage) {
    if (msg.companyId && this.tenantConfig) {
      const config = (await this.tenantConfig.resolve(msg.companyId, 'sms')) as
        | SmsTransportConfig
        | null;
      if (config) return sendSms(config, msg);
    }
    const to = String(msg.to || '').trim();
    if (!to) throw new Error('sms recipient missing');
    if (process.env.SMS_WEBHOOK_URL) {
      await postJson(process.env.SMS_WEBHOOK_URL, {
        to,
        message: `${msg.title}${msg.body ? `\n${msg.body}` : ''}`,
        ...(msg.dltTemplateId ? { dltTemplateId: msg.dltTemplateId } : {}),
        data: msg.data,
      }, process.env.SMS_WEBHOOK_TOKEN ? { authorization: `Bearer ${process.env.SMS_WEBHOOK_TOKEN}` } : {});
      return { delivered: true, reference: 'sms-webhook' };
    }
    if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER) {
      const body = new URLSearchParams({
        To: to,
        From: process.env.TWILIO_FROM_NUMBER,
        Body: `${msg.title}${msg.body ? `\n${msg.body}` : ''}`,
      });
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Messages.json`,
        {
          method: 'POST',
          headers: {
            authorization: `Basic ${Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}`,
            'content-type': 'application/x-www-form-urlencoded',
          },
          body: body.toString(),
        },
      );
      const text = await res.text();
      if (!res.ok) throw new Error(`twilio ${res.status}: ${text.slice(0, 300)}`);
      const parsed = JSON.parse(text);
      return { delivered: true, reference: parsed?.sid || 'twilio' };
    }
    this.logger.warn('No SMS provider configured (SMS_WEBHOOK_URL or Twilio envs)');
    throw new Error('sms provider not configured');
  }
}

@Injectable()
export class WhatsappProvider implements ChannelProvider {
  readonly channel = 'whatsapp';
  private readonly logger = new Logger('Channel:whatsapp');

  constructor(
    @Optional() private readonly tenantConfig?: MessagingSettingsService,
  ) {}

  isConfigured() {
    return Boolean(
      process.env.WHATSAPP_WEBHOOK_URL ||
        (process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
    );
  }

  async send(msg: ChannelMessage) {
    if (msg.companyId && this.tenantConfig) {
      const config = (await this.tenantConfig.resolve(msg.companyId, 'whatsapp')) as
        | WhatsappTransportConfig
        | null;
      if (config) return sendWhatsapp(config, msg);
    }
    const to = String(msg.to || '').trim();
    if (!to) throw new Error('whatsapp recipient missing');
    if (process.env.WHATSAPP_WEBHOOK_URL) {
      await postJson(process.env.WHATSAPP_WEBHOOK_URL, {
        to,
        text: `${msg.title}${msg.body ? `\n${msg.body}` : ''}`,
        ...(msg.whatsappTemplateName
          ? {
              templateName: msg.whatsappTemplateName,
              templateLanguage: msg.whatsappLanguage || 'en_US',
            }
          : {}),
        data: msg.data,
      }, process.env.WHATSAPP_WEBHOOK_TOKEN ? { authorization: `Bearer ${process.env.WHATSAPP_WEBHOOK_TOKEN}` } : {});
      return { delivered: true, reference: 'whatsapp-webhook' };
    }
    if (process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID) {
      const textBody = `${msg.title}${msg.body ? `\n${msg.body}` : ''}`;
      const body = msg.whatsappTemplateName
        ? {
            messaging_product: 'whatsapp',
            to,
            type: 'template',
            template: {
              name: msg.whatsappTemplateName,
              language: { code: msg.whatsappLanguage || 'en_US' },
              components: [
                {
                  type: 'body',
                  parameters: [{ type: 'text', text: textBody.slice(0, 1000) }],
                },
              ],
            },
          }
        : {
            messaging_product: 'whatsapp',
            to,
            type: 'text',
            text: { body: textBody },
          };
      const result: any = await postJson(
        `https://graph.facebook.com/v20.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
        body,
        { authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` },
      );
      let reference = 'whatsapp';
      try {
        const parsed = JSON.parse(result);
        reference = parsed?.messages?.[0]?.id || reference;
      } catch {
        /* ignore */
      }
      return { delivered: true, reference };
    }
    this.logger.warn('No WhatsApp provider configured (WHATSAPP_WEBHOOK_URL or Meta Cloud API envs)');
    throw new Error('whatsapp provider not configured');
  }
}

@Injectable()
export class PushProvider implements ChannelProvider {
  readonly channel = 'push';
  private readonly logger = new Logger('Channel:push');

  isConfigured() {
    return Boolean(process.env.PUSH_WEBHOOK_URL || process.env.PUSH_KEY);
  }

  async send(msg: ChannelMessage) {
    if (process.env.PUSH_WEBHOOK_URL) {
      await postJson(process.env.PUSH_WEBHOOK_URL, {
        to: msg.to,
        title: msg.title,
        body: msg.body || '',
        data: msg.data,
      }, process.env.PUSH_WEBHOOK_TOKEN ? { authorization: `Bearer ${process.env.PUSH_WEBHOOK_TOKEN}` } : {});
      return { delivered: true, reference: 'push-webhook' };
    }
    if (process.env.PUSH_KEY && msg.to) {
      // Expo push tokens are public device tokens; PUSH_KEY acts as the gate
      // that enables real delivery in this deployment.
      const result: any = await postJson(
        'https://exp.host/--/api/v2/push/send',
        {
          to: msg.to,
          title: msg.title,
          body: msg.body || '',
          data: msg.data || {},
          sound: 'default',
        },
        process.env.PUSH_KEY ? { authorization: `Bearer ${process.env.PUSH_KEY}` } : {},
      );
      return { delivered: true, reference: this.reference(result) };
    }
    this.logger.warn('No push provider configured (PUSH_WEBHOOK_URL or PUSH_KEY)');
    throw new Error('push provider not configured');
  }

  private reference(raw: any) {
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return parsed?.data?.id ? String(parsed.data.id) : 'push';
    } catch {
      return 'push';
    }
  }
}
