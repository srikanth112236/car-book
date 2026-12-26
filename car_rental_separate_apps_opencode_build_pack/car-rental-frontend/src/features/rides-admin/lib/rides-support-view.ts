import type { RideSupportTicketSummary } from '../api/rides-support.api';

export type SupportBadgeTone = 'neutral' | 'brand' | 'ok' | 'warn' | 'danger' | 'info';

export const SUPPORT_STATUS_OPTIONS = [
  'open',
  'in_progress',
  'waiting_on_customer',
  'escalated',
  'resolved',
  'closed',
] as const;

export const SUPPORT_CATEGORY_OPTIONS = [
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

export const SUPPORT_PRIORITY_OPTIONS = ['low', 'medium', 'high', 'urgent'] as const;

export function supportStatusLabel(status: string): string {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'open':
      return 'Open';
    case 'in_progress':
      return 'In progress';
    case 'waiting_on_customer':
      return 'Waiting on customer';
    case 'escalated':
      return 'Escalated';
    case 'resolved':
      return 'Resolved';
    case 'closed':
      return 'Closed';
    default:
      return humanizeSupportCode(status);
  }
}

export function supportStatusBadgeTone(status: string): SupportBadgeTone {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'open':
      return 'warn';
    case 'in_progress':
      return 'info';
    case 'waiting_on_customer':
      return 'warn';
    case 'escalated':
      return 'danger';
    case 'resolved':
    case 'closed':
      return 'ok';
    default:
      return 'neutral';
  }
}

export function supportPriorityBadgeTone(priority: string): SupportBadgeTone {
  switch (String(priority ?? '').trim().toLowerCase()) {
    case 'urgent':
      return 'danger';
    case 'high':
      return 'warn';
    case 'medium':
      return 'info';
    default:
      return 'neutral';
  }
}

export function supportCategoryLabel(category: string): string {
  return humanizeSupportCode(category);
}

export function supportSlaStateLabel(state: string): string {
  switch (String(state ?? '').trim().toLowerCase()) {
    case 'paused':
      return 'Paused';
    case 'breached':
      return 'Breached';
    case 'met':
      return 'Met';
    case 'due_soon':
      return 'Due soon';
    case 'on_track':
      return 'On track';
    default:
      return humanizeSupportCode(state);
  }
}

export function humanizeSupportCode(value: string): string {
  const raw = String(value ?? '').trim();
  if (!raw) return 'n/a';
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/^\w/, (char) => char.toUpperCase());
}

export function formatSupportDuration(totalMs: number): string {
  const safe = Math.max(0, Math.floor(Number(totalMs) || 0) / 1000);
  if (safe >= 86_400) return `${Math.floor(safe / 86_400)}d ${Math.floor((safe % 86_400) / 3_600)}h`;
  if (safe >= 3_600) return `${Math.floor(safe / 3_600)}h ${Math.floor((safe % 3_600) / 60)}m`;
  if (safe >= 60) return `${Math.floor(safe / 60)}m`;
  return `${safe}s`;
}

export interface SupportSlaBadgeView {
  label: string;
  tone: SupportBadgeTone;
  detail: string;
}

export interface SupportSlaBadgeInput {
  status: string;
  slaPaused?: boolean;
  slaBreached?: boolean;
  firstResponseBreached?: boolean;
  resolutionBreached?: boolean;
  slaDueAt?: string;
  sla?: {
    dueAt?: string;
    paused: boolean;
    pausedTotalMs: number;
    breached: boolean;
    state?: string;
    firstRespondedAt?: string;
    firstResponseBreached?: boolean;
    resolutionBreached?: boolean;
  };
}

/**
 * Live SLA badge derived from server dueAt/breach/pause state. Resolved/closed
 * tickets report met or breached based on server flags; paused tickets show
 * paused without counting down; active tickets count down from server dueAt.
 */
export function buildSupportSlaBadge(
  ticket: SupportSlaBadgeInput,
  nowMs: number,
): SupportSlaBadgeView {
  const status = String(ticket?.status ?? 'open').toLowerCase();
  const terminal = status === 'resolved' || status === 'closed';
  const breached = Boolean(
    ticket?.slaBreached ||
      ticket?.sla?.breached ||
      ticket?.firstResponseBreached ||
      ticket?.resolutionBreached,
  );
  if (breached) {
    return {
      label: 'SLA breached',
      tone: 'danger',
      detail: terminal ? 'Resolved after SLA breach' : 'Escalate or resolve with reason',
    };
  }
  if (terminal) {
    return {
      label: 'SLA met',
      tone: 'ok',
      detail: 'Resolved within SLA target',
    };
  }
  if (ticket?.slaPaused || ticket?.sla?.paused) {
    const pausedMs = Math.max(0, Number(ticket?.sla?.pausedTotalMs ?? 0) || 0);
    return {
      label: 'SLA paused',
      tone: 'info',
      detail: `Waiting on customer${pausedMs ? ` · ${formatSupportDuration(pausedMs)} paused` : ''}`,
    };
  }
  const dueRaw = ticket?.sla?.dueAt ?? ticket?.slaDueAt;
  const dueMs = dueRaw ? Date.parse(String(dueRaw)) : NaN;
  if (!Number.isFinite(dueMs)) {
    return { label: 'SLA on track', tone: 'ok', detail: 'Due time unavailable' };
  }
  const remaining = dueMs - nowMs;
  if (remaining <= 0) {
    return {
      label: 'SLA breached',
      tone: 'danger',
      detail: `Overdue by ${formatSupportDuration(-remaining)}`,
    };
  }
  const dueLabel =
    ticket?.sla?.firstRespondedAt || ticket?.sla?.state === 'on_track' || ticket?.sla?.state === 'due_soon'
      ? `Next SLA in ${formatSupportDuration(remaining)}`
      : `SLA in ${formatSupportDuration(remaining)}`;
  return {
    label: remaining <= 15 * 60_000 ? 'SLA due soon' : 'SLA on track',
    tone: remaining <= 15 * 60_000 ? 'warn' : 'ok',
    detail: dueLabel,
  };
}

export function supportRequesterLabel(
  ticket: Pick<RideSupportTicketSummary, 'requesterType' | 'requesterId'>,
): string {
  const type = String(ticket?.requesterType ?? '').toLowerCase() === 'rider' ? 'Captain' : 'Customer';
  return `${type} ${ticket?.requesterId ?? ''}`.trim();
}

export function supportEscalationLabel(level: number): string {
  const safe = Math.max(0, Math.min(3, Math.trunc(Number(level) || 0)));
  if (safe <= 0) return 'Not escalated';
  return `Level ${safe}/3 escalation`;
}

export function validateSupportEscalationReason(reason: string): { ok: boolean; error?: string } {
  const text = String(reason ?? '').trim();
  if (text.length < 3) return { ok: false, error: 'Escalation reason must be at least 3 characters' };
  if (text.length > 1000) return { ok: false, error: 'Escalation reason must be 1000 characters or fewer' };
  return { ok: true };
}

export function validateSupportReply(
  text: string,
  attachmentCount = 0,
): { ok: boolean; error?: string } {
  const value = String(text ?? '').trim();
  if (value.length > 4000) return { ok: false, error: 'Reply must be 4000 characters or fewer' };
  if (!value && attachmentCount === 0) return { ok: false, error: 'Enter a reply message' };
  return { ok: true };
}
