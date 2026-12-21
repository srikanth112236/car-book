import { BadRequestException } from '@nestjs/common';

/**
 * Local Rides masked chat + masked call session pure rules (Phase 6.5).
 *
 * Privacy invariants:
 *  - Chat/call responses, audit rows and persisted embedded rows never contain
 *    raw customer/rider phone numbers, device fingerprints or provider secrets.
 *  - Call sessions return only a masked relay number from the configured
 *    provider port. Provider selection is explicit through
 *    `RIDES_MASKED_CALL_PROVIDER` (optional fallback `DELIVERY_MASKED_CALL_PROVIDER`
 *    so rides can reuse the same messaging/masked-call selection):
 *      `none` (default) fails closed; `stub` is non-production only and
 *      returns a labelled, non-dialable placeholder; `carrier` fails closed
 *      until a live carrier adapter is integrated.
 */

export const RIDE_CHAT_TEXT_MAX = 1000;
export const RIDE_CHAT_QUICK_REPLY_MAX = 80;
export const RIDE_CHAT_MAX_MESSAGES = 100;
export const RIDE_CALL_MAX_SESSIONS = 20;

export const RIDE_COMMUNICATION_OPEN_STATUSES = [
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
] as const;

export const RIDE_CHAT_SENDER_ROLES = ['customer', 'rider', 'support', 'system'] as const;
export type RideChatSenderRole = (typeof RIDE_CHAT_SENDER_ROLES)[number];

export const RIDE_CALL_PURPOSES = ['pickup', 'drop', 'support'] as const;
export type RideCallPurpose = (typeof RIDE_CALL_PURPOSES)[number];

export const RIDE_CALL_SESSION_TTL_DEFAULT_SEC = 900;
export const RIDE_CALL_SESSION_TTL_MIN_SEC = 60;
export const RIDE_CALL_SESSION_TTL_MAX_SEC = 3600;

/** Deliberately non-dialable placeholder used only by the non-production stub adapter. */
export const RIDE_DEV_MASKED_CALL_NUMBER = '+910000000000';
export const RIDE_DEV_MASKED_CALL_DISCLOSURE =
  'Dev masked-call stub: non-dialable placeholder; no live carrier call is bridged.';
export const RIDE_LIVE_MASKED_CALL_DISCLOSURE =
  'Masked relay call session; personal phone numbers are never exposed.';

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

export interface RideChatMessageInputResult {
  ok: boolean;
  error?: 'CHAT_TEXT_REQUIRED' | 'CHAT_TEXT_TOO_LONG' | 'CHAT_QUICK_REPLY_TOO_LONG';
  text?: string;
  quickReply?: string;
}

export function normalizeRideChatMessageInput(input: {
  text?: unknown;
  quickReply?: unknown;
} | null | undefined): RideChatMessageInputResult {
  const text = sanitizeText(input?.text);
  if (!text) return { ok: false, error: 'CHAT_TEXT_REQUIRED' };
  if (text.length > RIDE_CHAT_TEXT_MAX) return { ok: false, error: 'CHAT_TEXT_TOO_LONG' };
  const quickReplyRaw = clean(input?.quickReply);
  if (quickReplyRaw.length > RIDE_CHAT_QUICK_REPLY_MAX) {
    return { ok: false, error: 'CHAT_QUICK_REPLY_TOO_LONG' };
  }
  const quickReply = sanitizeText(quickReplyRaw);
  return { ok: true, text, ...(quickReply ? { quickReply } : {}) };
}

export function isRideCommunicationOpen(status: unknown): boolean {
  return (RIDE_COMMUNICATION_OPEN_STATUSES as readonly string[]).includes(clean(status).toLowerCase());
}

export function isRideCallPurpose(value: unknown): value is RideCallPurpose {
  return (RIDE_CALL_PURPOSES as readonly string[]).includes(clean(value));
}

export function isRideChatSenderRole(value: unknown): value is RideChatSenderRole {
  return (RIDE_CHAT_SENDER_ROLES as readonly string[]).includes(clean(value));
}

export function resolveRideCallSessionTtlSec(
  env: NodeJS.ProcessEnv | undefined,
  override?: number,
): number {
  const raw = override !== undefined ? override : env?.RIDES_MASKED_CALL_SESSION_TTL_SEC;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return RIDE_CALL_SESSION_TTL_DEFAULT_SEC;
  }
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return RIDE_CALL_SESSION_TTL_DEFAULT_SEC;
  return clamp(parsed, RIDE_CALL_SESSION_TTL_MIN_SEC, RIDE_CALL_SESSION_TTL_MAX_SEC);
}

function toIso(value: unknown): string | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
  }
  return null;
}

export interface PublicRideChatMessage {
  messageId: string;
  rideId: string;
  senderRole: RideChatSenderRole;
  text: string;
  quickReply?: string;
  createdAt: string;
}

/** Project a persisted chat row to the safe public DTO (drops internal senderId). */
export function toPublicRideChatMessage(raw: any): PublicRideChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const text = sanitizeText(raw.text);
  if (!text) return null;
  const createdAt = toIso(raw.createdAt ?? raw.at);
  if (!createdAt) return null;
  const senderRole: RideChatSenderRole = isRideChatSenderRole(raw.senderRole)
    ? (clean(raw.senderRole) as RideChatSenderRole)
    : 'system';
  const messageId = clean(raw.messageId);
  const rideId = clean(raw.rideId);
  if (!messageId || !rideId) return null;
  const quickReply = sanitizeText(raw.quickReply);
  return {
    messageId,
    rideId,
    senderRole,
    text,
    ...(quickReply ? { quickReply } : {}),
    createdAt,
  };
}

export function listPublicRideChatMessages(rawMessages: unknown): PublicRideChatMessage[] {
  if (!Array.isArray(rawMessages)) return [];
  const messages: PublicRideChatMessage[] = [];
  for (const raw of rawMessages) {
    const message = toPublicRideChatMessage(raw);
    if (message) messages.push(message);
  }
  messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.messageId.localeCompare(b.messageId));
  return messages.slice(-RIDE_CHAT_MAX_MESSAGES);
}

export interface PublicRideCallSession {
  callSessionId: string;
  rideId: string;
  actorRole: 'customer' | 'rider';
  purpose: RideCallPurpose;
  maskedNumber: string;
  provider: string;
  devMode: boolean;
  live: boolean;
  disclosure: string;
  expiresAt: string;
  createdAt: string;
}

/** Project a persisted call-session row to the safe public DTO (relay number only). */
export function toPublicRideCallSession(raw: any): PublicRideCallSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const callSessionId = clean(raw.callSessionId);
  const rideId = clean(raw.rideId);
  const maskedNumber = clean(raw.maskedNumber);
  const provider = clean(raw.provider);
  const createdAt = toIso(raw.createdAt);
  const expiresAt = toIso(raw.expiresAt);
  if (!callSessionId || !rideId || !maskedNumber || !provider || !createdAt || !expiresAt) return null;
  const actorRole = clean(raw.actorRole) === 'rider' ? 'rider' : 'customer';
  const purpose: RideCallPurpose = isRideCallPurpose(raw.purpose) ? (clean(raw.purpose) as RideCallPurpose) : 'pickup';
  const devMode = raw.devMode === true;
  const live = raw.live === true && !devMode;
  const disclosure = clean(raw.disclosure) || (devMode ? RIDE_DEV_MASKED_CALL_DISCLOSURE : RIDE_LIVE_MASKED_CALL_DISCLOSURE);
  return {
    callSessionId,
    rideId,
    actorRole,
    purpose,
    maskedNumber,
    provider,
    devMode,
    live,
    disclosure: disclosure.slice(0, 300),
    expiresAt,
    createdAt,
  };
}

export function assertRideCallPurpose(value: unknown): RideCallPurpose {
  const raw = clean(value);
  if (!raw) return 'pickup';
  if (!isRideCallPurpose(raw)) {
    throw new BadRequestException(`purpose must be one of ${RIDE_CALL_PURPOSES.join(', ')}`);
  }
  return raw as RideCallPurpose;
}
