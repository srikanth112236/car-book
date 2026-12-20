import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  HttpDeliveryMessagingTransport,
  validateHttpDeliveryMessagingConfig,
} from './http-delivery-messaging.transport';

export type DeliveryMessagingChannel = 'sms' | 'whatsapp';

export interface DeliveryMessagingInput {
  channel: DeliveryMessagingChannel;
  to: string;
  title: string;
  body?: string;
  notificationId: string;
  eventSeq?: number;
  data?: Record<string, any>;
}

export interface DeliveryMessagingResult {
  delivered: boolean;
  provider: string;
  messageId: string;
  devMode: boolean;
  invalidToken?: boolean;
}

export interface DeliveryMessagingTransport {
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  send(input: DeliveryMessagingInput): Promise<DeliveryMessagingResult>;
}

/**
 * Deterministic dev adapter for SMS/WhatsApp OTP/link fallback (Chunk 4.5).
 * Numbers containing `invalid-phone` simulate permanent provider rejection.
 * Never selected in production (production fails closed until Track 8.4).
 */
@Injectable()
export class DevDeliveryMessagingTransport implements DeliveryMessagingTransport {
  readonly name = 'dev-sms-whatsapp';
  readonly live = false;
  readonly devMode = true;
  private readonly sent: DeliveryMessagingInput[] = [];

  async send(input: DeliveryMessagingInput): Promise<DeliveryMessagingResult> {
    const digest = createHash('sha1')
      .update(`${input.notificationId}|${input.channel}|${input.to}`)
      .digest('hex')
      .slice(0, 12);
    const invalidToken = String(input.to || '').includes('invalid-phone');
    if (!invalidToken) this.sent.push({ ...input });
    return {
      delivered: !invalidToken,
      provider: `${this.name}:${input.channel}`,
      messageId: `dev-msg-${digest}`,
      devMode: true,
      invalidToken,
    };
  }

  recent(): DeliveryMessagingInput[] {
    return [...this.sent];
  }
}

export class UnavailableDeliveryMessagingTransport implements DeliveryMessagingTransport {
  readonly name = 'unavailable-sms-whatsapp';
  readonly live = false;
  readonly devMode = false;

  constructor(
    readonly reason = 'LIVE_ADAPTER_NOT_IMPLEMENTED',
    readonly missingEnv: string[] = [],
  ) {}

  async send(_input: DeliveryMessagingInput): Promise<DeliveryMessagingResult> {
    throw new ServiceUnavailableException({
      code: 'PROVIDER_NOT_CONFIGURED',
      provider: 'sms-whatsapp',
      reason: this.reason,
      missingEnv: this.missingEnv,
      message: `Delivery SMS/WhatsApp fallback provider is not configured: ${this.reason}`,
    });
  }
}

export function createDeliveryMessagingTransport(
  env: NodeJS.ProcessEnv = process.env,
  options: { fetchImpl?: (url: string, init?: any) => Promise<any> } = {},
): DeliveryMessagingTransport {
  const production = String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
  const selected = String(env?.DELIVERY_MESSAGING_PROVIDER || 'dev').trim().toLowerCase();
  if (selected === 'http' || selected === 'provider') {
    const validation = validateHttpDeliveryMessagingConfig(env);
    if (validation.ok) return new HttpDeliveryMessagingTransport(env, options);
    return new UnavailableDeliveryMessagingTransport(
      validation.reason || 'MESSAGING_PROVIDER_NOT_CONFIGURED',
      validation.missingEnv,
    );
  }
  if (selected === 'dev' || selected === 'noop') {
    if (production) return new UnavailableDeliveryMessagingTransport('DEV_ADAPTER_DISABLED_IN_PRODUCTION');
    return new DevDeliveryMessagingTransport();
  }
  return new UnavailableDeliveryMessagingTransport(`UNSUPPORTED_PROVIDER:${selected}`);
}

export const DELIVERY_MESSAGING_TRANSPORT = Symbol('DELIVERY_MESSAGING_TRANSPORT');
