import { useEffect, useState } from 'react';
import { mkMoney } from '@/lib/marketplace-money';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CalendarDays, MapPin, Route as RouteIcon, TrendingUp, Wallet, Zap } from 'lucide-react';
import { portalApi } from '../api/portal.api';
import '@/features/public/components/marketplace/marketplace.css';

interface AnalyticsItem {
  _id: string;
  bookingNumber: string;
  status: string;
  assetClass: string;
  title: string;
  scheduledAt?: string | null;
  createdAt?: string | null;
  total: number;
  oneWay: boolean;
  instantBook: boolean;
  mode: string;
  dropOff?: string | null;
}

interface MarketplaceAnalytics {
  totals: {
    bookings: number;
    upcoming: number;
    completed: number;
    cancelled: number;
    totalSpend: number;
    completedSpend: number;
  };
  statusBreakdown: Record<string, number>;
  monthly: { month: string; label: string; total: number; count: number }[];
  topVehicleTypes: { assetClass: string; label: string; count: number }[];
  oneWayShare: { count: number; total: number; pct: number };
  upcoming: AnalyticsItem[];
  items: AnalyticsItem[];
}

const inr = (n: number) => mkMoney(n);

function fmtDate(iso?: string | null): string {
  if (!iso) return 'Date to be confirmed';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

const STATUS_TONE: Record<string, string> = {
  Pending: 'bg-[#fff3dc] text-[#7a4c08] ring-[#ecd2a5]',
  Confirmed: 'bg-[#e7f1ed] text-[#0b4b40] ring-[#cfe0d9]',
  'Ride Started': 'bg-[#e7f1ed] text-[#0b4b40] ring-[#cfe0d9]',
  'Ride In Progress': 'bg-[#e7f1ed] text-[#0b4b40] ring-[#cfe0d9]',
  Completed: 'bg-[#f1ede4] text-[#4b5752] ring-[#e2dcd0]',
  Cancelled: 'bg-[#fbe9e9] text-[#9a3b3b] ring-[#f0cfcf]',
  'No Show': 'bg-[#fbe9e9] text-[#9a3b3b] ring-[#f0cfcf]',
  Refunded: 'bg-[#f1ede4] text-[#4b5752] ring-[#e2dcd0]',
};

const BAR_TONES = ['bg-[#0f5e4f]', 'bg-[#b7791f]', 'bg-[#23607a]', 'bg-[#7a4c08]', 'bg-[#5d6a65]'];

/** Customer marketplace booking analytics (Phase 5). */
export function PortalMarketplaceAnalyticsPage() {
  const [data, setData] = useState<MarketplaceAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    portalApi
      .marketplaceAnalytics()
      .then((payload) => {
        if (!cancelled) setData(payload as MarketplaceAnalytics);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load your marketplace analytics');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  if (loading && !data) {
    return (
      <div className="mk-root min-h-screen bg-[#f7f4ee]">
        <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
          <div className="mk-shimmer h-8 w-56 rounded-xl" />
          <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="mk-shimmer h-24 rounded-2xl" />
            ))}
          </div>
          <div className="mt-4 mk-shimmer h-56 rounded-2xl" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mk-root min-h-screen bg-[#f7f4ee]">
        <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
            <span>{error || 'Could not load your marketplace analytics'}</span>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-red-700 ring-1 ring-red-200"
            >
              Try again
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { totals } = data;
  const maxMonthly = Math.max(1, ...data.monthly.map((m) => m.total));
  const statusEntries = Object.entries(data.statusBreakdown).sort((a, b) => b[1] - a[1]);
  const maxTypeCount = Math.max(1, ...data.topVehicleTypes.map((t) => t.count));

  return (
    <div className="mk-root min-h-screen bg-[#f7f4ee]">
      <div className="mx-auto max-w-5xl px-4 pb-16 pt-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/customer/marketplace"
            className="mk-tap inline-flex items-center gap-1.5 rounded-full border border-[#e2dcd0] bg-[#fffdf9] px-3.5 py-1.5 text-xs font-semibold text-[#0f5e4f] transition hover:border-[#0f5e4f]/40"
          >
            <ArrowLeft size={13} aria-hidden /> Marketplace trips
          </Link>
          <Link
            to="/marketplace"
            className="mk-tap inline-flex items-center gap-1.5 text-xs font-semibold text-[#0f5e4f] hover:underline"
          >
            Browse marketplace <ArrowRight size={13} aria-hidden />
          </Link>
        </div>

        <div className="mt-4">
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-[#0f5e4f]">
            <TrendingUp size={14} aria-hidden /> Customer analytics
          </div>
          <h1 className="mk-display mt-1 text-3xl font-bold tracking-[-0.03em] text-[#12201c]">Your marketplace activity</h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#5d6a65]">
            Upcoming rentals, total spend, monthly trend, status mix and the vehicle types you book most — every row
            opens the booking detail.
          </p>
        </div>

        {totals.bookings === 0 ? (
          <div className="mt-6 rounded-[24px] border border-dashed border-[#d8d2c5] bg-[#fffdf9] p-8 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#eef5f2] text-[#0f5e4f]">
              <TrendingUp size={20} aria-hidden />
            </div>
            <div className="mk-display mt-3 text-lg font-bold text-[#12201c]">No marketplace bookings yet</div>
            <p className="mt-1 text-xs text-[#77807b]">
              Once you request or book a vehicle, your spending analytics will appear here.
            </p>
            <Link
              to="/marketplace"
              className="mk-tap mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#0f5e4f] px-4 py-2.5 text-xs font-bold text-white"
            >
              Explore the marketplace
            </Link>
          </div>
        ) : (
          <>
            {/* Stat tiles */}
            <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-2xl border border-[#e5dfd3] bg-[#fffdf9] p-4" data-testid="stat-upcoming">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">
                  <CalendarDays size={12} aria-hidden /> Upcoming
                </div>
                <div className="mk-display mt-1.5 text-2xl font-bold text-[#12201c]">{totals.upcoming}</div>
                <div className="mt-0.5 text-[11px] text-[#77807b]">confirmed trips ahead</div>
              </div>
              <div className="rounded-2xl border border-[#e5dfd3] bg-[#fffdf9] p-4" data-testid="stat-bookings">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">
                  <RouteIcon size={12} aria-hidden /> Total bookings
                </div>
                <div className="mk-display mt-1.5 text-2xl font-bold text-[#12201c]">{totals.bookings}</div>
                <div className="mt-0.5 text-[11px] text-[#77807b]">
                  {totals.completed} completed · {totals.cancelled} cancelled
                </div>
              </div>
              <div className="rounded-2xl border border-[#e5dfd3] bg-[#fffdf9] p-4" data-testid="stat-spend">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">
                  <Wallet size={12} aria-hidden /> Total spend
                </div>
                <div className="mk-display mt-1.5 text-2xl font-bold text-[#0f5e4f]">{inr(totals.totalSpend)}</div>
                <div className="mt-0.5 text-[11px] text-[#77807b]">{inr(totals.completedSpend)} on completed trips</div>
              </div>
              <div className="rounded-2xl border border-[#e5dfd3] bg-[#fffdf9] p-4" data-testid="stat-oneway">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">
                  <MapPin size={12} aria-hidden /> One-way share
                </div>
                <div className="mk-display mt-1.5 text-2xl font-bold text-[#12201c]">{data.oneWayShare.pct}%</div>
                <div className="mt-0.5 text-[11px] text-[#77807b]">
                  {data.oneWayShare.count} of {data.oneWayShare.total} bookings
                </div>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,1fr)]">
              {/* Spend by month */}
              <section className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5" aria-labelledby="analytics-spend-title">
                <div className="flex items-center justify-between gap-2">
                  <h2 id="analytics-spend-title" className="mk-display text-lg font-bold tracking-tight text-[#12201c]">
                    Spend by month
                  </h2>
                  <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#9aa39f]">Excludes cancelled</span>
                </div>
                {data.monthly.length === 0 ? (
                  <p className="mt-3 text-xs text-[#77807b]">No spend recorded yet.</p>
                ) : (
                  <div className="mt-4 space-y-3" data-testid="spend-by-month">
                    {data.monthly.map((m) => (
                      <div key={m.month} data-testid="spend-month" data-month={m.month}>
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                          <span className="font-semibold text-[#25332e]">{m.label}</span>
                          <span className="text-[11px] text-[#77807b]">
                            {m.count} booking{m.count === 1 ? '' : 's'} ·{' '}
                            <span className="font-bold text-[#12201c]">{inr(m.total)}</span>
                          </span>
                        </div>
                        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#f1ede4]">
                          <div
                            className="h-full rounded-full bg-[#0f5e4f]"
                            style={{ width: `${Math.max(4, Math.round((m.total / maxMonthly) * 100))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Status breakdown */}
              <section className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5" aria-labelledby="analytics-status-title">
                <h2 id="analytics-status-title" className="mk-display text-lg font-bold tracking-tight text-[#12201c]">
                  Booking status
                </h2>
                <ul className="mt-3 space-y-2" data-testid="status-breakdown">
                  {statusEntries.map(([status, count]) => (
                    <li key={status} className="flex items-center justify-between gap-2 text-xs">
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${STATUS_TONE[status] || 'bg-[#f1ede4] text-[#4b5752] ring-[#e2dcd0]'}`}>
                        {status}
                      </span>
                      <span className="font-bold tabular-nums text-[#12201c]">{count}</span>
                    </li>
                  ))}
                </ul>

                <h2 className="mk-display mt-6 text-lg font-bold tracking-tight text-[#12201c]">Top vehicle types</h2>
                {data.topVehicleTypes.length === 0 ? (
                  <p className="mt-2 text-xs text-[#77807b]">No data yet.</p>
                ) : (
                  <ul className="mt-3 space-y-2.5" data-testid="top-vehicle-types">
                    {data.topVehicleTypes.map((t, index) => (
                      <li key={t.assetClass}>
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[#25332e]">{t.label}</span>
                          <span className="text-[11px] font-bold text-[#12201c]">
                            {t.count} booking{t.count === 1 ? '' : 's'}
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#f1ede4]">
                          <div
                            className={`h-full rounded-full ${BAR_TONES[index % BAR_TONES.length]}`}
                            style={{ width: `${Math.max(8, Math.round((t.count / maxTypeCount) * 100))}%` }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Upcoming */}
            <section className="mt-6" aria-labelledby="analytics-upcoming-title">
              <div className="flex items-center justify-between gap-2">
                <h2 id="analytics-upcoming-title" className="mk-display text-xl font-bold tracking-tight text-[#12201c]">
                  Upcoming trips
                </h2>
                <span className="text-[11px] font-semibold text-[#77807b]">{data.upcoming.length} scheduled</span>
              </div>
              {data.upcoming.length === 0 ? (
                <div className="mt-3 rounded-2xl border border-dashed border-[#d8d2c5] bg-[#fffdf9] px-4 py-4 text-xs text-[#77807b]">
                  No confirmed upcoming trips. Pending requests awaiting owner confirmation appear below.
                </div>
              ) : (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="upcoming-trips">
                  {data.upcoming.map((item) => (
                    <Link
                      key={item._id}
                      to={`/customer/marketplace/${item._id}`}
                      className="mk-tap group rounded-2xl border border-[#e5dfd3] bg-[#fffdf9] p-4 transition hover:border-[#0f5e4f]/40 hover:shadow-[0_18px_40px_-30px_rgba(18,32,28,0.5)]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-[#12201c] group-hover:text-[#0f5e4f]">{item.bookingNumber}</span>
                        <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ring-1 ${STATUS_TONE[item.status] || 'bg-[#f1ede4] text-[#4b5752] ring-[#e2dcd0]'}`}>
                          {item.status}
                        </span>
                      </div>
                      <div className="mt-1.5 text-sm font-bold text-[#12201c]">{item.title}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#5d6a65]">
                        <span className="inline-flex items-center gap-1">
                          <CalendarDays size={12} aria-hidden /> {fmtDate(item.scheduledAt)}
                        </span>
                        <span className="font-bold text-[#12201c]">{inr(item.total)}</span>
                        {item.instantBook && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-[#fff3dc] px-2 py-0.5 text-[10px] font-bold text-[#7a4c08]">
                            <Zap size={10} aria-hidden className="fill-[#d99a2b] text-[#b7791f]" /> Instant
                          </span>
                        )}
                        {item.oneWay && (
                          <span className="rounded-full bg-[#eef6fa] px-2 py-0.5 text-[10px] font-semibold text-[#23607a]">
                            One-way{item.dropOff ? ` → ${item.dropOff}` : ''}
                          </span>
                        )}
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            {/* All rows */}
            <section className="mt-6" aria-labelledby="analytics-all-title">
              <h2 id="analytics-all-title" className="mk-display text-xl font-bold tracking-tight text-[#12201c]">
                All marketplace bookings
              </h2>
              <div className="mt-3 overflow-hidden rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9]" data-testid="analytics-rows">
                {data.items.map((item, index) => (
                  <Link
                    key={item._id}
                    to={`/customer/marketplace/${item._id}`}
                    data-testid="analytics-row"
                    className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-[#fbf9f4] ${
                      index > 0 ? 'border-t border-[#eee8dc]' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#0f5e4f]">{item.bookingNumber}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${STATUS_TONE[item.status] || 'bg-[#f1ede4] text-[#4b5752] ring-[#e2dcd0]'}`}>
                          {item.status}
                        </span>
                        {item.oneWay && (
                          <span className="rounded-full bg-[#eef6fa] px-2 py-0.5 text-[10px] font-semibold text-[#23607a]">One-way</span>
                        )}
                      </div>
                      <div className="mt-1 truncate text-sm font-semibold text-[#12201c]">{item.title}</div>
                      <div className="text-[11px] text-[#77807b]">Booked {fmtDate(item.createdAt)} · Pickup {fmtDate(item.scheduledAt)}</div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="mk-display text-base font-bold text-[#12201c]">{inr(item.total)}</span>
                      <ArrowRight size={15} aria-hidden className="text-[#9aa39f]" />
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
