import { ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  PushTransport,
  PushTransportInput,
  PushTransportKind,
  PushTransportResult,
} from './provider.interfaces';

export const PUSH_TRANSPORT_KINDS: PushTransportKind[] = ['webpush', 'fcm', 'apns'];

/**
 * Deterministic dev push transport (Chunk 4.5). Each transport keeps its own
 * bounded send log so tests/ops can verify which platform transport carried a
 * message. Tokens containing `invalid-token` simulate a permanent provider
 * rejection so the notification dispatcher prunes the stored token.
 */
export class DevPushTransport implements PushTransport {
  readonly live = false;
  readonly devMode = true;
  private readonly sent: PushTransportInput[] = [];

  constructor(
    readonly kind: PushTransportKind,
    readonly name: string,
  ) {}

  async send(input: PushTransportInput): Promise<PushTransportResult> {
    const digest = createHash('sha1')
      .update(`${input.notificationId}|${this.kind}|${input.token}|${input.event}`)
      .digest('hex')
      .slice(0, 12);
    const invalidToken = String(input.token || '').includes('invalid-token');
    if (!invalidToken) this.sent.push({ ...input, data: input.data ? { ...input.data } : undefined });
    return {
      delivered: !invalidToken,
      transport: this.kind,
      provider: this.name,
      messageId: `${this.name}-${digest}`,
      devMode: true,
      invalidToken,
    };
  }

  recent(): PushTransportInput[] {
    return this.sent.map((entry) => ({ ...entry }));
  }
}

export function createDevPushTransports(): Record<PushTransportKind, DevPushTransport> {
  return {
    webpush: new DevPushTransport('webpush', 'dev-webpush'),
    fcm: new DevPushTransport('fcm', 'dev-fcm'),
    apns: new DevPushTransport('apns', 'dev-apns'),
  };
}

/**
 * Fail-closed transport used outside dev/test when a live adapter has not been
 * wired yet (Track 8.4). Never silently accepts a push in production.
 */
export class UnavailablePushTransport implements PushTransport {
  readonly live = false;
  readonly devMode = false;

  constructor(
    readonly kind: PushTransportKind,
    readonly reason = 'LIVE_ADAPTER_NOT_IMPLEMENTED',
    readonly missingEnv: string[] = [],
  ) {}

  get name(): string {
    return `${this.kind}-unavailable`;
  }

  async send(_input: PushTransportInput): Promise<PushTransportResult> {
    throw new ServiceUnavailableException({
      code: 'PROVIDER_NOT_CONFIGURED',
      provider: `push:${this.kind}`,
      reason: this.reason,
      missingEnv: this.missingEnv,
      message: `Delivery push transport "${this.kind}" is not available: ${this.reason}`,
    });
  }
}

export function createUnavailablePushTransports(
  reason = 'LIVE_ADAPTER_NOT_IMPLEMENTED',
  missingEnv: string[] = [],
): Record<PushTransportKind, PushTransport> {
  return {
    webpush: new UnavailablePushTransport('webpush', reason, missingEnv),
    fcm: new UnavailablePushTransport('fcm', reason, missingEnv),
    apns: new UnavailablePushTransport('apns', reason, missingEnv),
  };
}
