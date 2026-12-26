import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { assertMagicBytes } from '../../uploads/storage.provider';

/**
 * Pure Local Rides support SLA & ticketing rules (P2.4).
 *
 * - SLA targets derive from priority with deterministic multipliers on the
 *   configured base first-response/resolution minutes.
 * - Policy `waiting_on_customer` pauses SLA timers while the ticket is waiting
 *   on the requester; a requester response resumes timers and shifts due dates
 *   by the paused duration. Policy `none` disables pausing.
 * - Ticket lifecycle transitions are locked; first response/resolution events
 *   and breaches are deterministic.
 * - Attachment inputs enforce allowed MIME/extension/magic bytes and strict
 *   byte limits before storage/malware scanning.
 */

export const RIDE_SUPPORT_STATUSES = [
  'open',
  'in_progress',
  'waiting_on_customer',
  'escalated',
  'resolved',
  'closed',
] as const;
export type RideSupportStatus = (typeof RIDE_SUPPORT_STATUSES)[number];

export const RIDE_SUPPORT_OPEN_STATUSES: RideSupportStatus[] = [
  'open',
  'in_progress',
  'waiting_on_customer',
  'escalated',
];
export const RIDE_SUPPORT_TERMINAL_STATUSES: RideSupportStatus[] = ['resolved', 'closed'];

export const RIDE_SUPPORT_CATEGORIES = [
  'ride',
  'payment',
  'refund',
  'safety',
  'driver',
  'customer',
  'parcel',
  'account',
  'other',
] as const;
export type RideSupportCategory = (typeof RIDE_SUPPORT_CATEGORIES)[number];

export const RIDE_SUPPORT_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type RideSupportPriority = (typeof RIDE_SUPPORT_PRIORITIES)[number];

export const RIDE_SUPPORT_REQUESTER_TYPES = ['customer', 'rider'] as const;
export type RideSupportRequesterType = (typeof RIDE_SUPPORT_REQUESTER_TYPES)[number];

export const RIDE_SUPPORT_PAUSE_POLICIES = ['waiting_on_customer', 'none'] as const;
export type RideSupportPausePolicy = (typeof RIDE_SUPPORT_PAUSE_POLICIES)[number];

export const RIDE_SUPPORT_ATTACHMENT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export type RideSupportAttachmentMimeType = (typeof RIDE_SUPPORT_ATTACHMENT_MIME_TYPES)[number];

export const RIDE_SUPPORT_EVENT_TYPES = [
  'created',
  'requester_message',
  'staff_message',
  'first_response',
  'status_changed',
  'assigned',
  'priority_changed',
  'escalated',
  'sla_paused',
  'sla_resumed',
  'sla_breached',
  'resolution',
  'reopened',
  'closed',
] as const;
export type RideSupportEventType = (typeof RIDE_SUPPORT_EVENT_TYPES)[number];

export const RIDE_SUPPORT_ENV = {
  firstResponseMinutes: 'RIDE_SUPPORT_SLA_FIRST_RESPONSE_MIN',
  resolutionMinutes: 'RIDE_SUPPORT_SLA_RESOLUTION_MIN',
  pausePolicy: 'RIDE_SUPPORT_SLA_PAUSE_POLICY',
  autoEscalateOnBreach: 'RIDE_SUPPORT_AUTO_ESCALATE_ON_BREACH',
  tickIntervalMs: 'RIDE_SUPPORT_SLA_TICK_INTERVAL_MS',
  attachmentMaxBytes: 'RIDE_SUPPORT_ATTACHMENT_MAX_BYTES',
  attachmentsPerMessage: 'RIDE_SUPPORT_ATTACHMENTS_PER_MESSAGE',
  maxTotalAttachments: 'RIDE_SUPPORT_MAX_TOTAL_ATTACHMENTS',
  attachmentUrlTtlSec: 'RIDE_SUPPORT_ATTACHMENT_URL_TTL_SEC',
} as const;

export const RIDE_SUPPORT_DEFAULTS = {
  firstResponseMinutes: 60,
  resolutionMinutes: 1440,
  pausePolicy: 'waiting_on_customer' as RideSupportPausePolicy,
  autoEscalateOnBreach: false,
  tickIntervalMs: 60_000,
  attachmentMaxBytes: 5 * 1024 * 1024,
  attachmentsPerMessage: 3,
  maxTotalAttachments: 15,
  attachmentUrlTtlSec: 900,
} as const;

export const RIDE_SUPPORT_BOUNDS = {
  firstResponseMinutes: { min: 1, max: 10_080 },
  resolutionMinutes: { min: 1, max: 43_200 },
  tickIntervalMs: { min: 15_000, max: 3_600_000 },
  attachmentMaxBytes: { min: 64 * 1024, max: 7 * 1024 * 1024 },
  attachmentsPerMessage: { min: 1, max: 5 },
  maxTotalAttachments: { min: 1, max: 50 },
  attachmentUrlTtlSec: { min: 60, max: 86_400 },
} as const;

export const RIDE_SUPPORT_PRIORITY_MULTIPLIER: Record<RideSupportPriority, number> = {
  low: 2,
  medium: 1,
  high: 0.5,
  urgent: 0.25,
};

export const RIDE_SUPPORT_MAX_SUBJECT_LENGTH = 140;
export const RIDE_SUPPORT_MAX_DESCRIPTION_LENGTH = 4000;
export const RIDE_SUPPORT_MAX_MESSAGE_LENGTH = 4000;
export const RIDE_SUPPORT_MAX_MESSAGES = 200;
export const RIDE_SUPPORT_MAX_EVENTS = 400;
export const RIDE_SUPPORT_DUE_SOON_MS = 15 * 60_000;

export interface RideSupportConfig {
  firstResponseMinutes: number;
  resolutionMinutes: number;
  pausePolicy: RideSupportPausePolicy;
  autoEscalateOnBreach: boolean;
  tickIntervalMs: number;
  attachmentMaxBytes: number;
  attachmentsPerMessage: number;
  maxTotalAttachments: number;
  attachmentUrlTtlSec: number;
}

function envInt(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  bounds: { min: number; max: number },
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(bounds.max, Math.max(bounds.min, Math.trunc(parsed)));
}

function parseBool(raw: unknown): boolean {
  if (raw === true) return true;
  if (raw === false || raw === undefined || raw === null) return false;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).trim().toLowerCase());
}

export function resolveRideSupportConfig(env: NodeJS.ProcessEnv = process.env): RideSupportConfig {
  const rawPolicy = String(env?.[RIDE_SUPPORT_ENV.pausePolicy] ?? '')
    .trim()
    .toLowerCase();
  const pausePolicy = (RIDE_SUPPORT_PAUSE_POLICIES as readonly string[]).includes(rawPolicy)
    ? (rawPolicy as RideSupportPausePolicy)
    : RIDE_SUPPORT_DEFAULTS.pausePolicy;
  return {
    firstResponseMinutes: envInt(
      env,
      RIDE_SUPPORT_ENV.firstResponseMinutes,
      RIDE_SUPPORT_DEFAULTS.firstResponseMinutes,
      RIDE_SUPPORT_BOUNDS.firstResponseMinutes,
    ),
    resolutionMinutes: envInt(
      env,
      RIDE_SUPPORT_ENV.resolutionMinutes,
      RIDE_SUPPORT_DEFAULTS.resolutionMinutes,
      RIDE_SUPPORT_BOUNDS.resolutionMinutes,
    ),
    pausePolicy,
    autoEscalateOnBreach: parseBool(env?.[RIDE_SUPPORT_ENV.autoEscalateOnBreach]),
    tickIntervalMs: envInt(
      env,
      RIDE_SUPPORT_ENV.tickIntervalMs,
      RIDE_SUPPORT_DEFAULTS.tickIntervalMs,
      RIDE_SUPPORT_BOUNDS.tickIntervalMs,
    ),
    attachmentMaxBytes: envInt(
      env,
      RIDE_SUPPORT_ENV.attachmentMaxBytes,
      RIDE_SUPPORT_DEFAULTS.attachmentMaxBytes,
      RIDE_SUPPORT_BOUNDS.attachmentMaxBytes,
    ),
    attachmentsPerMessage: envInt(
      env,
      RIDE_SUPPORT_ENV.attachmentsPerMessage,
      RIDE_SUPPORT_DEFAULTS.attachmentsPerMessage,
      RIDE_SUPPORT_BOUNDS.attachmentsPerMessage,
    ),
    maxTotalAttachments: envInt(
      env,
      RIDE_SUPPORT_ENV.maxTotalAttachments,
      RIDE_SUPPORT_DEFAULTS.maxTotalAttachments,
      RIDE_SUPPORT_BOUNDS.maxTotalAttachments,
    ),
    attachmentUrlTtlSec: envInt(
      env,
      RIDE_SUPPORT_ENV.attachmentUrlTtlSec,
      RIDE_SUPPORT_DEFAULTS.attachmentUrlTtlSec,
      RIDE_SUPPORT_BOUNDS.attachmentUrlTtlSec,
    ),
  };
}

function invalid(reasonCode: string, message: string): BadRequestException {
  return new BadRequestException({ code: 'RIDE_SUPPORT_INVALID', reasonCode, message });
}

export function normalizeSupportStatus(value: unknown): RideSupportStatus {
  const raw = String(value ?? '').trim().toLowerCase();
  if ((RIDE_SUPPORT_STATUSES as readonly string[]).includes(raw)) return raw as RideSupportStatus;
  throw invalid('INVALID_STATUS', `status must be one of ${RIDE_SUPPORT_STATUSES.join(', ')}`);
}

export function normalizeSupportCategory(value: unknown): RideSupportCategory {
  const raw = String(value ?? '').trim().toLowerCase();
  if ((RIDE_SUPPORT_CATEGORIES as readonly string[]).includes(raw)) return raw as RideSupportCategory;
  throw invalid('INVALID_CATEGORY', `category must be one of ${RIDE_SUPPORT_CATEGORIES.join(', ')}`);
}

export function normalizeSupportPriority(
  value: unknown,
  fallback: RideSupportPriority = 'medium',
): RideSupportPriority {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const raw = String(value).trim().toLowerCase();
  if ((RIDE_SUPPORT_PRIORITIES as readonly string[]).includes(raw)) return raw as RideSupportPriority;
  throw invalid('INVALID_PRIORITY', `priority must be one of ${RIDE_SUPPORT_PRIORITIES.join(', ')}`);
}

export function resolveSupportPrioritySla(
  priority: RideSupportPriority | string,
  config: RideSupportConfig,
): { firstResponseMinutes: number; resolutionMinutes: number } {
  const key = normalizeSupportPriority(priority);
  const multiplier = RIDE_SUPPORT_PRIORITY_MULTIPLIER[key];
  return {
    firstResponseMinutes: Math.max(1, Math.round(config.firstResponseMinutes * multiplier)),
    resolutionMinutes: Math.max(1, Math.round(config.resolutionMinutes * multiplier)),
  };
}

export function computeSupportSlaDueDates(input: {
  priority: RideSupportPriority | string;
  now: Date;
  config: RideSupportConfig;
}): { firstResponseDueAt: Date; resolutionDueAt: Date; slaDueAt: Date } {
  const target = resolveSupportPrioritySla(input.priority, input.config);
  const firstResponseDueAt = new Date(input.now.getTime() + target.firstResponseMinutes * 60_000);
  const resolutionDueAt = new Date(input.now.getTime() + target.resolutionMinutes * 60_000);
  return { firstResponseDueAt, resolutionDueAt, slaDueAt: firstResponseDueAt };
}

export function formatSupportStatusLabel(status: string): string {
  return humanizeSupportValue(status);
}

export function humanizeSupportValue(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/^\w/, (char) => char.toUpperCase());
}

function toDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

export interface RideSupportSlaSnapshot {
  dueAt?: string;
  firstResponseDueAt?: string;
  resolutionDueAt?: string;
  firstRespondedAt?: string;
  resolvedAt?: string;
  paused: boolean;
  pausedAt?: string;
  pausedTotalMs: number;
  firstResponseBreached: boolean;
  resolutionBreached: boolean;
  breached: boolean;
  state: 'paused' | 'breached' | 'met' | 'due_soon' | 'on_track';
  remainingMs: number;
}

export function computeSupportSlaSnapshot(
  ticket: Record<string, any>,
  now: Date,
  _config?: RideSupportConfig,
): RideSupportSlaSnapshot {
  const paused = ticket?.slaPaused === true;
  const pausedAt = toDate(ticket?.slaPausedAt);
  const effectiveNow = paused && pausedAt ? pausedAt : now;
  const firstDue = toDate(ticket?.firstResponseDueAt);
  const resolutionDue = toDate(ticket?.resolutionDueAt);
  const firstRespondedAt = toDate(ticket?.firstRespondedAt);
  const resolvedAt = toDate(ticket?.resolvedAt);
  const status = String(ticket?.status ?? 'open');
  const resolved = RIDE_SUPPORT_TERMINAL_STATUSES.includes(status as RideSupportStatus);
  const firstResponded = Boolean(firstRespondedAt || ticket?.firstRespondedAt);
  const firstResponseBreached =
    ticket?.firstResponseBreached === true ||
    (firstDue !== null &&
      (firstResponded
        ? Boolean(firstRespondedAt && firstRespondedAt.getTime() > firstDue.getTime())
        : effectiveNow.getTime() > firstDue.getTime()));
  const resolutionBreached =
    ticket?.resolutionBreached === true ||
    (resolutionDue !== null &&
      (resolved
        ? Boolean(resolvedAt && resolvedAt.getTime() > resolutionDue.getTime())
        : effectiveNow.getTime() > resolutionDue.getTime()));
  const activeDue = resolved ? null : firstResponded ? resolutionDue : firstDue;
  const remainingMs = activeDue ? Math.max(0, activeDue.getTime() - effectiveNow.getTime()) : 0;
  let state: RideSupportSlaSnapshot['state'];
  if (firstResponseBreached || resolutionBreached) state = 'breached';
  else if (paused && !resolved) state = 'paused';
  else if (resolved) state = 'met';
  else if (remainingMs <= RIDE_SUPPORT_DUE_SOON_MS) state = 'due_soon';
  else state = 'on_track';
  return {
    ...(activeDue ? { dueAt: activeDue.toISOString() } : {}),
    ...(firstDue ? { firstResponseDueAt: firstDue.toISOString() } : {}),
    ...(resolutionDue ? { resolutionDueAt: resolutionDue.toISOString() } : {}),
    ...(firstRespondedAt ? { firstRespondedAt: firstRespondedAt.toISOString() } : {}),
    ...(resolvedAt ? { resolvedAt: resolvedAt.toISOString() } : {}),
    paused,
    ...(paused && pausedAt ? { pausedAt: pausedAt.toISOString() } : {}),
    pausedTotalMs: Math.max(0, Number(ticket?.slaPausedTotalMs) || 0),
    firstResponseBreached,
    resolutionBreached,
    breached: firstResponseBreached || resolutionBreached,
    state,
    remainingMs,
  };
}

/** Pause the SLA timer when policy allows and ticket enters waiting_on_customer. */
export function pauseSupportSla(
  ticket: Record<string, any>,
  now: Date,
  config: RideSupportConfig,
): { patch: Record<string, any>; paused: boolean } {
  if (config.pausePolicy !== 'waiting_on_customer') return { patch: {}, paused: false };
  if (ticket?.slaPaused === true) return { patch: {}, paused: false };
  return {
    patch: { slaPaused: true, slaPausedAt: now },
    paused: true,
  };
}

/** Resume the SLA timer, extending due dates by the paused duration. */
export function resumeSupportSla(
  ticket: Record<string, any>,
  now: Date,
): { patch: Record<string, any>; pausedMs: number; resumed: boolean } {
  if (ticket?.slaPaused !== true) return { patch: {}, pausedMs: 0, resumed: false };
  const pausedAt = toDate(ticket?.slaPausedAt);
  const pausedMs = pausedAt ? Math.max(0, now.getTime() - pausedAt.getTime()) : 0;
  const shift = (value: unknown, apply: boolean): Date | undefined => {
    if (!apply) return undefined;
    const date = toDate(value);
    return date ? new Date(date.getTime() + pausedMs) : undefined;
  };
  const firstDueShift = shift(ticket.firstResponseDueAt, !ticket.firstRespondedAt);
  const resolutionDueShift = shift(ticket.resolutionDueAt, true);
  const patch: Record<string, any> = {
    slaPaused: false,
    slaPausedAt: null,
    slaPausedTotalMs: Math.max(0, Number(ticket.slaPausedTotalMs) || 0) + pausedMs,
  };
  if (firstDueShift) patch.firstResponseDueAt = firstDueShift;
  if (resolutionDueShift) {
    patch.resolutionDueAt = resolutionDueShift;
    patch.slaDueAt = resolutionDueShift;
  } else if (firstDueShift) {
    patch.slaDueAt = firstDueShift;
  }
  return { patch, pausedMs, resumed: true };
}

export function applySupportPriorityChange(
  ticket: Record<string, any>,
  priority: RideSupportPriority,
  now: Date,
  config: RideSupportConfig,
): Record<string, any> {
  if (RIDE_SUPPORT_TERMINAL_STATUSES.includes(String(ticket?.status) as RideSupportStatus)) {
    return { priority };
  }
  const target = resolveSupportPrioritySla(priority, config);
  const firstResponseDueAt = new Date(now.getTime() + target.firstResponseMinutes * 60_000);
  const resolutionDueAt = new Date(now.getTime() + target.resolutionMinutes * 60_000);
  const firstResponded = Boolean(ticket?.firstRespondedAt);
  const patch: Record<string, any> = {
    priority,
    resolutionDueAt,
    resolutionBreached: false,
  };
  if (!firstResponded) {
    patch.firstResponseDueAt = firstResponseDueAt;
    patch.firstResponseBreached = false;
  }
  patch.slaDueAt = firstResponded ? resolutionDueAt : firstResponseDueAt;
  patch.slaBreached = firstResponded ? ticket?.firstResponseBreached === true : false;
  return patch;
}

const SUPPORT_TRANSITIONS: Record<RideSupportStatus, RideSupportStatus[]> = {
  open: ['in_progress', 'waiting_on_customer', 'escalated', 'resolved', 'closed'],
  in_progress: ['open', 'waiting_on_customer', 'escalated', 'resolved', 'closed'],
  waiting_on_customer: ['open', 'in_progress', 'escalated', 'resolved', 'closed'],
  escalated: ['open', 'in_progress', 'waiting_on_customer', 'resolved', 'closed'],
  resolved: ['open', 'in_progress', 'closed'],
  closed: [],
};

export function canTransitionSupportStatus(from: unknown, to: unknown): boolean {
  const fromStatus = String(from ?? '').trim().toLowerCase() as RideSupportStatus;
  const toStatus = String(to ?? '').trim().toLowerCase() as RideSupportStatus;
  if (!SUPPORT_TRANSITIONS[fromStatus]) return false;
  return SUPPORT_TRANSITIONS[fromStatus].includes(toStatus);
}

export function evaluateSupportSlaBreach(
  ticket: Record<string, any>,
  now: Date,
): {
  firstResponseBreached: boolean;
  resolutionBreached: boolean;
  slaBreached: boolean;
  newlyFirst: boolean;
  newlyResolution: boolean;
} {
  if (ticket?.slaPaused === true) {
    const storedFirst = ticket?.firstResponseBreached === true;
    const storedResolution = ticket?.resolutionBreached === true;
    return {
      firstResponseBreached: storedFirst,
      resolutionBreached: storedResolution,
      slaBreached: storedFirst || storedResolution,
      newlyFirst: false,
      newlyResolution: false,
    };
  }
  const status = String(ticket?.status ?? 'open');
  const resolved = RIDE_SUPPORT_TERMINAL_STATUSES.includes(status as RideSupportStatus);
  const firstDue = toDate(ticket?.firstResponseDueAt);
  const resolutionDue = toDate(ticket?.resolutionDueAt);
  const firstResponded = Boolean(ticket?.firstRespondedAt);
  const firstResponseBreached =
    ticket?.firstResponseBreached === true || (!firstResponded && firstDue !== null && now.getTime() > firstDue.getTime());
  const resolutionBreached =
    ticket?.resolutionBreached === true ||
    (!resolved && resolutionDue !== null && now.getTime() > resolutionDue.getTime());
  return {
    firstResponseBreached,
    resolutionBreached,
    slaBreached: firstResponseBreached || resolutionBreached,
    newlyFirst: firstResponseBreached && ticket?.firstResponseBreached !== true,
    newlyResolution: resolutionBreached && ticket?.resolutionBreached !== true,
  };
}

// ---------------------------------------------------------------------------
// Attachments (pure validation; malware scan + storage happen in the service)
// ---------------------------------------------------------------------------

const EXT_BY_MIME: Record<RideSupportAttachmentMimeType, string[]> = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'application/pdf': ['pdf'],
};

export function normalizeSupportAttachmentMime(value: unknown): RideSupportAttachmentMimeType {
  const mime = String(value ?? '').trim().toLowerCase();
  if (!(RIDE_SUPPORT_ATTACHMENT_MIME_TYPES as readonly string[]).includes(mime)) {
    throw new BadRequestException({
      code: 'RIDE_SUPPORT_ATTACHMENT_TYPE_UNSUPPORTED',
      message: 'Only PDF, JPEG, PNG or WebP attachments are allowed',
      mimeType: mime,
    });
  }
  return mime as RideSupportAttachmentMimeType;
}

export function sanitizeSupportAttachmentFileName(
  fileName: unknown,
  mimeType: RideSupportAttachmentMimeType | string,
): string {
  const base = String(fileName ?? '').trim().split(/[\\/]/).pop() || '';
  const cleaned = base
    .split('')
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code > 0x1f && code !== 0x7f && char !== '"';
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  const dot = cleaned.lastIndexOf('.');
  const ext = dot >= 0 ? cleaned.slice(dot + 1).toLowerCase() : '';
  const allowed = EXT_BY_MIME[mimeType as RideSupportAttachmentMimeType] ?? [];
  if (!cleaned || cleaned.length > 120 || !ext || !allowed.includes(ext)) {
    throw new BadRequestException({
      code: 'RIDE_SUPPORT_ATTACHMENT_NAME_INVALID',
      message: `fileName must be 1-120 characters with extension matching ${mimeType}`,
    });
  }
  return cleaned;
}

export function decodeSupportAttachmentBase64(dataBase64: unknown, maxBytes: number): Buffer {
  let raw = String(dataBase64 ?? '').trim();
  const dataUrlMatch = /^data:([a-z0-9.+/-]+);base64,(.*)$/is.exec(raw);
  if (dataUrlMatch) raw = dataUrlMatch[2];
  if (!raw) {
    throw new BadRequestException({
      code: 'RIDE_SUPPORT_ATTACHMENT_EMPTY',
      message: 'Attachment data is empty',
    });
  }
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(raw)) {
    throw new BadRequestException({
      code: 'RIDE_SUPPORT_ATTACHMENT_INVALID',
      message: 'Attachment must be valid base64',
    });
  }
  let buffer: Buffer;
  try {
    buffer = Buffer.from(raw.replace(/\s+/g, ''), 'base64');
  } catch {
    throw new BadRequestException({
      code: 'RIDE_SUPPORT_ATTACHMENT_INVALID',
      message: 'Attachment must be valid base64',
    });
  }
  if (!buffer.length) {
    throw new BadRequestException({
      code: 'RIDE_SUPPORT_ATTACHMENT_EMPTY',
      message: 'Attachment data is empty',
    });
  }
  if (buffer.length > maxBytes) {
    throw new BadRequestException({
      code: 'RIDE_SUPPORT_ATTACHMENT_TOO_LARGE',
      message: `Attachment exceeds the maximum size of ${maxBytes} bytes`,
      maxBytes,
      sizeBytes: buffer.length,
    });
  }
  return buffer;
}

export function validateSupportAttachmentBytes(
  buffer: Buffer,
  mimeType: RideSupportAttachmentMimeType | string,
): RideSupportAttachmentMimeType {
  const mime = normalizeSupportAttachmentMime(mimeType);
  try {
    assertMagicBytes(buffer, mime);
  } catch {
    throw new BadRequestException({
      code: 'RIDE_SUPPORT_ATTACHMENT_INVALID',
      message: 'Attachment content does not match its declared MIME type',
    });
  }
  return mime;
}

export interface NormalizedSupportAttachment {
  fileName: string;
  mimeType: RideSupportAttachmentMimeType;
  dataBase64: string;
  buffer: Buffer;
  sizeBytes: number;
  sha256: string;
}

export function normalizeSupportAttachmentInput(
  input: Record<string, any>,
  maxBytes: number,
): NormalizedSupportAttachment {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new BadRequestException({
      code: 'RIDE_SUPPORT_ATTACHMENT_INVALID',
      message: 'Attachment must be an object with fileName, mimeType and dataBase64',
    });
  }
  const mimeType = normalizeSupportAttachmentMime(input.mimeType);
  const fileName = sanitizeSupportAttachmentFileName(input.fileName, mimeType);
  const buffer = decodeSupportAttachmentBase64(input.dataBase64, maxBytes);
  validateSupportAttachmentBytes(buffer, mimeType);
  return {
    fileName,
    mimeType,
    dataBase64: String(input.dataBase64),
    buffer,
    sizeBytes: buffer.length,
    sha256: createHash('sha256').update(buffer).digest('hex'),
  };
}

export function validateSupportMessageInput(text: unknown, attachmentCount: number): string | undefined {
  const value = typeof text === 'string' ? text.trim() : '';
  if (value.length > RIDE_SUPPORT_MAX_MESSAGE_LENGTH) {
    throw invalid('MESSAGE_TOO_LONG', `message text must be ${RIDE_SUPPORT_MAX_MESSAGE_LENGTH} characters or fewer`);
  }
  if (!value && attachmentCount === 0) {
    throw invalid('MESSAGE_EMPTY', 'Message text or at least one attachment is required');
  }
  return value || undefined;
}

export function supportBreachMetadata(input: {
  firstResponseBreached: boolean;
  resolutionBreached: boolean;
  dueAt?: Date | string | null;
}): Record<string, any> {
  return {
    firstResponseBreached: input.firstResponseBreached,
    resolutionBreached: input.resolutionBreached,
    ...(input.dueAt ? { dueAt: toDate(input.dueAt)?.toISOString() } : {}),
  };
}
