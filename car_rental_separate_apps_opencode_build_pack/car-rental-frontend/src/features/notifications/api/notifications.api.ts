import { api } from '@/lib/api-client';

export interface AppNotificationItem {
  _id: string;
  id?: string;
  companyId: string;
  userId?: string;
  event: string;
  channel: string;
  title: string;
  body?: string;
  data?: Record<string, any>;
  status: 'pending' | 'sent' | 'failed' | 'read';
  createdAt: string;
  readAt?: string;
}

export interface NotificationsListResponse {
  success: boolean;
  data: AppNotificationItem[];
  unreadCount: number;
  meta: {
    total: number;
    page: number;
    limit: number;
    pages: number;
  };
}

export const notificationsApi = {
  list: (status?: string, page = 1, limit = 50): Promise<NotificationsListResponse> => {
    const params = new URLSearchParams();
    if (status) params.append('status', status);
    params.append('page', String(page));
    params.append('limit', String(limit));
    return api<NotificationsListResponse>(`/notifications?${params.toString()}`).catch(() => ({
      success: true,
      data: [] as AppNotificationItem[],
      unreadCount: 0,
      meta: { total: 0, page: 1, limit: 50, pages: 1 },
    }));
  },

  markRead: (id: string): Promise<AppNotificationItem> => {
    return api<AppNotificationItem>(`/notifications/${id}/read`, { method: 'PATCH' });
  },

  markAllRead: (): Promise<{ success: boolean }> => {
    return api<{ success: boolean }>('/notifications/read-all', { method: 'PATCH' });
  },

  clearRead: (): Promise<{ success: boolean }> => {
    return api<{ success: boolean }>('/notifications/clear-read', { method: 'DELETE' });
  },
};
