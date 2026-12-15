import { useState, useRef, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Icon } from '@/shared/components/ui/Icon';
import { useNotifications, useMarkNotificationRead, useMarkAllNotificationsRead } from '@/features/notifications/hooks/useNotifications';
import { useRealtime, connectSocket } from '@/lib/socket';
import { useRealtimeSocket } from '@/shared/providers/RealtimeSocketProvider';
import { useToast } from '@/shared/components/feedback/Toast';
import { useAuthStore, readPersistedSession } from '@/app/store';
import { useQueryClient } from '@tanstack/react-query';

function timeAgo(dateString?: string): string {
  if (!dateString) return 'Just now';
  const seconds = Math.floor((Date.now() - new Date(dateString).getTime()) / 1000);
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function NotificationsPopover() {
  const [open, setOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const token = readPersistedSession()?.accessToken;
  const { socket, isConnected } = useRealtimeSocket();
  const lastToastRef = useRef<{ id: string; at: number } | null>(null);

  const { data } = useNotifications(undefined, 1, 10);
  const markReadMutation = useMarkNotificationRead();
  const markAllReadMutation = useMarkAllNotificationsRead();

  const notifications = data?.data ?? [];
  const unreadCount = data?.unreadCount ?? notifications.filter((n) => n.status !== 'read').length;

  // Initialize socket connection when authenticated
  useEffect(() => {
    if (token) connectSocket(token);
  }, [token]);

  // Real-time socket event listener for live notifications
  useRealtime<{ id: string; title: string; body?: string; event: string; data?: any }>(
    'notification:legacy',
    (payload) => {
      toast(`🔔 ${payload.title}${payload.body ? `: ${payload.body}` : ''}`, 'info');
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      void qc.invalidateQueries({ queryKey: ['sales'] });
      void qc.invalidateQueries({ queryKey: ['leads'] });
      void qc.invalidateQueries({ queryKey: ['lead'] });
    },
    Boolean(token),
  );

  const handleIncoming = (payload: any, allowToast: boolean) => {
    const now = Date.now();
    const id = String(payload?.id ?? '');
    const duplicate =
      id && lastToastRef.current?.id === id && now - lastToastRef.current.at < 1500;
    if (allowToast && !duplicate && payload?.id) {
      lastToastRef.current = { id, at: now };
      toast(`${payload.title}${payload.body ? `: ${payload.body}` : ''}`, 'info');
    }
    void qc.invalidateQueries({ queryKey: ['notifications'] });
    void qc.invalidateQueries({ queryKey: ['sales'] });
    void qc.invalidateQueries({ queryKey: ['leads'] });
    void qc.invalidateQueries({ queryKey: ['lead'] });
  };

  // N4 granular event (toast + refresh); legacy event only refreshes so the
  // dual emission from older servers never double-toasts.
  useRealtime<any>('notification:new', (payload) => handleIncoming(payload, true), Boolean(token));
  useRealtime<any>('notification', (payload) => handleIncoming(payload, false), Boolean(token));
  useRealtime<any>('notification:read', () => void qc.invalidateQueries({ queryKey: ['notifications'] }), Boolean(token));
  useRealtime<any>('notification:read_all', () => void qc.invalidateQueries({ queryKey: ['notifications'] }), Boolean(token));
  useRealtime<any>('notification:cleared', () => void qc.invalidateQueries({ queryKey: ['notifications'] }), Boolean(token));
  void socket;

  // Close popover when clicking outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const handleNotificationClick = (id: string, linkData?: any) => {
    markReadMutation.mutate(id);
    setOpen(false);
    const deepLink =
      typeof linkData?.deepLink === 'string' &&
      linkData.deepLink.startsWith('/') &&
      !linkData.deepLink.startsWith('//')
        ? linkData.deepLink
        : '';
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
    <div className="relative" ref={popoverRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Notifications"
        aria-expanded={open}
        className="relative flex h-9 w-9 items-center justify-center rounded-lg text-ink-soft transition-all hover:bg-brand-50 hover:text-brand-700"
      >
        <Icon name="bell" className="h-5 w-5" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-extrabold text-white ring-2 ring-surface">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 z-50 w-80 sm:w-96 rounded-xl border border-line bg-surface p-0 shadow-pop animate-in fade-in zoom-in-95 duration-150">
          {/* Popover Header */}
          <div className="flex items-center justify-between border-b border-line/80 px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-ink">Notifications</span>
              {unreadCount > 0 && (
                <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">
                  {unreadCount} unread
                </span>
              )}
              <span
                data-testid="popover-live-status"
                className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  isConnected
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-800'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isConnected ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                {isConnected ? 'Live' : 'Offline'}
              </span>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => markAllReadMutation.mutate()}
                className="text-xs font-semibold text-brand-600 hover:text-brand-700 hover:underline"
              >
                Mark all as read
              </button>
            )}
          </div>

          {/* Notifications List */}
          <div className="max-h-80 overflow-y-auto divide-y divide-line/60">
            {notifications.length === 0 ? (
              <div className="p-6 text-center text-xs text-ink-mute">No notifications yet</div>
            ) : (
              notifications.map((n) => (
                <div
                  key={n._id}
                  onClick={() => handleNotificationClick(n._id, n.data)}
                  className={`group flex cursor-pointer items-start gap-3 p-3 transition-colors hover:bg-brand-50/50 ${
                    n.status !== 'read' ? 'bg-brand-50/20 font-medium' : 'opacity-85'
                  }`}
                >
                  <span
                    className={`mt-1 flex h-2 w-2 shrink-0 rounded-full ${
                      n.status !== 'read' ? 'bg-brand-500' : 'bg-transparent'
                    }`}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="text-xs font-bold text-ink truncate">{n.title}</p>
                      {n.data?.category && (
                        <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-600">
                          {String(n.data.category)}
                        </span>
                      )}
                    </div>
                    {n.body && <p className="mt-0.5 text-xs text-ink-soft line-clamp-2">{n.body}</p>}
                    <span className="mt-1 block text-[10px] text-ink-mute">{timeAgo(n.createdAt)}</span>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Popover Footer */}
          <div className="border-t border-line/80 p-2 text-center">
            <Link
              to="/admin/notifications"
              onClick={() => setOpen(false)}
              className="block w-full py-1.5 text-center text-xs font-bold text-brand-600 hover:text-brand-700 hover:bg-brand-50 rounded-lg transition-colors"
            >
              View all notifications →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
