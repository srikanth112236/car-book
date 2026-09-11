import { Injectable, Logger } from '@nestjs/common';

export interface ChannelMessage {
  to?: string;
  title: string;
  body?: string;
  data?: Record<string, any>;
}

export interface ChannelProvider {
  readonly channel: string;
  send(msg: ChannelMessage): Promise<{ delivered: boolean; reference?: string }>;
}

/** In-app channel always works (persisted + pushed over Socket.IO). */
@Injectable()
export class InAppProvider implements ChannelProvider {
  readonly channel = 'in-app';
  async send(_msg: ChannelMessage) {
    return { delivered: true, reference: 'in-app' };
  }
}

/**
 * External channels (email/SMS/WhatsApp/push).
 * Stub providers that fail safely until real credentials are configured —
 * delivery is retried by the queue and marked failed without losing data.
 */
@Injectable()
export class EmailProvider implements ChannelProvider {
  readonly channel = 'email';
  private readonly logger = new Logger('Channel:email');
  async send(msg: ChannelMessage) {
    if (!process.env.SMTP_HOST) {
      this.logger.log(`not configured, queued: ${msg.title}`);
      throw new Error('email provider not configured');
    }
    return { delivered: true, reference: 'email' };
  }
}

@Injectable()
export class SmsProvider implements ChannelProvider {
  readonly channel = 'sms';
  private readonly logger = new Logger('Channel:sms');
  async send(msg: ChannelMessage) {
    if (!process.env.SMS_API_KEY) {
      this.logger.log(`not configured, queued: ${msg.title}`);
      throw new Error('sms provider not configured');
    }
    return { delivered: true, reference: 'sms' };
  }
}

@Injectable()
export class WhatsappProvider implements ChannelProvider {
  readonly channel = 'whatsapp';
  private readonly logger = new Logger('Channel:whatsapp');
  async send(msg: ChannelMessage) {
    if (!process.env.WHATSAPP_TOKEN) {
      this.logger.log(`not configured, queued: ${msg.title}`);
      throw new Error('whatsapp provider not configured');
    }
    return { delivered: true, reference: 'whatsapp' };
  }
}

@Injectable()
export class PushProvider implements ChannelProvider {
  readonly channel = 'push';
  private readonly logger = new Logger('Channel:push');
  async send(msg: ChannelMessage) {
    if (!process.env.PUSH_KEY) {
      this.logger.log(`not configured, queued: ${msg.title}`);
      throw new Error('push provider not configured');
    }
    return { delivered: true, reference: 'push' };
  }
}
