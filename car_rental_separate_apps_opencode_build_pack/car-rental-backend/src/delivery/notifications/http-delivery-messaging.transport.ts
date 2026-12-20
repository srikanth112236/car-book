import { ServiceUnavailableException } from '@nestjs/common';
import type {
  DeliveryMessagingInput,
  DeliveryMessagingResult,
  DeliveryMessagingTransport,
} from './delivery-messaging.transport';

/**
 * Generic live HTTP SMS/WhatsApp DLT fallback transport (Chunk 8.4).
 * Selected by `DELIVERY_MESSAGING_PROVIDER=http|provider`; production requires
 * HTTPS base URL, non-placeholder API key and both SMS DLT + WhatsApp template
 * IDs. Calls `POST {base}/sms` or `/whatsapp` with idempotency header, strict
 * response validation, fail-closed 503 MESSAGING_PROVIDER_UNAVAILABLE on
 * errors/timeouts/invalid bodies. Keys/template contents are never logged.
 */

export const DELIVERY_MESSAGING_DEFAULT_TIMEOUT_MS = 15000;
export const HTTP_DELIVERY_MESSAGING_REQUIRED_ENV = [
  'DELIVERY_MESSAGING_BASE_URL',
  'DELIVERY_MESSAGING_API_KEY',
  'DELIVERY_MESSAGING_SMS_TEMPLATE_ID',
  'DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID',
] as const;

export interface DeliveryMessagingConfigValidation {
  ok: boolean;
  missingEnv: string[];
  reason?: string;
}

type MessagingFetch = (url: string, init?: any) => Promise<any>;
type MessagingFetchResponse = {
  ok?: boolean;
  status?: number;
  text?: () => Promise<string>;
  json?: () => Promise<any>;
};

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function isProduction(env: NodeJS.ProcessEnv): boolean {
  return clean(env?.NODE_ENV).toLowerCase() === 'production';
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

function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export function validateHttpDeliveryMessagingConfig(
  env: NodeJS.ProcessEnv = process.env,
): DeliveryMessagingConfigValidation {
  const values: Record<string, string> = {
    DELIVERY_MESSAGING_BASE_URL: clean(env?.DELIVERY_MESSAGING_BASE_URL),
    DELIVERY_MESSAGING_API_KEY: clean(env?.DELIVERY_MESSAGING_API_KEY),
    DELIVERY_MESSAGING_SMS_TEMPLATE_ID: clean(env?.DELIVERY_MESSAGING_SMS_TEMPLATE_ID),
    DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID: clean(env?.DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID),
  };
  const missingEnv = HTTP_DELIVERY_MESSAGING_REQUIRED_ENV.filter((name) => !values[name]);
  if (missingEnv.length) return { ok: false, missingEnv, reason: 'MISSING_PROVIDER_CREDENTIALS' };
  if (Object.values(values).some((value) => isPlaceholder(value))) {
    return { ok: false, missingEnv: [], reason: 'MESSAGING_PLACEHOLDER_CREDENTIALS' };
  }
  const parsed = parseHttpUrl(values.DELIVERY_MESSAGING_BASE_URL);
  if (!parsed) return { ok: false, missingEnv: [], reason: 'MESSAGING_INVALID_BASE_URL' };
  if (isProduction(env) && parsed.protocol !== 'https:') {
    return { ok: false, missingEnv: [], reason: 'MESSAGING_INSECURE_BASE_URL_IN_PRODUCTION' };
  }
  return { ok: true, missingEnv: [] };
}

function messagingUnavailable(reason: string, extra: Record<string, any> = {}): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'MESSAGING_PROVIDER_UNAVAILABLE',
    provider: 'sms-whatsapp',
    reason,
    message: 'Delivery SMS/WhatsApp provider is unavailable; no fallback message was sent',
    ...extra,
  });
}

function safeCode(value: unknown): string {
  const text = clean(value);
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(text) ? text : 'PROVIDER_ERROR';
}

export class HttpDeliveryMessagingTransport implements DeliveryMessagingTransport {
  readonly name = 'http-sms-whatsapp';
  readonly live: boolean;
  readonly devMode = false;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly smsTemplateId: string;
  private readonly whatsappTemplateId: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: MessagingFetch | null;
  private readonly validation: DeliveryMessagingConfigValidation;

  constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    options: { fetchImpl?: MessagingFetch } = {},
  ) {
    this.validation = validateHttpDeliveryMessagingConfig(env);
    this.live = this.validation.ok;
    this.baseUrl = clean(env?.DELIVERY_MESSAGING_BASE_URL).replace(/\/+$/, '');
    this.apiKey = clean(env?.DELIVERY_MESSAGING_API_KEY);
    this.smsTemplateId = clean(env?.DELIVERY_MESSAGING_SMS_TEMPLATE_ID);
    this.whatsappTemplateId = clean(env?.DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID);
    const rawTimeout = Number(env?.DELIVERY_MESSAGING_TIMEOUT_MS);
    this.timeoutMs = Number.isFinite(rawTimeout)
      ? Math.min(60000, Math.max(1000, Math.trunc(rawTimeout)))
      : DELIVERY_MESSAGING_DEFAULT_TIMEOUT_MS;
    this.fetchImpl =
      options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  }

  private assertConfigured(): void {
    if (!this.validation.ok) {
      throw messagingUnavailable(this.validation.reason || 'MESSAGING_PROVIDER_NOT_CONFIGURED', {
        missingEnv: this.validation.missingEnv,
      });
    }
    if (!this.fetchImpl) throw messagingUnavailable('FETCH_UNAVAILABLE');
  }

  async send(input: DeliveryMessagingInput): Promise<DeliveryMessagingResult> {
    this.assertConfigured();
    const to = clean(input?.to);
    if (!to) {
      throw messagingUnavailable('INVALID_RECIPIENT_INPUT');
    }
    const channel = input.channel === 'whatsapp' ? 'whatsapp' : 'sms';
    const templateId = channel === 'whatsapp' ? this.whatsappTemplateId : this.smsTemplateId;
    if (!templateId) throw messagingUnavailable('MESSAGING_TEMPLATE_NOT_CONFIGURED');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = (await this.fetchImpl(`${this.baseUrl}/${channel}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
          'x-idempotency-key': `${clean(input.notificationId)}:${channel}`.slice(0, 120),
        },
        body: JSON.stringify({
          to,
          channel,
          notificationId: clean(input.notificationId),
          eventSeq: input.eventSeq,
          title: clean(input.title).slice(0, 200),
          body: input.body ? String(input.body).slice(0, 1000) : undefined,
          templateId,
          data: input.data ?? {},
        }),
        signal: controller.signal,
      })) as MessagingFetchResponse;
      const text =
        typeof response?.text === 'function'
          ? await response.text().catch(() => '')
          : typeof response?.json === 'function'
            ? JSON.stringify(await response.json().catch(() => null))
            : '';
      let data: any = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      const errorCode = data?.error?.code ?? data?.error?.reason ?? data?.code;
      if (!response?.ok) {
        const invalidRecipient =
          Number(response?.status) === 400 ||
          Number(response?.status) === 422
            ? Boolean(data?.invalidToken === true || data?.invalidRecipient === true || /invalid.*(recipient|phone|number)/i.test(String(errorCode ?? '')))
            : false;
        if (invalidRecipient) {
          return {
            delivered: false,
            provider: `${this.name}:${channel}`,
            messageId: `invalid-${channel}`,
            devMode: false,
            invalidToken: true,
          };
        }
        throw messagingUnavailable(
          `HTTP_${Number(response?.status) || 0}:${safeCode(errorCode)}`,
          { providerStatus: Number(response?.status) || 0 },
        );
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw messagingUnavailable('INVALID_PROVIDER_RESPONSE');
      }
      if (data.invalidToken === true || data.invalidRecipient === true) {
        return {
          delivered: false,
          provider: clean(data.provider) || `${this.name}:${channel}`,
          messageId: clean(data.messageId) || `invalid-${channel}`,
          devMode: false,
          invalidToken: true,
        };
      }
      if (data.delivered !== true) {
        throw messagingUnavailable('INVALID_PROVIDER_RESPONSE');
      }
      const messageId = clean(data.messageId ?? data.message_id ?? data.id);
      if (!messageId) throw messagingUnavailable('INVALID_PROVIDER_RESPONSE');
      return {
        delivered: true,
        provider: clean(data.provider) || `${this.name}:${channel}`,
        messageId,
        devMode: false,
      };
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error?.name === 'AbortError') throw messagingUnavailable('TIMEOUT');
      throw messagingUnavailable('NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }
}
