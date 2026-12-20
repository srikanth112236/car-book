import { useState, useEffect, useCallback } from 'react';
import { usePortalStore } from '../store';
import { portalApi, type PortalNotification } from '../api/portal.api';
import { connectSocket } from '@/lib/socket';
import { getCustomerAccessToken } from '@/lib/session-memory';

export interface CustomerNotificationItem {
  id: string;
  title: string;
  message: string;
  timestamp: string;
  type: 'booking' | 'payment' | 'contract' | 'support' | 'offer';
  read: boolean;
  link?: string;
}

function relativeTime(value: string): string {
  const when = new Date(value).getTime();
  if (!Number.isFinite(when)) return '';
  const diff = Math.max(0, Date.now() - when);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min${mins === 1 ? '' : 's'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

function toItem(n: PortalNotification): CustomerNotificationItem {
  return {
    id: n.id,
    title: n.title,
    message: n.message,
    timestamp: relativeTime(n.timestamp),
    type: n.type,
    read: n.read,
    link: n.link,
  };
}

function customerToken(): string | undefined {
  return getCustomerAccessToken() || undefined;
}

export function useCustomerRealtimeNotifications() {
  const phone = usePortalStore((s) => s.phone);
  const [notifications, setNotifications] = useState<CustomerNotificationItem[]>([]);
  const [isConnected, setIsConnected] = useState<boolean>(false);
  // Access tokens are volatile and restored from the HttpOnly refresh cookie
  // after a reload. Re-run the loader when that refresh lands so the bell
  // does not stay empty until the next focus/interval tick.
  const [sessionTick, setSessionTick] = useState(0);

  const load = useCallback(async () => {
    if (!phone || !customerToken()) return;
    try {
      const rows = await portalApi.notifications();
      setNotifications(rows.map(toItem));
    } catch {
      setIsConnected(false);
    }
  }, [phone]);

  useEffect(() => {
    const onSessionRefresh = () => setSessionTick((n) => n + 1);
    window.addEventListener('wh-session-refresh', onSessionRefresh);
    return () => window.removeEventListener('wh-session-refresh', onSessionRefresh);
  }, []);

  // On a hard reload the refresh event can land before this popover mounts.
  // Poll briefly for the volatile token, then trigger the loader once it lands.
  useEffect(() => {
    if (!phone || customerToken()) return;
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      if (customerToken()) {
        window.clearInterval(timer);
        setSessionTick((n) => n + 1);
      } else if (tries >= 20) {
        window.clearInterval(timer);
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [phone, sessionTick]);

  useEffect(() => {
    if (!phone) {
      setNotifications([]);
      return;
    }
    void load();

    const timer = window.setInterval(() => void load(), 30_000);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);

    let socket: ReturnType<typeof connectSocket> | null = null;
    const reload = () => void load();
    try {
      socket = connectSocket(customerToken());
      setIsConnected(Boolean(socket?.connected));
      socket?.on('connect', () => setIsConnected(true));
      socket?.on('disconnect', () => setIsConnected(false));
      socket?.on('notification:new', reload);
      socket?.on('notification', reload);
      socket?.on('notification:read', reload);
      socket?.on('notification:read_all', reload);
      socket?.on('notification:cleared', reload);
    } catch {
      socket = null;
      setIsConnected(false);
    }

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      socket?.off('connect');
      socket?.off('disconnect');
      socket?.off('notification:new', reload);
      socket?.off('notification', reload);
      socket?.off('notification:read', reload);
      socket?.off('notification:read_all', reload);
      socket?.off('notification:cleared', reload);
    };
  }, [phone, load, sessionTick]);

  const markAsRead = useCallback((id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    void portalApi.markNotificationRead(id).catch(() => {});
  }, []);

  const markAllAsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    void portalApi.markAllNotificationsRead().catch(() => {});
  }, []);

  const unreadCount = notifications.filter((n) => !n.read).length;

  return {
    notifications,
    unreadCount,
    isConnected,
    markAsRead,
    markAllAsRead,
  };
}
