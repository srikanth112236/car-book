import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  CalendarClock,
  Car,
  FileText,
  RefreshCw,
  Star,
  Wallet,
} from 'lucide-react';
import {
  RiderApiError,
  riderAppApi,
} from '../api/rider-app.api';
import {
  formatRiderMoney,
  planStatusLabel,
  readRiderOfflineSnapshot,
  readRiderToken,
  saveRiderOfflineSnapshot,
  type RiderEarningsSummaryView,
  type RiderMeView,
  type RiderNotificationView,
} from '../lib/rider-app-view';
import { riderBlockerLabel } from '../lib/rider-availability-view';
import { RiderJobFlowPage } from './RiderJobFlowPage';

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Could not refresh the rider dashboard.';
}

/**
 * Rider dashboard (Chunk 5.10): earnings snapshot, plan status, unread inbox,
 * onboarding blockers and the live offers/active job section so `/rider`
 * remains the one-screen home for a shift. Falls back to the last cached
 * snapshot when offline.
 */
export function RiderHomePage() {
  const [token] = useState(() => readRiderToken());
  const [summary, setSummary] = useState<RiderEarningsSummaryView | null>(null);
  const [me, setMe] = useState<RiderMeView | null>(null);
  const [unread, setUnread] = useState(0);
  const [notifications, setNotifications] = useState<RiderNotificationView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offlineSnapshot, setOfflineSnapshot] = useState(() => readRiderOfflineSnapshot());

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [nextSummary, nextMe, nextNotifications] = await Promise.all([
        riderAppApi.getEarningsSummary(token).catch(() => null),
        riderAppApi.getMe(token).catch(() => null),
        riderAppApi.listNotifications(token, 1, 5).catch(() => []),
      ]);
      if (nextSummary) setSummary(nextSummary);
      if (nextMe) setMe(nextMe);
      const notificationsList = Array.isArray(nextNotifications) ? nextNotifications : [];
      setNotifications(notificationsList);
      const unreadCount = notificationsList.filter((item) => item?.read !== true).length;
      setUnread(unreadCount);
      setError(null);
      if (nextSummary || nextMe) {
        saveRiderOfflineSnapshot({
          fullName: nextMe?.fullName,
          phoneMasked: nextMe?.phoneMasked,
          today: Number(nextSummary?.today ?? 0),
          week: Number(nextSummary?.week ?? 0),
          month: Number(nextSummary?.month ?? 0),
          availableBalance: Number(nextSummary?.availableBalance ?? 0),
          planStatus: nextSummary?.planStatus,
          planCode: nextSummary?.planCode,
          unreadCount,
        });
        setOfflineSnapshot(readRiderOfflineSnapshot());
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const summaryView = summary ?? {
    today: offlineSnapshot?.today ?? 0,
    week: offlineSnapshot?.week ?? 0,
    month: offlineSnapshot?.month ?? 0,
    completedJobs: 0,
    rating: 0,
    planStatus: offlineSnapshot?.planStatus,
    planCode: offlineSnapshot?.planCode,
    availableBalance: offlineSnapshot?.availableBalance ?? 0,
  };
  const blockers = Array.isArray(me?.blockingReasons) ? me!.blockingReasons! : [];
  const displayName = me?.fullName || offlineSnapshot?.fullName || 'Rider';

  return (
    <div data-testid="rider-home-page" className="space-y-4">
      <section
        aria-label="Rider dashboard"
        className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
              Dashboard
            </p>
            <h1 className="mt-0.5 text-lg font-extrabold">Namaste, {displayName}</h1>
            <p className="text-xs text-[#6c655c]">
              {me?.phoneMasked ?? offlineSnapshot?.phoneMasked ?? 'Rider account'}
              {me?.city ? ` · ${me.city}` : ''}
            </p>
          </div>
          <button
            type="button"
            data-testid="rider-home-refresh"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-xl border border-[#e5e2dc] px-2.5 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-45"
          >
            <RefreshCw size={13} aria-hidden />
            Refresh
          </button>
        </div>

        {error ? (
          <p
            role="alert"
            data-testid="rider-home-error"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
          >
            <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </p>
        ) : null}

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">Today</p>
            <p data-testid="rider-home-today" className="mt-1 text-base font-extrabold">
              {formatRiderMoney(summaryView.today)}
            </p>
          </div>
          <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">This week</p>
            <p data-testid="rider-home-week" className="mt-1 text-base font-extrabold">
              {formatRiderMoney(summaryView.week)}
            </p>
          </div>
          <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">This month</p>
            <p data-testid="rider-home-month" className="mt-1 text-base font-extrabold">
              {formatRiderMoney(summaryView.month)}
            </p>
          </div>
          <div className="rounded-xl border border-[#b9dfc6] bg-[#eef8f1] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#1f6b3a]">Balance</p>
            <p data-testid="rider-home-balance" className="mt-1 flex items-center gap-1 text-base font-extrabold text-[#1f6b3a]">
              <Wallet size={14} aria-hidden />
              {formatRiderMoney(summaryView.availableBalance)}
            </p>
          </div>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <Link
            to="/rider/plan"
            className="rounded-xl border border-[#e5e2dc] p-3 text-xs hover:bg-[#faf9f6]"
          >
            <p className="flex items-center gap-1 font-bold">
              <CalendarClock size={14} aria-hidden /> Plan
            </p>
            <p data-testid="rider-home-plan-status" className="mt-1 font-semibold text-[#1f6b3a]">
              {summaryView.planCode ? `${summaryView.planCode} · ` : ''}
              {planStatusLabel(summaryView.planStatus ?? 'none')}
            </p>
            {summaryView.nextRenewalAt ? (
              <p className="mt-0.5 text-[11px] text-[#837b6f]">
                Renews {new Date(summaryView.nextRenewalAt).toLocaleDateString('en-IN')}
              </p>
            ) : null}
          </Link>
          <Link
            to="/rider/inbox"
            className="rounded-xl border border-[#e5e2dc] p-3 text-xs hover:bg-[#faf9f6]"
          >
            <p className="flex items-center gap-1 font-bold">
              <Bell size={14} aria-hidden /> Inbox
            </p>
            <p data-testid="rider-home-unread" className="mt-1 font-semibold">
              {unread} unread notification{unread === 1 ? '' : 's'}
            </p>
            {notifications[0]?.title ? (
              <p className="mt-0.5 truncate text-[11px] text-[#837b6f]">{notifications[0].title}</p>
            ) : null}
          </Link>
          <Link
            to="/rider/documents"
            className="rounded-xl border border-[#e5e2dc] p-3 text-xs hover:bg-[#faf9f6]"
          >
            <p className="flex items-center gap-1 font-bold">
              <FileText size={14} aria-hidden /> Documents
            </p>
            <p className="mt-1 font-semibold">
              {me?.documentsVerified ? 'Documents verified' : 'Onboarding action needed'}
            </p>
            <p className="mt-0.5 text-[11px] text-[#837b6f]">
              {typeof summaryView.rating === 'number' && summaryView.rating > 0 ? (
                <span className="inline-flex items-center gap-0.5">
                  <Star size={11} aria-hidden /> {summaryView.rating.toFixed(1)} ·{' '}
                </span>
              ) : null}
              {Number(summaryView.completedJobs ?? 0)} jobs completed
            </p>
          </Link>
        </div>

        {blockers.length > 0 ? (
          <div
            data-testid="rider-home-blockers"
            className="mt-3 rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] p-3 text-xs text-[#7a5714]"
          >
            <p className="font-bold">Go-online checklist</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {blockers.slice(0, 6).map((code) => (
                <li key={code}>{riderBlockerLabel(code)}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <Link
        to="/rider/ride"
        data-testid="rider-home-local-rides-link"
        className="block rounded-2xl border border-[#1f6b3a]/35 bg-[#eef8f1] p-4 text-xs shadow-sm transition hover:border-[#1f6b3a]"
      >
        <span className="flex items-center gap-1.5 text-sm font-extrabold text-[#1f6b3a]">
          <Car size={16} aria-hidden /> Local rides mode
        </span>
        <span className="mt-1 block leading-relaxed text-[#3f5c47]">
          Start a passenger-rides shift: go online, view full-screen ride offers with countdown and
          upfront net earnings, verify pickup/drop OTP, track waiting and collect payment.
        </span>
      </Link>

      <RiderJobFlowPage />
    </div>
  );
}
