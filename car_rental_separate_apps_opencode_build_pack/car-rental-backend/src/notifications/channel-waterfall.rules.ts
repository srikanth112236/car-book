export type WaterfallChannel =
  | 'in_app_socket'
  | 'notifee_push'
  | 'whatsapp'
  | 'sms'
  | 'ivr'
  | 'in_app_inbox'
  | 'none';

export interface WaterfallInput {
  eventKey: string;
  priority: 'critical' | 'high' | 'normal' | 'promo';
  acknowledged: boolean;
  appForeground: boolean;
  socketConnected: boolean;
  pushEnabled: boolean;
  promoChannelMuted: boolean;
  pushSentAtMs?: number | null;
  nowMs: number;
  escalationWaitMs?: number;
  whatsappOptedIn: boolean;
  smsAvailable: boolean;
  ivrAvailable: boolean;
  fallbackAlreadySent: boolean;
}

export interface WaterfallDecision {
  channel: WaterfallChannel;
  reason: string;
  escalated: boolean;
}

const DEFAULT_ESCALATION_WAIT_MS = 2 * 60 * 1000;

export function decideWaterfallChannel(input: WaterfallInput): WaterfallDecision {
  if (input.acknowledged) {
    return { channel: 'none', reason: 'already_acknowledged', escalated: false };
  }

  // 1. Free instant in-app banner if user is actively looking at the app
  if (input.appForeground && input.socketConnected) {
    return { channel: 'in_app_socket', reason: 'foreground_socket_active', escalated: false };
  }

  // 2. Shift muted promo notifications to in-app inbox instead of OS tray spam
  if (input.priority === 'promo' && input.promoChannelMuted) {
    return { channel: 'in_app_inbox', reason: 'promo_channel_muted', escalated: false };
  }

  // 3. First background attempt: free Notifee rich push
  if (!input.pushSentAtMs && input.pushEnabled) {
    return { channel: 'notifee_push', reason: 'primary_push_attempt', escalated: false };
  }

  // 4. Paid escalation strictly reserved for critical unopened alerts after wait window
  if (input.priority !== 'critical') {
    return { channel: 'none', reason: 'no_escalation_for_non_critical', escalated: false };
  }
  if (input.fallbackAlreadySent) {
    return { channel: 'none', reason: 'fallback_already_sent', escalated: false };
  }

  const waitMs = input.escalationWaitMs ?? DEFAULT_ESCALATION_WAIT_MS;
  const waitedEnough =
    !input.pushEnabled ||
    (typeof input.pushSentAtMs === 'number' && input.nowMs - input.pushSentAtMs >= waitMs);

  if (!waitedEnough) {
    return { channel: 'none', reason: 'waiting_for_push_ack', escalated: false };
  }

  if (input.eventKey.startsWith('safety.sos') && input.ivrAvailable) {
    return { channel: 'ivr', reason: 'critical_sos_ivr_escalation', escalated: true };
  }
  if (input.whatsappOptedIn) {
    return { channel: 'whatsapp', reason: 'critical_unopened_whatsapp', escalated: true };
  }
  if (input.smsAvailable) {
    return { channel: 'sms', reason: 'critical_unopened_sms', escalated: true };
  }

  return { channel: 'none', reason: 'no_escalation_channel_available', escalated: false };
}
