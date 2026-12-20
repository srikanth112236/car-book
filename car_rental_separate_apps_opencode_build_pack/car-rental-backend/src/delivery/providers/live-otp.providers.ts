import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { OtpChannel, OtpProvider, SendOtpInput, SendOtpResult } from './provider.interfaces';

/**
 * Live OTP providers (Chunk 8.4): MSG91 flow API and Twilio Messages API.
 * Production requires API key + sender ID + DLT template ID; WhatsApp OTP
 * additionally requires a WhatsApp template ID and fails closed when missing.
 * Provider secrets/tokens are never logged; failures/timeouts/invalid
 * responses fail closed with 503 OTP_PROVIDER_UNAVAILABLE.
 */

export const DELIVERY_OTP_DEFAULT_TIMEOUT_MS = 15000;
export const MSG91_FLOW_URL = 'https://control.msg91.com/api/v5/flow/';
export const TWILIO_MESSAGES_BASE_URL = 'https://api.twilio.com/2010-04-01/Accounts';

export type LiveOtpProviderName = 'msg91' | 'twilio';
export const DELIVERY_OTP_LIVE_REQUIRED_ENV = [
  'DELIVERY_OTP_API_KEY',
  'DELIVERY_OTP_SENDER_ID',
  'DELIVERY_OTP_DLT_TEMPLATE_ID',
] as const;

export interface OtpConfigValidation {
  ok: boolean;
  missingEnv: string[];
  reason?: string;
}

type OtpFetch = (url: string, init?: any) => Promise<any>;
type OtpFetchResponse = {
  ok?: boolean;
  status?: number;
  text?: () => Promise<string>;
  json?: () => Promise<any>;
};

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function isPlaceholder(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    !value ||
    lower.includes('change-me') ||
    lower.includes('change_me') ||
    lower.includes('placeholder') ||
    lower.includes('dev-secret') ||
    lower.includes('your_') ||
    lower.includes('your-')
  );
}

export function validateLiveOtpConfig(
  selectedProvider: string,
  env: NodeJS.ProcessEnv = process.env,
): OtpConfigValidation {
  const selected = clean(selectedProvider || env?.DELIVERY_OTP_PROVIDER).toLowerCase();
  if (selected !== 'msg91' && selected !== 'twilio') {
    return { ok: false, missingEnv: [], reason: `UNSUPPORTED_PROVIDER:${selected || 'unset'}` };
  }
  const values: Record<string, string> = {
    DELIVERY_OTP_API_KEY: clean(env?.DELIVERY_OTP_API_KEY),
    DELIVERY_OTP_SENDER_ID: clean(env?.DELIVERY_OTP_SENDER_ID),
    DELIVERY_OTP_DLT_TEMPLATE_ID: clean(env?.DELIVERY_OTP_DLT_TEMPLATE_ID),
  };
  const missingEnv = DELIVERY_OTP_LIVE_REQUIRED_ENV.filter((name) => !values[name]);
  if (missingEnv.length) return { ok: false, missingEnv, reason: 'MISSING_PROVIDER_CREDENTIALS' };
  if (Object.values(values).some((value) => isPlaceholder(value))) {
    return { ok: false, missingEnv: [], reason: 'OTP_PLACEHOLDER_CREDENTIALS' };
  }
  const whatsappTemplate = clean(env?.DELIVERY_OTP_WHATSAPP_TEMPLATE_ID);
  if (whatsappTemplate && isPlaceholder(whatsappTemplate)) {
    return { ok: false, missingEnv: [], reason: 'OTP_PLACEHOLDER_WHATSAPP_TEMPLATE' };
  }
  if (selected === 'twilio') {
    const apiKey = values.DELIVERY_OTP_API_KEY;
    const separator = apiKey.indexOf(':');
    if (separator <= 0 || separator === apiKey.length - 1) {
      return { ok: false, missingEnv: [], reason: 'TWILIO_CREDENTIALS_FORMAT_INVALID' };
    }
  }
  return { ok: true, missingEnv: [] };
}

function otpUnavailable(provider: string, reason: string, extra: Record<string, any> = {}): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'OTP_PROVIDER_UNAVAILABLE',
    provider,
    reason,
    message: 'OTP provider is unavailable; no OTP was delivered',
    ...extra,
  });
}

function safeCode(value: unknown): string {
  const text = clean(value);
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(text) ? text : 'PROVIDER_ERROR';
}

function validateOtpInput(input: SendOtpInput): { phone: string; code: string; channel: OtpChannel; purpose: string } {
  const phone = clean(input?.phone);
  if (!/^[6-9][0-9]{9}$/.test(phone)) {
    throw new BadRequestException({ code: 'OTP_PHONE_INVALID', message: 'phone must be a 10-digit Indian mobile' });
  }
  const code = clean(input?.code);
  if (!/^[0-9]{4,6}$/.test(code)) {
    throw new BadRequestException({ code: 'OTP_CODE_INVALID', message: 'code must be 4-6 numeric digits' });
  }
  const channel = input?.channel === 'whatsapp' ? 'whatsapp' : 'sms';
  const purpose = clean(input?.purpose || 'otp').slice(0, 80) || 'otp';
  return { phone, code, channel, purpose };
}

function parseJson(text: string): any {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function timeoutMs(env: NodeJS.ProcessEnv): number {
  const raw = Number(env?.DELIVERY_OTP_TIMEOUT_MS);
  return Number.isFinite(raw) ? Math.min(60000, Math.max(1000, Math.trunc(raw))) : DELIVERY_OTP_DEFAULT_TIMEOUT_MS;
}

abstract class LiveOtpProviderBase implements OtpProvider {
  abstract readonly name: string;
  readonly live: boolean;
  readonly devMode = false;
  protected readonly validation: OtpConfigValidation;
  protected readonly timeoutMs: number;
  protected readonly fetchImpl: OtpFetch | null;

  protected constructor(
    providerName: string,
    protected readonly env: NodeJS.ProcessEnv,
    options: { fetchImpl?: OtpFetch } = {},
  ) {
    this.validation = validateLiveOtpConfig(providerName, env);
    this.live = this.validation.ok;
    this.timeoutMs = timeoutMs(env);
    this.fetchImpl =
      options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  }

  protected assertConfigured(): void {
    if (!this.validation.ok) {
      throw otpUnavailable(this.name, this.validation.reason || 'OTP_PROVIDER_NOT_CONFIGURED', {
        missingEnv: this.validation.missingEnv,
      });
    }
    if (!this.fetchImpl) throw otpUnavailable(this.name, 'FETCH_UNAVAILABLE');
  }

  protected async requestJson(url: string, init: Record<string, any>): Promise<{ data: any; text: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = (await this.fetchImpl!(url, {
        ...init,
        signal: controller.signal,
      })) as OtpFetchResponse;
      const text =
        typeof response?.text === 'function'
          ? await response.text().catch(() => '')
          : typeof response?.json === 'function'
            ? JSON.stringify(await response.json().catch(() => null))
            : '';
      const data = parseJson(text);
      if (!response?.ok) {
        const code = data?.error?.code ?? data?.error?.message ?? data?.code ?? data?.message ?? data?.type;
        throw otpUnavailable(
          this.name,
          `HTTP_${Number(response?.status) || 0}:${safeCode(code)}`,
          { providerStatus: Number(response?.status) || 0 },
        );
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw otpUnavailable(this.name, 'INVALID_PROVIDER_RESPONSE');
      }
      return { data, text };
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error?.name === 'AbortError') throw otpUnavailable(this.name, 'TIMEOUT');
      throw otpUnavailable(this.name, 'NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }

  abstract sendOtp(input: SendOtpInput): Promise<SendOtpResult>;
}

/** MSG91 flow API adapter (template_id = DLT template for SMS, WhatsApp template for WhatsApp). */
export class Msg91OtpProvider extends LiveOtpProviderBase {
  readonly name = 'msg91';
  private readonly apiKey: string;
  private readonly senderId: string;
  private readonly dltTemplateId: string;
  private readonly whatsappTemplateId: string;

  constructor(env: NodeJS.ProcessEnv = process.env, options: { fetchImpl?: OtpFetch } = {}) {
    super('msg91', env, options);
    this.apiKey = clean(env?.DELIVERY_OTP_API_KEY);
    this.senderId = clean(env?.DELIVERY_OTP_SENDER_ID);
    this.dltTemplateId = clean(env?.DELIVERY_OTP_DLT_TEMPLATE_ID);
    this.whatsappTemplateId = clean(env?.DELIVERY_OTP_WHATSAPP_TEMPLATE_ID);
  }

  async sendOtp(input: SendOtpInput): Promise<SendOtpResult> {
    this.assertConfigured();
    const valid = validateOtpInput(input);
    const templateId = valid.channel === 'whatsapp' ? this.whatsappTemplateId : this.dltTemplateId;
    if (!templateId) {
      throw otpUnavailable(this.name, 'WHATSAPP_TEMPLATE_NOT_CONFIGURED');
    }
    const { data } = await this.requestJson(MSG91_FLOW_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authkey: this.apiKey,
      },
      body: JSON.stringify({
        template_id: templateId,
        sender: this.senderId,
        short_url: '0',
        recipients: [
          {
            mobiles: `91${valid.phone}`,
            otp: valid.code,
            purpose: valid.purpose,
            channel: valid.channel,
          },
        ],
      }),
    });
    const status = clean(data?.type || data?.status).toLowerCase();
    if (status && status !== 'success') {
      throw otpUnavailable(this.name, `MSG91_${safeCode(status)}`);
    }
    const messageId =
      clean(data?.request_id) ||
      clean(data?.message_id) ||
      clean(data?.messageId) ||
      clean(data?.id) ||
      '';
    if (data?.hasError === true || !messageId) {
      throw otpUnavailable(this.name, 'INVALID_PROVIDER_RESPONSE');
    }
    return {
      delivered: true,
      provider: this.name,
      channel: valid.channel,
      messageId,
      devMode: false,
    };
  }
}

/**
 * Twilio Messages API adapter. `DELIVERY_OTP_API_KEY` must be
 * `<AccountSid>:<AuthToken>`; `DELIVERY_OTP_SENDER_ID` is a From number or a
 * Messaging Service SID (`MG...`). WhatsApp uses ContentSid/template; SMS uses
 * a ContentSid when the DLT template id is a Twilio `HX...` content SID,
 * otherwise a plain Body message.
 */
export class TwilioOtpProvider extends LiveOtpProviderBase {
  readonly name = 'twilio';
  private readonly accountSid: string;
  private readonly authToken: string;
  private readonly senderId: string;
  private readonly dltTemplateId: string;
  private readonly whatsappTemplateId: string;

  constructor(env: NodeJS.ProcessEnv = process.env, options: { fetchImpl?: OtpFetch } = {}) {
    super('twilio', env, options);
    const apiKey = clean(env?.DELIVERY_OTP_API_KEY);
    const separator = apiKey.indexOf(':');
    this.accountSid = separator > 0 ? apiKey.slice(0, separator) : '';
    this.authToken = separator > 0 ? apiKey.slice(separator + 1) : '';
    this.senderId = clean(env?.DELIVERY_OTP_SENDER_ID);
    this.dltTemplateId = clean(env?.DELIVERY_OTP_DLT_TEMPLATE_ID);
    this.whatsappTemplateId = clean(env?.DELIVERY_OTP_WHATSAPP_TEMPLATE_ID);
  }

  async sendOtp(input: SendOtpInput): Promise<SendOtpResult> {
    this.assertConfigured();
    const valid = validateOtpInput(input);
    const form = new URLSearchParams();
    if (valid.channel === 'whatsapp') {
      if (!this.whatsappTemplateId) throw otpUnavailable(this.name, 'WHATSAPP_TEMPLATE_NOT_CONFIGURED');
      const from = this.senderId.startsWith('whatsapp:') ? this.senderId : `whatsapp:${this.senderId}`;
      form.set('To', `whatsapp:+91${valid.phone}`);
      form.set('From', from);
      form.set('ContentSid', this.whatsappTemplateId);
      form.set('ContentVariables', JSON.stringify({ '1': valid.code }));
    } else {
      form.set('To', `+91${valid.phone}`);
      if (this.senderId.startsWith('MG')) {
        form.set('MessagingServiceSid', this.senderId);
      } else {
        form.set('From', this.senderId);
      }
      if (/^HX[A-Za-z0-9_-]{8,}$/.test(this.dltTemplateId)) {
        form.set('ContentSid', this.dltTemplateId);
        form.set('ContentVariables', JSON.stringify({ '1': valid.code }));
      } else {
        form.set('Body', `Your WheelHouse OTP is ${valid.code}. Do not share it with anyone.`);
      }
    }
    const url = `${TWILIO_MESSAGES_BASE_URL}/${encodeURIComponent(this.accountSid)}/Messages.json`;
    const { data } = await this.requestJson(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${Buffer.from(`${this.accountSid}:${this.authToken}`).toString('base64')}`,
      },
      body: form.toString(),
    });
    const sid = clean(data?.sid);
    const status = clean(data?.status).toLowerCase();
    if (!sid || ['failed', 'undelivered', 'canceled'].includes(status)) {
      throw otpUnavailable(this.name, orderingReason(data, status));
    }
    return {
      delivered: true,
      provider: this.name,
      channel: valid.channel,
      messageId: sid,
      devMode: false,
    };
  }
}

function orderingReason(data: any, status: string): string {
  const errorCode = clean(data?.code ?? data?.error_code);
  if (errorCode) return `TWILIO_${safeCode(errorCode)}`;
  if (status) return `TWILIO_${safeCode(status.toUpperCase())}`;
  return 'INVALID_PROVIDER_RESPONSE';
}

export function createLiveOtpProvider(
  selectedProvider: string,
  env: NodeJS.ProcessEnv = process.env,
  options: { fetchImpl?: OtpFetch } = {},
): OtpProvider {
  const selected = clean(selectedProvider || env?.DELIVERY_OTP_PROVIDER).toLowerCase();
  if (selected === 'msg91') return new Msg91OtpProvider(env, options);
  if (selected === 'twilio') return new TwilioOtpProvider(env, options);
  throw new Error(`Unsupported live OTP provider: ${selected || 'unset'}`);
}
