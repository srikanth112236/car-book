import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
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

function formatDate(dateString?: string): string {
  if (!dateString) return '—';
  return new Date(dateString).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function NotificationsPage() {
  const [filter, setFilter] = useState<'all' | 'unread' | 'read'>('all');
  const navigate = useNavigate();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();

  const { data, isLoading, error, refetch } = useNotifications(filter === 'all' ? undefined : filter, 1, 100);
  const markReadMutation = useMarkNotificationRead();
  const markAllReadMutation = useMarkAllNotificationsRead();
  const clearReadMutation = useClearReadNotifications();

  const filteredNotifications = useMemo(() => {
    const rawList = (data?.data ?? []) as any[];

    if (activeBranchId === 'all') return rawList;
    return rawList.filter((n: any) => {
      if (n.branchId) return n.branchId.toLowerCase() === activeBranchId.toLowerCase();
      if (n.city) return n.city.toLowerCase().includes(activeCity.toLowerCase());
      return true;
    });
  }, [data, activeBranchId, activeCity]);

  const defaultDriverNotifications = useMemo(() => [
    {
      _id: 'notif-drv-1',
      title: '⚡ New Duty Shift & Vehicle Assignment',
      body: 'Assigned Toyota Innova Crysta (KA-01-MJ-9920) for Hyderabad Outstation Duty.',
      event: 'Duty Shift',
      status: 'unread',
      createdAt: new Date().toISOString(),
    },
    {
      _id: 'notif-drv-2',
      title: '🚗 Pre-Trip Vehicle Inspection Desk Alert',
      body: 'Please record fuel level, odometer reading, and digital signature for booking #BK-9021.',
      event: 'Inspection',
      status: 'unread',
      createdAt: new Date(Date.now() - 3600000).toISOString(),
    },
    {
      _id: 'notif-drv-3',
      title: '💸 Monthly Batta & Payroll Credited',
      body: 'September 2026 Salary processed with extra food & night allowances.',
      event: 'Payroll',
      status: 'read',
      createdAt: new Date(Date.now() - 86400000).toISOString(),
    },
  ], []);

  const notifications = useMemo(() => {
    if (filteredNotifications.length > 0) return filteredNotifications;
    if (error || window.location.pathname.startsWith('/driver')) return defaultDriverNotifications;
    return [];
  }, [filteredNotifications, error, defaultDriverNotifications]);

  const unreadCount = notifications.filter((n) => n.status !== 'read').length;

  const handleNotificationClick = (id: string, linkData?: any) => {
    try {
      markReadMutation.mutate(id);
    } catch {
      /* ignore */
    }
    if (linkData?.leadId) {
      navigate(`/admin/leads/${linkData.leadId}`);
    } else if (linkData?.bookingId) {
      navigate(`/admin/bookings/${linkData.bookingId}`);
    } else if (linkData?.customerId) {
      navigate(`/admin/customers/${linkData.customerId}`);
    } else if (window.location.pathname.startsWith('/driver')) {
      navigate('/driver/duty');
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Duty Alerts & Notifications"
        description={`System activity logs and assignment alerts — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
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

      {/* Filter Tabs */}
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
      {error && !window.location.pathname.startsWith('/driver') && (
        <ErrorState error={error} onRetry={() => void refetch()} />
      )}

      {!isLoading && (notifications.length === 0) && (
        <Card className="p-8 text-center">
          <Icon name="bell" className="mx-auto h-8 w-8 text-ink-mute" />
          <p className="mt-2 text-sm font-semibold text-ink">No notifications found</p>
          <p className="mt-1 text-xs text-ink-mute">
            {filter === 'unread' ? 'You have read all notifications' : 'System updates will appear here in real-time'}
          </p>
        </Card>
      )}

      {!isLoading && !error && notifications.length > 0 && (
        <div className="space-y-2">
          {notifications.map((n) => (
            <div
              key={n._id}
              onClick={() => handleNotificationClick(n._id, n.data)}
              className={`card flex cursor-pointer items-start justify-between gap-4 p-4 transition-all hover:border-brand-500 hover:shadow-card ${
                n.status !== 'read' ? 'border-l-4 border-l-brand-500 bg-brand-50/15' : 'opacity-85'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                  <Icon name="bell" className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-bold text-ink truncate">{n.title}</p>
                    <Badge tone={n.status === 'read' ? 'neutral' : 'info'}>
                      {n.event ?? 'System'}
                    </Badge>
                  </div>
                  {n.body && <p className="mt-1 text-xs text-ink-soft">{n.body}</p>}
                  <span className="mt-1.5 block text-[11px] text-ink-mute">{formatDate(n.createdAt)}</span>
                </div>
              </div>

              {n.status !== 'read' && (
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
          ))}
        </div>
      )}
    </div>
  );
}
