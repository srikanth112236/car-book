import { api, newIdempotencyKey } from '../api/client';
import type {
  EngagementFeedbackAction,
  LastRouteResponse,
  ScheduleRidePayload,
} from './engagement-view';

export interface InboxNotificationItem {
  notificationId: string;
  templateId?: string;
  eventType?: string;
  category?: string;
  title: string;
  body?: string;
  deepLink?: string;
  data?: Record<string, unknown>;
  read: boolean;
  readAt?: string;
  deliveredAt?: string;
  createdAt?: string;
  expiresAt?: string;
}

export interface InboxNotificationList {
  items: InboxNotificationItem[];
  total: number;
  page: number;
  limit: number;
  unreadCount: number;
  hasMore: boolean;
}

export interface InboxReadResponse {
  ok: boolean;
  notificationId?: string;
  read?: boolean;
  readAt?: string;
  updated?: number;
  unreadCount?: number;
}

export interface EngagementFeedbackResponse {
  ok: boolean;
  templateId: string;
  dedupeKey: string;
  action: EngagementFeedbackAction;
  logged: boolean;
  replayed: boolean;
  muted: boolean;
  mutedNow: boolean;
  mutedUntil?: string;
}

export interface ScheduledRideResponse {
  rideId: string;
  status: string;
  scheduledAt: string;
  vehicleType: string;
  recurring: boolean;
  scheduleId?: string;
  repeatDays: string[];
  nextOccurrenceAt?: string;
  cancellationDisclosure?: string;
}

export function fetchLastRoute(): Promise<LastRouteResponse> {
  return api<LastRouteResponse>('/portal/rides/last-route');
}

export function fetchInbox(page = 1, limit = 30): Promise<InboxNotificationList> {
  const safePage = Math.max(1, Math.floor(Number(page) || 1));
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 30)));
  return api<InboxNotificationList>(
    `/notifications/inbox?page=${safePage}&limit=${safeLimit}`,
  );
}

export function markInboxItemRead(notificationId: string): Promise<InboxReadResponse> {
  return api<InboxReadResponse>(
    `/notifications/inbox/${encodeURIComponent(notificationId)}/read`,
    { method: 'POST', body: {} },
  );
}

export function markAllInboxRead(): Promise<InboxReadResponse> {
  return api<InboxReadResponse>('/notifications/inbox/read-all', {
    method: 'POST',
    body: {},
  });
}

export function submitEngagementFeedback(input: {
  templateId: string;
  dedupeKey: string;
  action: EngagementFeedbackAction;
}): Promise<EngagementFeedbackResponse> {
  return api<EngagementFeedbackResponse>('/engagement/feedback', {
    method: 'POST',
    body: input,
  });
}

export function scheduleRideIn15(
  payload: ScheduleRidePayload,
): Promise<ScheduledRideResponse> {
  return api<ScheduledRideResponse>('/portal/rides/schedule', {
    method: 'POST',
    idempotencyKey: newIdempotencyKey(),
    body: payload,
  });
}
