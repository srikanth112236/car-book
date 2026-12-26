import { api } from '@/lib/api-client';

export interface RideSupportSla {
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

export interface RideSupportAttachment {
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

export interface RideSupportMessage {
  messageId: string;
  senderType: 'customer' | 'rider' | 'support';
  senderId?: string;
  text?: string;
  attachments: RideSupportAttachment[];
  createdAt: string;
}

export interface RideSupportEvent {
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

export interface RideSupportTicketSummary {
  ticketId: string;
  companyId: string;
  requesterType: 'customer' | 'rider';
  requesterId: string;
  customerId?: string;
  riderId?: string;
  rideId?: string;
  subject: string;
  category: string;
  priority: string;
  status: string;
  assignee?: string;
  assignedAt?: string;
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
  sla: RideSupportSla;
  createdAt: string;
  updatedAt: string;
}

export interface RideSupportTicket extends RideSupportTicketSummary {
  description: string;
  firstRespondedAt?: string;
  resolvedAt?: string;
  closedAt?: string;
  escalatedAt?: string;
  escalatedBy?: string;
  escalationReason?: string;
  slaPausedAt?: string;
  slaPausedTotalMs: number;
  messages: RideSupportMessage[];
  events: RideSupportEvent[];
}

export interface RideSupportMetrics {
  generatedAt: string;
  totals: {
    total: number;
    open: number;
    resolved: number;
    escalated: number;
    slaPaused: number;
    firstResponseBreaches: number;
    resolutionBreaches: number;
    slaBreaches: number;
    avgFirstResponseMins: number;
    avgResolutionMins: number;
  };
  byCategory: Array<{
    category: string;
    total: number;
    open: number;
    resolved: number;
    escalated: number;
    breached: number;
    avgFirstResponseMins: number;
    avgResolutionMins: number;
  }>;
  byTenant: Array<{
    companyId: string;
    total: number;
    open: number;
    resolved: number;
    escalated: number;
    breached: number;
    slaPaused: number;
    avgFirstResponseMins: number;
    avgResolutionMins: number;
  }>;
}

export interface RideSupportQueueQuery {
  page?: number;
  limit?: number;
  status?: string;
  category?: string;
  priority?: string;
  assignee?: string;
  requesterType?: string;
  requesterId?: string;
  rideId?: string;
  breached?: string;
}

export interface RideSupportUpdatePayload {
  status?: string;
  priority?: string;
  assignee?: string | null;
}

export interface RideSupportMessagePayload {
  text?: string;
  requestCustomerInfo?: boolean;
  attachments?: Array<{ fileName: string; mimeType: string; dataBase64: string }>;
}

export function newRidesSupportIdempotencyKey(prefix = 'rides-support'): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`.slice(0, 128);
}

export function buildRideSupportQueueQuery(query: RideSupportQueueQuery = {}): string {
  const params = new URLSearchParams();
  for (const key of [
    'page',
    'limit',
    'status',
    'category',
    'priority',
    'assignee',
    'requesterType',
    'requesterId',
    'rideId',
    'breached',
  ] as const) {
    const value = query[key];
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (!text) continue;
    params.set(key, text);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export const ridesSupportApi = {
  listQueue: (query: RideSupportQueueQuery = {}) =>
    api<RideSupportTicketSummary[]>(`/admin/rides/support/tickets${buildRideSupportQueueQuery(query)}`),

  metrics: () => api<RideSupportMetrics>('/admin/rides/support/metrics'),

  getTicket: (ticketId: string) =>
    api<RideSupportTicket>(`/admin/rides/support/tickets/${encodeURIComponent(ticketId)}`),

  updateTicket: (ticketId: string, payload: RideSupportUpdatePayload, idempotencyKey: string) =>
    api<RideSupportTicket>(`/admin/rides/support/tickets/${encodeURIComponent(ticketId)}`, {
      method: 'PATCH',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: payload,
    }),

  reply: (ticketId: string, payload: RideSupportMessagePayload, idempotencyKey: string) =>
    api<RideSupportTicket>(`/admin/rides/support/tickets/${encodeURIComponent(ticketId)}/messages`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: payload,
    }),

  escalate: (ticketId: string, reason: string, idempotencyKey: string) =>
    api<RideSupportTicket>(`/admin/rides/support/tickets/${encodeURIComponent(ticketId)}/escalate`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: { reason },
    }),
};
