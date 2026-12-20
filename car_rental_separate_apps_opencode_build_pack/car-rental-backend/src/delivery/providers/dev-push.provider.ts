import { PushMessageInput, PushMessageResult, PushProvider, PushTransport, PushTransportKind } from './provider.interfaces';
import { createDevPushTransports } from './push-transports.provider';

/**
 * Deterministic push adapter; routes to the Web Push / FCM / APNs dev transport
 * selected by the bound device platform (or endpoint prefix) and records recent
 * sends in memory for tests/ops inspection.
 *
 * Never selected in production (see delivery-provider-config.ts fail-closed).
 */
export class DevPushProvider implements PushProvider {
  readonly name = 'dev-push';
  readonly live = false;
  readonly devMode = true;
  private readonly sent: PushMessageInput[] = [];
  private readonly transports: Record<PushTransportKind, PushTransport>;

  constructor(transports: Record<PushTransportKind, PushTransport> = createDevPushTransports()) {
    this.transports = transports;
  }

  transportFor(input: PushMessageInput): PushTransportKind {
    if (input.transport && this.transports[input.transport]) return input.transport;
    const endpoint = String(input.endpoint || '').trim().toLowerCase();
    if (endpoint.startsWith('fcm:') || endpoint.startsWith('fcm/')) return 'fcm';
    if (endpoint.startsWith('apns:') || endpoint.startsWith('apns/')) return 'apns';
    const platform = String(input.data?.platform || '').trim().toLowerCase();
    if (platform === 'android') return 'fcm';
    if (platform === 'ios') return 'apns';
    return 'webpush';
  }

  transport(kind: PushTransportKind): PushTransport {
    return this.transports[kind];
  }

  async send(input: PushMessageInput): Promise<PushMessageResult> {
    const kind = this.transportFor(input);
    const priority = input.data?.priority as 'normal' | 'high' | 'critical' | undefined;
    const result = await this.transports[kind].send({
      token: input.endpoint,
      title: input.title,
      body: input.body,
      event: input.event,
      notificationId: input.notificationId,
      eventSeq: input.eventSeq,
      priority,
      sound: input.data?.sound === 'true' || input.data?.sound === 'critical' || input.data?.sound === 'default',
      dataOnly: input.data?.pushDataOnly === 'true' || input.data?.pushDataOnly === '1',
      data: input.data,
    });
    const recorded: PushMessageInput = { ...input, transport: kind };
    if (result.delivered) this.sent.push(recorded);
    return {
      delivered: result.delivered,
      provider: result.provider,
      messageId: result.messageId,
      devMode: true,
      invalidToken: result.invalidToken,
      transport: result.transport,
    };
  }

  recent(): PushMessageInput[] {
    return [...this.sent];
  }
}
