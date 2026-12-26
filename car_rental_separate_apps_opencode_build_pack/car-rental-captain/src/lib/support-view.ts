/**
 * Pure support center view helpers (P2.4). Server state only: clients format
 * paise-free SLA status, labels and validate ticket/reply inputs.
 */

export interface MobileSupportAttachmentUpload {
  fileName: string;
  mimeType: string;
  dataBase64: string;
}

export interface MobileSupportAttachment {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  scanStatus: string;
  uploadedByType: string;
  uploadedAt: string;
  url?: string;
  urlExpiresAt?: string;
}

export interface MobileSupportMessage {
  messageId: string;
  senderType: string;
  senderId?: string;
  text?: string;
  attachments: MobileSupportAttachment[];
  createdAt: string;
}

export interface MobileSupportEvent {
  eventId: string;
  type: string;
  actorType: string;
  actorId?: string;
  text?: string;
  fromStatus?: string;
  toStatus?: string;
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface MobileSupportSla {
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
  state: string;
  remainingMs: number;
}

export interface MobileSupportTicketSummary {
  ticketId: string;
  companyId?: string;
  requesterType: string;
  requesterId?: string;
  customerId?: string;
  riderId?: string;
  rideId?: string;
  subject: string;
  category: string;
  priority: string;
  status: string;
  assignee?: string;
  firstResponseDueAt: string;
  resolutionDueAt: string;
  slaDueAt?: string;
  slaPaused: boolean;
  slaBreached: boolean;
  firstResponseBreached: boolean;
  resolutionBreached: boolean;
  escalationLevel: number;
  reopenedCount: number;
  messageCount: number;
  attachmentCount: number;
  lastMessageAt?: string;
  sla: MobileSupportSla;
  createdAt: string;
  updatedAt: string;
}

export interface MobileSupportTicket extends MobileSupportTicketSummary {
  description: string;
  firstRespondedAt?: string;
  resolvedAt?: string;
  closedAt?: string;
  escalatedAt?: string;
  escalatedBy?: string;
  escalationReason?: string;
  slaPausedAt?: string;
  slaPausedTotalMs: number;
  messages: MobileSupportMessage[];
  events: MobileSupportEvent[];
}

export type MobilePillTone = 'emerald' | 'amber' | 'danger' | 'neutral';

export const SUPPORT_PHONE_NUMBER = '18001234567';
export const SUPPORT_SLA_POLICY_NOTE =
  'SLA timers pause while support waits on your reply. Responding in the ticket resumes the timer.';

export const SUPPORT_CATEGORY_OPTIONS: { id: string; label: string }[] = [
  { id: 'ride', label: 'Ride issue' },
  { id: 'payment', label: 'Payment' },
  { id: 'refund', label: 'Refund' },
  { id: 'safety', label: 'Safety' },
  { id: 'driver', label: 'Pilot / driver' },
  { id: 'customer', label: 'Customer behaviour' },
  { id: 'parcel', label: 'Parcel delivery' },
  { id: 'account', label: 'Account / KYC' },
  { id: 'other', label: 'Other' },
];

export const SUPPORT_PRIORITY_OPTIONS: { id: string; label: string }[] = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'urgent', label: 'Urgent' },
];

export function supportCategoryLabel(category: string): string {
  return SUPPORT_CATEGORY_OPTIONS.find((item) => item.id === category)?.label ?? humanizeSupportValue(category);
}

export function supportPriorityLabel(priority: string): string {
  return SUPPORT_PRIORITY_OPTIONS.find((item) => item.id === priority)?.label ?? humanizeSupportValue(priority);
}

export function supportStatusLabel(status: string): string {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'open':
      return 'Open';
    case 'in_progress':
      return 'In progress';
    case 'waiting_on_customer':
      return 'Waiting on you';
    case 'escalated':
      return 'Escalated';
    case 'resolved':
      return 'Resolved';
    case 'closed':
      return 'Closed';
    default:
      return humanizeSupportValue(status);
  }
}

export function supportStatusTone(status: string): MobilePillTone {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'resolved':
    case 'closed':
      return 'emerald';
    case 'open':
    case 'waiting_on_customer':
      return 'amber';
    case 'escalated':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function supportPriorityTone(priority: string): MobilePillTone {
  switch (String(priority ?? '').trim().toLowerCase()) {
    case 'urgent':
      return 'danger';
    case 'high':
      return 'amber';
    default:
      return 'neutral';
  }
}

export function humanizeSupportValue(value: string): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/^\w/, (char) => char.toUpperCase());
}

export function formatSupportDuration(totalMs: number): string {
  const seconds = Math.max(0, Math.floor(Number(totalMs) || 0) / 1000);
  if (seconds >= 86_400) return `${Math.floor(seconds / 86_400)}d ${Math.floor((seconds % 86_400) / 3_600)}h`;
  if (seconds >= 3_600) return `${Math.floor(seconds / 3_600)}h ${Math.floor((seconds % 3_600) / 60)}m`;
  if (seconds >= 60) return `${Math.floor(seconds / 60)}m`;
  return `${seconds}s`;
}

export function formatSupportDateTime(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface MobileSupportSlaBadge {
  label: string;
  tone: MobilePillTone;
  detail: string;
}

export function buildMobileSupportSlaBadge(
  ticket: Pick<
    MobileSupportTicketSummary,
    'status' | 'slaPaused' | 'slaBreached' | 'firstResponseBreached' | 'resolutionBreached' | 'slaDueAt' | 'sla'
  >,
  nowMs: number,
): MobileSupportSlaBadge {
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
      detail: terminal ? 'Resolved after SLA breach' : 'Support will escalate this ticket',
    };
  }
  if (terminal) {
    return { label: 'SLA met', tone: 'emerald', detail: 'Resolved within SLA target' };
  }
  if (ticket?.slaPaused || ticket?.sla?.paused) {
    const pausedMs = Math.max(0, Number(ticket?.sla?.pausedTotalMs ?? 0) || 0);
    return {
      label: 'SLA paused',
      tone: 'amber',
      detail: `Waiting on your reply${pausedMs ? ` · ${formatSupportDuration(pausedMs)} paused` : ''}`,
    };
  }
  const dueRaw = ticket?.sla?.dueAt ?? ticket?.slaDueAt;
  const dueMs = dueRaw ? Date.parse(String(dueRaw)) : NaN;
  if (!Number.isFinite(dueMs)) {
    return { label: 'SLA on track', tone: 'emerald', detail: 'Due time unavailable' };
  }
  const remaining = dueMs - nowMs;
  if (remaining <= 0) {
    return {
      label: 'SLA breached',
      tone: 'danger',
      detail: `Overdue by ${formatSupportDuration(-remaining)}`,
    };
  }
  const dueSoon = remaining <= 15 * 60_000;
  return {
    label: dueSoon ? 'SLA due soon' : 'SLA on track',
    tone: dueSoon ? 'amber' : 'emerald',
    detail: `Target due in ${formatSupportDuration(remaining)}`,
  };
}

export function supportSenderLabel(message: Pick<MobileSupportMessage, 'senderType' | 'senderId'>): string {
  switch (String(message?.senderType ?? '').toLowerCase()) {
    case 'support':
      return 'Kwiqdo Support';
    case 'rider':
      return 'Captain';
    case 'customer':
      return 'You';
    default:
      return humanizeSupportValue(message?.senderType ?? '');
  }
}

export function supportEventLabel(event: Pick<MobileSupportEvent, 'type' | 'fromStatus' | 'toStatus'>): string {
  switch (String(event?.type ?? '').toLowerCase()) {
    case 'created':
      return 'Ticket created';
    case 'requester_message':
      return 'You sent a message';
    case 'staff_message':
      return 'Support replied';
    case 'first_response':
      return 'First response recorded';
    case 'status_changed':
      return `Status changed${event.fromStatus ? `: ${supportStatusLabel(event.fromStatus)} -> ${supportStatusLabel(event.toStatus ?? '')}` : ''}`;
    case 'assigned':
      return 'Assigned to support agent';
    case 'priority_changed':
      return 'Priority updated';
    case 'escalated':
      return 'Ticket escalated';
    case 'sla_paused':
      return 'SLA timer paused';
    case 'sla_resumed':
      return 'SLA timer resumed';
    case 'sla_breached':
      return 'SLA target breached';
    case 'resolution':
      return 'Ticket resolved';
    case 'reopened':
      return 'Ticket reopened';
    case 'closed':
      return 'Ticket closed';
    default:
      return humanizeSupportValue(event?.type ?? '');
  }
}

export function validateSupportTicketDraft(input: {
  subject: string;
  description: string;
}): { ok: boolean; error?: string } {
  const subject = String(input?.subject ?? '').trim();
  const description = String(input?.description ?? '').trim();
  if (subject.length < 3 || subject.length > 140) {
    return { ok: false, error: 'Subject must be 3-140 characters' };
  }
  if (!description || description.length > 4000) {
    return { ok: false, error: 'Description is required (max 4000 characters)' };
  }
  return { ok: true };
}

export function validateSupportMessageDraft(text: string, attachmentCount = 0): { ok: boolean; error?: string } {
  const value = String(text ?? '').trim();
  if (value.length > 4000) return { ok: false, error: 'Message must be 4000 characters or fewer' };
  if (!value && attachmentCount === 0) return { ok: false, error: 'Write a message or attach a photo' };
  return { ok: true };
}
