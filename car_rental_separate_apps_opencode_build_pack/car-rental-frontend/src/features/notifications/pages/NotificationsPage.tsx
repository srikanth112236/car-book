import { useDeferredValue, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { Icon } from '@/shared/components/ui/Icon';
import {
  useNotifications,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
  useClearReadNotifications,
} from '@/features/notifications/hooks/useNotifications';
import { useBranchStore } from '@/app/branch-store';
import { useRealtimeSocket } from '@/shared/providers/RealtimeSocketProvider';
import { useRealtime } from '@/lib/socket';

const CATEGORY_OPTIONS = [
  'booking',
  'dispatch',
  'crm',
  'finance',
  'inspection',
  'fleet',
  'contract',
  'subscription',
  'support',
  'approval',
  'platform',
  'marketing',
];

function relativeTime(dateString?: string): string {
  if (!dateString) return '-';
  const when = new Date(dateString).getTime();
  if (!Number.isFinite(when)) return '-';
  const seconds = Math.floor((Date.now() - when) / 1000);
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(dateString).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function notificationCategory(n: any): string {
  return String(n?.data?.category || n?.data?.templateKey || n?.event || 'system').split('.')[0];
}

export function NotificationsPage() {
  const [filter, setFilter] = useState<'all' | 'unread' | 'read'>('all');
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { socket, isConnected } = useRealtimeSocket();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();

  const filters = useMemo(
    () => ({
      category: category || undefined,
      search: deferredSearch.trim() || undefined,
    }),
    [category, deferredSearch],
  );

  const { data, isLoading, error, refetch, isFetching } = useNotifications(
    filter === 'all' ? undefined : filter,
    1,
    100,
    filters,
  );
  const markReadMutation = useMarkNotificationRead();
  const markAllReadMutation = useMarkAllNotificationsRead();
  const clearReadMutation = useClearReadNotifications();

  const syncNotifications = () => {
    void qc.invalidateQueries({ queryKey: ['notifications'] });
  };
  useRealtime('notification:new', syncNotifications, Boolean(socket));
  useRealtime('notification:read', syncNotifications, Boolean(socket));
  useRealtime('notification:read_all', syncNotifications, Boolean(socket));
  useRealtime('notification:cleared', syncNotifications, Boolean(socket));

  const filteredNotifications = useMemo(() => {
    const rawList = (data?.data ?? []) as any[];
    if (activeBranchId === 'all') return rawList;
    return rawList.filter((n: any) => {
      if (n.branchId) return n.branchId.toLowerCase() === activeBranchId.toLowerCase();
      if (n.city) return n.city.toLowerCase().includes(activeCity.toLowerCase());
      return true;
    });
  }, [data, activeBranchId, activeCity]);

  const notifications = filteredNotifications;
  const unreadCount =
    data?.unreadCount ?? notifications.filter((n) => n.status !== 'read').length;
  const totalCount = data?.meta?.total ?? notifications.length;
  const hasActiveFilters = Boolean(category || search.trim());

  const handleNotificationClick = (id: string, linkData?: any) => {
    const target = notifications.find((row) => row._id === id);
    if (target?.status !== 'read') {
      try {
        markReadMutation.mutate(id);
      } catch {
        /* ignore */
      }
    }
    const isDriverPath = window.location.pathname.startsWith('/driver');
    const deepLink =
      typeof linkData?.deepLink === 'string' &&
      linkData.deepLink.startsWith('/') &&
      !linkData.deepLink.startsWith('//')
        ? linkData.deepLink
        : '';
    if (isDriverPath) {
      navigate(deepLink.startsWith('/driver') ? deepLink : '/driver/duty');
      return;
    }
    if (deepLink) {
      navigate(deepLink);
    } else if (linkData?.leadId) {
      navigate(`/admin/leads/${linkData.leadId}`);
    } else if (linkData?.bookingId) {
      navigate(`/admin/bookings/${linkData.bookingId}`);
    } else if (linkData?.customerId) {
      navigate(`/admin/customers/${linkData.customerId}`);
    }
  };

  return (
    <div className="space-y-5" data-testid="notification-page">
      <PageHeader
        title="Duty Alerts & Notifications"
        description={`Live notification centre for operational alerts and assignment updates - Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="notification-live-status"
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${
                isConnected
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isConnected ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              {isConnected ? 'Live' : 'Reconnecting...'}
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => markAllReadMutation.mutate()}
              disabled={markAllReadMutation.isPending || unreadCount === 0}
            >
              Mark all as read
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => clearReadMutation.mutate()}
              disabled={clearReadMutation.isPending}
            >
              Clear read
            </Button>
          </div>
        }
      />

      <Card className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <label htmlFor="notification-search" className="field-label">
                Search notifications
              </label>
              <input
                id="notification-search"
                data-testid="notification-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by title or message..."
                className="mt-1 h-10 w-full rounded-md border border-line bg-surface px-3 text-sm"
              />
            </div>
            <div className="w-full sm:w-52">
              <label htmlFor="notification-category" className="field-label">
                Category
              </label>
              <select
                id="notification-category"
                data-testid="notification-category-filter"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 h-10 w-full rounded-md border border-line bg-surface px-2 text-sm"
              >
                <option value="">All categories</option>
                {CATEGORY_OPTIONS.map((item) => (
                  <option key={item} value={item}>
                    {item.charAt(0).toUpperCase() + item.slice(1)}
                  </option>
                ))}
              </select>
            </div>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setCategory('');
                }}
              >
                Reset filters
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
            <span data-testid="notification-unread-count">
              <Badge tone="info">{unreadCount} unread</Badge>
            </span>
            <span>
              Showing {notifications.length} of {totalCount}
              {isFetching ? ' - updating...' : ''}
            </span>
          </div>
        </div>
      </Card>

      <div className="flex items-center gap-2 border-b border-line pb-2">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
            filter === 'all'
              ? 'bg-brand-600 text-white shadow-xs'
              : 'text-ink-soft hover:bg-brand-50 hover:text-brand-700'
          }`}
        >
          All
        </button>
        <button
          type="button"
          onClick={() => setFilter('unread')}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
            filter === 'unread'
              ? 'bg-brand-600 text-white shadow-xs'
              : 'text-ink-soft hover:bg-brand-50 hover:text-brand-700'
          }`}
        >
          Unread
          {unreadCount > 0 && (
            <span className="rounded-full bg-brand-100 px-1.5 py-0.2 text-[10px] font-extrabold text-brand-700">
              {unreadCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setFilter('read')}
          className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
            filter === 'read'
              ? 'bg-brand-600 text-white shadow-xs'
              : 'text-ink-soft hover:bg-brand-50 hover:text-brand-700'
          }`}
        >
          Read
        </button>
      </div>

      {isLoading && <Skeleton className="h-64 w-full" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}

      {!isLoading && !error && notifications.length === 0 && (
        <Card className="p-8 text-center" data-testid="notification-empty-state">
          <Icon name="bell" className="mx-auto h-8 w-8 text-ink-mute" />
          <p className="mt-2 text-sm font-semibold text-ink">
            {hasActiveFilters ? 'No notifications match these filters' : 'No notifications found'}
          </p>
          <p className="mt-1 text-xs text-ink-mute">
            {hasActiveFilters
              ? 'Try clearing the search or category filter.'
              : filter === 'unread'
                ? 'You have read all notifications.'
                : 'New in-app notifications appear here in real time.'}
          </p>
        </Card>
      )}

      {!isLoading && !error && notifications.length > 0 && (
        <div className="space-y-2">
          {notifications.map((n) => {
            const isRead = n.status === 'read';
            return (
              <div
                key={n._id}
                data-testid="notification-row"
                data-status={isRead ? 'read' : 'unread'}
                data-event={n.event}
                onClick={() => handleNotificationClick(n._id, n.data)}
                className={`card flex cursor-pointer items-start justify-between gap-4 p-4 transition-all hover:border-brand-500 hover:shadow-card ${
                  !isRead ? 'border-l-4 border-l-brand-500 bg-brand-50/15' : 'opacity-85'
                }`}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                    <Icon name="bell" className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {!isRead && <span className="h-2 w-2 rounded-full bg-brand-500" aria-label="Unread" />}
                      <p className="truncate text-sm font-bold text-ink">{n.title}</p>
                      <Badge tone="neutral">{notificationCategory(n)}</Badge>
                      <Badge tone={isRead ? 'neutral' : 'info'}>{n.event ?? 'System'}</Badge>
                    </div>
                    {n.body && <p className="mt-1 text-xs text-ink-soft">{n.body}</p>}
                    <span className="mt-1.5 block text-[11px] text-ink-mute">
                      {relativeTime(n.createdAt)}
                      {n.data?.deepLink ? ` - ${n.data.deepLink}` : ''}
                    </span>
                  </div>
                </div>

                {!isRead && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={(e) => {
                      e.stopPropagation();
                      markReadMutation.mutate(n._id);
                    }}
                    className="shrink-0 text-xs"
                  >
                    Mark read
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
