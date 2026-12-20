import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Bell, CheckCircle2, RefreshCw } from 'lucide-react';
import {
  RiderApiError,
  newRiderIdempotencyKey,
  riderAppApi,
} from '../api/rider-app.api';
import {
  formatRiderRelativeTime,
  notificationDeepLink,
  notificationTypeLabel,
  readRiderToken,
  type RiderNotificationView,
} from '../lib/rider-app-view';

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Could not load notifications.';
}

export function RiderInboxPage() {
  const [token] = useState(() => readRiderToken());
  const [items, setItems] = useState<RiderNotificationView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const rows = await riderAppApi.listNotifications(token, 1, 30);
      setItems(Array.isArray(rows) ? rows : []);
      setNowMs(Date.now());
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const markRead = async (id: string) => {
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await riderAppApi.markNotificationRead(token, id, newRiderIdempotencyKey('rider-notif-read'));
      setItems((current) =>
        current.map((item) =>
          item.notificationId === id ? { ...item, read: true } : item,
        ),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const markAll = async () => {
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const ack = await riderAppApi.markAllNotificationsRead(
        token,
        newRiderIdempotencyKey('rider-notif-read-all'),
      );
      setItems((current) => current.map((item) => ({ ...item, read: true })));
      setNotice(ack.message || 'All notifications marked read.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const unread = items.filter((item) => item.read !== true).length;

  return (
    <div data-testid="rider-inbox-page" className="space-y-4">
      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
              Inbox
            </p>
            <h1 className="mt-0.5 flex items-center gap-1.5 text-lg font-extrabold">
              <Bell size={17} aria-hidden /> Notifications
              {unread > 0 ? (
                <span
                  data-testid="rider-inbox-unread"
                  className="rounded-full bg-[#8a2f25] px-2 py-0.5 text-[10px] font-bold text-white"
                >
                  {unread}
                </span>
              ) : null}
            </h1>
          </div>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading || busy}
              className="inline-flex items-center gap-1 rounded-xl border border-[#e5e2dc] px-2.5 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-45"
            >
              <RefreshCw size={13} aria-hidden />
              Refresh
            </button>
            <button
              type="button"
              data-testid="rider-inbox-mark-all"
              onClick={() => void markAll()}
              disabled={busy || unread === 0}
              className="rounded-xl border border-[#1f6b3a] px-2.5 py-1.5 text-xs font-bold text-[#1f6b3a] disabled:opacity-45"
            >
              Mark all read
            </button>
          </div>
        </div>

        {error ? (
          <p
            role="alert"
            data-testid="rider-inbox-error"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
          >
            <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </p>
        ) : null}
        {notice ? (
          <p
            role="status"
            data-testid="rider-inbox-notice"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]"
          >
            <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{notice}</span>
          </p>
        ) : null}
      </section>

      {items.length === 0 && !loading ? (
        <p
          data-testid="rider-inbox-empty"
          className="rounded-2xl border border-[#e5e2dc] bg-white p-4 text-xs text-[#6c655c]"
        >
          No notifications yet. Offer alerts, plan reminders and document expiry reminders will appear here.
        </p>
      ) : null}

      <ul data-testid="rider-inbox-list" className="space-y-2">
        {items.map((item) => {
          const deepLink = notificationDeepLink(item);
          return (
            <li
              key={item.notificationId}
              data-testid="rider-inbox-item"
              data-read={item.read === true ? 'true' : 'false'}
              className={`rounded-2xl border p-4 text-xs shadow-sm ${
                item.read === true
                  ? 'border-[#e5e2dc] bg-white'
                  : 'border-[#c8d7ef] bg-[#f5f8fe]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">
                    {notificationTypeLabel(item.type)}
                  </p>
                  <p className="mt-0.5 text-sm font-bold">{item.title}</p>
                  {item.body ? <p className="mt-1 text-[#555]">{item.body}</p> : null}
                  <p className="mt-1.5 text-[10px] text-[#837b6f]">
                    {formatRiderRelativeTime(item.createdAt, nowMs)}
                    {item.read === true ? ' · read' : ' · unread'}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col gap-1.5">
                  {item.read !== true ? (
                    <button
                      type="button"
                      data-testid={`rider-notification-read-${item.notificationId}`}
                      disabled={busy}
                      onClick={() => void markRead(item.notificationId)}
                      className="rounded-xl border border-[#e5e2dc] bg-white px-2 py-1 text-[10px] font-bold text-[#4a453d] disabled:opacity-45"
                    >
                      Mark read
                    </button>
                  ) : null}
                  {deepLink ? (
                    <Link
                      to={deepLink}
                      className="rounded-xl bg-[#1f6b3a] px-2 py-1 text-center text-[10px] font-bold text-white"
                    >
                      Open
                    </Link>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
