/**
 * Pure rules for rider masked chat + masked call sessions (Chunk 5.8 gap closure).
 *
 * Privacy invariants:
 *  - Chat/call responses, audit rows and realtime events never include the
 *    customer's or rider's raw phone number.
 *  - Call sessions return only a masked relay number from the selected
 *    MaskedCallProvider port (see `../providers/masked-call.provider.ts`).
 *    Provider selection is explicit via `DELIVERY_MASKED_CALL_PROVIDER`:
 *    `none` (default) fails closed, `stub` is non-production only and returns a
 *    labelled non-dialable placeholder, and no live carrier adapter is wired
 *    yet. Static relay-number pools are not treated as a live provider.
 */

export const RIDER_CHAT_TEXT_MAX = 1000;
export const RIDER_CHAT_QUICK_REPLY_MAX = 80;
export const RIDER_CHAT_MAX_MESSAGES = 100;
export const RIDER_CALL_MAX_SESSIONS = 20;

export const RIDER_CHAT_OPEN_STATUSES = [
  'rider_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'picked_up',
  'in_transit',
  'arrived_drop',
  'rto_in_progress',
] as const;

export const RIDER_CHAT_SENDER_ROLES = ['rider', 'customer', 'support', 'system'] as const;
export type RiderChatSenderRole = (typeof RIDER_CHAT_SENDER_ROLES)[number];

export const RIDER_CALL_PURPOSES = ['pickup', 'drop', 'support'] as const;
export type RiderCallPurpose = (typeof RIDER_CALL_PURPOSES)[number];

export const DEFAULT_CALL_SESSION_TTL_SEC = 900;
export const MIN_CALL_SESSION_TTL_SEC = 60;
export const MAX_CALL_SESSION_TTL_SEC = 3600;

/**
 * Deliberately non-dialable placeholder used only by the non-production stub
 * masked-call provider. `devMode: true` is returned with it.
 */
export const DEV_MASKED_CALL_NUMBER = '+910000000000';

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sanitizeText(value: unknown): string {
  let out = '';
  for (const char of String(value ?? '')) {
    const code = char.charCodeAt(0);
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)) {
      out += char;
    }
  }
  return out.trim();
}

export interface ChatMessageInputResult {
  ok: boolean;
  error?: 'CHAT_TEXT_REQUIRED' | 'CHAT_TEXT_TOO_LONG' | 'CHAT_QUICK_REPLY_TOO_LONG';
  text?: string;
  quickReply?: string;
}

export function normalizeRiderChatMessageInput(input: {
  text?: unknown;
  quickReply?: unknown;
} | null | undefined): ChatMessageInputResult {
  const text = sanitizeText(input?.text);
  if (!text) return { ok: false, error: 'CHAT_TEXT_REQUIRED' };
  if (text.length > RIDER_CHAT_TEXT_MAX) return { ok: false, error: 'CHAT_TEXT_TOO_LONG' };
  const quickReplyRaw = clean(input?.quickReply);
  if (quickReplyRaw.length > RIDER_CHAT_QUICK_REPLY_MAX) {
    return { ok: false, error: 'CHAT_QUICK_REPLY_TOO_LONG' };
  }
  const quickReply = sanitizeText(quickReplyRaw);
  return { ok: true, text, ...(quickReply ? { quickReply } : {}) };
}

export function isJobChatOpen(status: unknown): boolean {
  return (RIDER_CHAT_OPEN_STATUSES as readonly string[]).includes(clean(status).toLowerCase());
}

export function isRiderCallPurpose(value: unknown): value is RiderCallPurpose {
  return (RIDER_CALL_PURPOSES as readonly string[]).includes(clean(value));
}

export function isRiderChatSenderRole(value: unknown): value is RiderChatSenderRole {
  return (RIDER_CHAT_SENDER_ROLES as readonly string[]).includes(clean(value));
}

export interface PublicRiderChatMessage {
  messageId: string;
  jobId: string;
  senderRole: RiderChatSenderRole;
  text: string;
  quickReply?: string;
  createdAt: string;
}

function toIso(value: unknown): string | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
  }
  return null;
}

/** Project a persisted chat row to the safe public DTO (drops internal senderId etc.). */
export function toPublicRiderChatMessage(raw: any): PublicRiderChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const text = sanitizeText(raw.text);
  if (!text) return null;
  const createdAt = toIso(raw.createdAt ?? raw.at);
  if (!createdAt) return null;
  const senderRole: RiderChatSenderRole = isRiderChatSenderRole(raw.senderRole)
    ? (clean(raw.senderRole) as RiderChatSenderRole)
    : 'system';
  const messageId = clean(raw.messageId);
  const jobId = clean(raw.jobId);
  if (!messageId || !jobId) return null;
  const quickReply = sanitizeText(raw.quickReply);
  return {
    messageId,
    jobId,
    senderRole,
    text,
    ...(quickReply ? { quickReply } : {}),
    createdAt,
  };
}

export function listPublicChatMessages(rawMessages: unknown): PublicRiderChatMessage[] {
  if (!Array.isArray(rawMessages)) return [];
  const messages: PublicRiderChatMessage[] = [];
  for (const raw of rawMessages) {
    const message = toPublicRiderChatMessage(raw);
    if (message) messages.push(message);
  }
  messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.messageId.localeCompare(b.messageId));
  return messages.slice(-RIDER_CHAT_MAX_MESSAGES);
}

export function resolveMaskedCallSessionTtlSec(env: NodeJS.ProcessEnv | undefined): number {
  const raw = env?.DELIVERY_MASKED_CALL_SESSION_TTL_SEC;
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_CALL_SESSION_TTL_SEC;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_CALL_SESSION_TTL_SEC;
  return clamp(parsed, MIN_CALL_SESSION_TTL_SEC, MAX_CALL_SESSION_TTL_SEC);
}


