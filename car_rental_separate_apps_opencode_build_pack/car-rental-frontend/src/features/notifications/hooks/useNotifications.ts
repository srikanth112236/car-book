import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notificationsApi, type NotificationListFilters } from '../api/notifications.api';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

export function useNotifications(
  status?: string,
  page = 1,
  limit = 50,
  filters: NotificationListFilters = {},
) {
  return useQuery({
    queryKey: [
      'notifications',
      status ?? 'all',
      page,
      limit,
      filters.category ?? '',
      filters.search ?? '',
      filters.channel ?? '',
    ],
    queryFn: () => notificationsApi.list(status, page, limit, filters),
    retry: false,
    refetchInterval: 30000, // Poll every 30s as fallback to Socket.IO
  });
}

export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => notificationsApi.markRead(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useMarkAllNotificationsRead() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => notificationsApi.markAllRead(),
    onSuccess: () => {
      toast('All notifications marked as read', 'ok');
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err: unknown) => {
      toast(err instanceof ApiError ? err.message : 'Action failed', 'danger');
    },
  });
}

export function useClearReadNotifications() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => notificationsApi.clearRead(),
    onSuccess: () => {
      toast('Read notifications cleared', 'ok');
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err: unknown) => {
      toast(err instanceof ApiError ? err.message : 'Action failed', 'danger');
    },
  });
}
