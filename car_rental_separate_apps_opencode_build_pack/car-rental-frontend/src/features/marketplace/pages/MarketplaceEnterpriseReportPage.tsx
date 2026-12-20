import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Building2, Download, Globe2, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, apiUrl, readSession } from '@/lib/api-client';
import { mkMoney } from '@/lib/marketplace-money';
import { useAuthStore } from '@/app/store';

type Overview = {
  generatedAt: string;
  currency: string;
  scope: { type: 'platform' | 'tenant'; companyId: string | null };
  totals: {
    bookings: number;
    confirmedBookings: number;
    liveListings: number;
    activeSellers: number;
    pendingReview: number;
    gmv: number;
    completedGmv: number;
    commissionEarned: number;
    avgBookingValue: number;
    cancellationRatePct: number;
  };
  statusBreakdown: Record<string, number>;
  byAssetClass: { assetClass: string; label: string; bookings: number; gmv: number }[];
  topSellers: { sellerId: string; displayName: string; bookings: number; gmv: number; commission: number }[];
  monthly: { month: string; total: number; count: number }[];
};

function KpiCard({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">{label}</div>
      <div className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">{value}</div>
      {hint && <div className="mt-1 text-[11px] text-slate-500">{hint}</div>}
    </div>
  );
}

/**
 * Marketplace enterprise reporting (Phase 9): GMV, commission, seller and
 * asset-class breakdowns, CSV export and global-readiness pointers. Backend
 * enforces `reports.view` + `marketplace.listings.view_all`; tenants only see
 * their own company scope while platform admins see all or a chosen company.
 */
export function MarketplaceEnterpriseReportPage() {
  const user = useAuthStore((state) => state.user);
  const isPlatform = user?.isPlatformSuperAdmin === true || user?.role === 'SUPERADMIN';
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [companyInput, setCompanyInput] = useState('');
  const [appliedCompanyId, setAppliedCompanyId] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    const query = appliedCompanyId ? `?companyId=${encodeURIComponent(appliedCompanyId)}` : '';
    api<Overview>(`/marketplace/enterprise/overview${query}`)
      .then((data) => {
        if (!cancelled) setOverview(data);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load the marketplace enterprise report');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey, appliedCompanyId]);

  const statusRows = useMemo(
    () =>
      Object.entries(overview?.statusBreakdown ?? {})
        .map(([status, count]) => ({ status, count }))
        .sort((a, b) => b.count - a.count),
    [overview],
  );

  const maxMonthly = useMemo(
    () => Math.max(1, ...(overview?.monthly ?? []).map((row) => row.total)),
    [overview],
  );

  const exportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    setExportMessage('');
    setError('');
    try {
      const token = readSession('staff').accessToken;
      const query = appliedCompanyId ? `?companyId=${encodeURIComponent(appliedCompanyId)}` : '';
      const res = await fetch(`${apiUrl}/marketplace/enterprise/bookings.csv${query}`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `marketplace-bookings-${overview?.scope.companyId || 'all'}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setExportMessage('CSV export downloaded. Columns stay in the settlement currency (INR).');
    } catch (e: any) {
      setError(e?.message || 'Could not export marketplace bookings');
    } finally {
      setExporting(false);
    }
  };

  const applyCompanyFilter = () => {
    setAppliedCompanyId(companyInput.trim());
  };

  return (
    <div className="min-h-screen bg-slate-50 p-6" data-testid="marketplace-enterprise-page">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700">
              <BarChart3 size={14} aria-hidden />
              Marketplace intelligence
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Marketplace enterprise report</h1>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">
              GMV, commission, seller performance and asset-class mix computed from live marketplace bookings. Tenant
              admins see their own company; platform admins see all tenants or a selected company. Export any view as CSV.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setReloadKey((key) => key + 1)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:text-emerald-700"
            >
              <RefreshCw size={13} aria-hidden className={loading ? 'animate-spin' : ''} />
              Refresh
            </button>
            <button
              type="button"
              onClick={exportCsv}
              disabled={exporting || loading}
              data-testid="marketplace-export-csv"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-50"
            >
              <Download size={13} aria-hidden />
              {exporting ? 'Preparing CSV…' : 'Export bookings CSV'}
            </button>
          </div>
        </div>

        {isPlatform && (
          <div className="mt-4 flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-3">
            <label className="flex-1 min-w-[220px] text-xs font-semibold text-slate-600">
              Filter platform view by companyId
              <input
                type="text"
                value={companyInput}
                onChange={(event) => setCompanyInput(event.target.value)}
                placeholder="comp_demo_seed01 (blank = all tenants)"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-normal text-slate-900 outline-none focus:border-emerald-400"
                data-testid="marketplace-company-filter"
              />
            </label>
            <button
              type="button"
              onClick={applyCompanyFilter}
              className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Apply filter
            </button>
            {appliedCompanyId && (
              <button
                type="button"
                onClick={() => {
                  setCompanyInput('');
                  setAppliedCompanyId('');
                }}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-600 hover:border-slate-300"
              >
                All tenants
              </button>
            )}
          </div>
        )}

        {error && (
          <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}
        {exportMessage && (
          <div role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {exportMessage}
          </div>
        )}

        {loading && !overview ? (
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" role="status" aria-label="Loading marketplace report">
            {Array.from({ length: 8 }).map((_, index) => (
              <div key={index} className="h-24 animate-pulse rounded-2xl border border-slate-200 bg-white" />
            ))}
          </div>
        ) : overview ? (
          <>
            <div className="mt-5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="rounded-full bg-slate-900 px-2.5 py-1 font-semibold text-white">
                {overview.scope.type === 'platform' ? 'Platform scope' : 'Tenant scope'}
              </span>
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-700">
                {overview.scope.companyId || 'All tenants'}
              </span>
              <span>Settlement currency {overview.currency} · generated {new Date(overview.generatedAt).toLocaleString()}</span>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <KpiCard label="GMV" value={mkMoney(overview.totals.gmv)} hint={`Completed ${mkMoney(overview.totals.completedGmv)}`} />
              <KpiCard
                label="Commission earned"
                value={mkMoney(overview.totals.commissionEarned)}
                hint={overview.totals.gmv > 0 ? `${((overview.totals.commissionEarned / overview.totals.gmv) * 100).toFixed(1)}% of GMV` : 'No GMV yet'}
              />
              <KpiCard label="Marketplace bookings" value={overview.totals.bookings} hint={`${overview.totals.confirmedBookings} confirmed`} />
              <KpiCard label="Avg booking value" value={mkMoney(overview.totals.avgBookingValue)} hint="Excludes cancelled bookings" />
              <KpiCard label="Live listings" value={overview.totals.liveListings} hint={`${overview.totals.pendingReview} pending review`} />
              <KpiCard label="Active sellers" value={overview.totals.activeSellers} hint="Approved & marketplace-enabled" />
              <KpiCard label="Cancellation rate" value={`${overview.totals.cancellationRatePct}%`} hint="Cancelled / no-show / refunded" />
              <KpiCard label="Report currency" value={overview.currency} hint="Display FX is indicative only" />
            </div>

            <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
              <section className="rounded-2xl border border-slate-200 bg-white p-5" aria-labelledby="enterprise-status-title">
                <h2 id="enterprise-status-title" className="text-sm font-bold text-slate-900">Booking status mix</h2>
                <ul className="mt-3 space-y-2 text-xs">
                  {statusRows.length === 0 ? (
                    <li className="text-slate-500">No marketplace bookings in this scope yet.</li>
                  ) : (
                    statusRows.map((row) => (
                      <li key={row.status} className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-600">{row.status}</span>
                        <span className="font-bold text-slate-900 tabular-nums">{row.count}</span>
                      </li>
                    ))
                  )}
                </ul>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-2" aria-labelledby="enterprise-monthly-title">
                <h2 id="enterprise-monthly-title" className="text-sm font-bold text-slate-900">Monthly GMV trend</h2>
                {overview.monthly.length === 0 ? (
                  <p className="mt-3 text-xs text-slate-500">No monthly data yet.</p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {overview.monthly.map((row) => (
                      <div key={row.month} className="grid grid-cols-[74px_1fr_medium] items-center gap-3 text-xs">
                        <span className="font-semibold text-slate-600 tabular-nums">{row.month}</span>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-emerald-600"
                            style={{ width: `${Math.max(4, Math.round((row.total / maxMonthly) * 100))}%` }}
                          />
                        </div>
                        <span className="text-right font-semibold text-slate-900 tabular-nums">
                          {mkMoney(row.total)} <span className="font-normal text-slate-400">· {row.count}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white" aria-labelledby="enterprise-class-title">
                <div className="border-b border-slate-100 px-5 py-4">
                  <h2 id="enterprise-class-title" className="text-sm font-bold text-slate-900">GMV by asset class</h2>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-2.5">Asset class</th>
                      <th className="px-5 py-2.5 text-right">Bookings</th>
                      <th className="px-5 py-2.5 text-right">GMV</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overview.byAssetClass.length === 0 ? (
                      <tr><td colSpan={3} className="px-5 py-4 text-slate-500">No asset-class data yet.</td></tr>
                    ) : (
                      overview.byAssetClass.map((row) => (
                        <tr key={row.assetClass}>
                          <td className="px-5 py-2.5 font-semibold text-slate-800">{row.label}</td>
                          <td className="px-5 py-2.5 text-right tabular-nums text-slate-600">{row.bookings}</td>
                          <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-slate-900">{mkMoney(row.gmv)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </section>

              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white" aria-labelledby="enterprise-sellers-title">
                <div className="border-b border-slate-100 px-5 py-4">
                  <h2 id="enterprise-sellers-title" className="text-sm font-bold text-slate-900">Top sellers by GMV</h2>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-2.5">Seller</th>
                      <th className="px-5 py-2.5 text-right">Bookings</th>
                      <th className="px-5 py-2.5 text-right">GMV</th>
                      <th className="px-5 py-2.5 text-right">Commission</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overview.topSellers.length === 0 ? (
                      <tr><td colSpan={4} className="px-5 py-4 text-slate-500">No seller performance yet.</td></tr>
                    ) : (
                      overview.topSellers.map((row) => (
                        <tr key={row.sellerId}>
                          <td className="px-5 py-2.5 font-semibold text-slate-800">{row.displayName}</td>
                          <td className="px-5 py-2.5 text-right tabular-nums text-slate-600">{row.bookings}</td>
                          <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-slate-900">{mkMoney(row.gmv)}</td>
                          <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-emerald-700">{mkMoney(row.commission)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </section>
            </div>

            <section className="mt-5 grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-white p-5 md:grid-cols-3" aria-labelledby="enterprise-readiness-title">
              <div className="md:col-span-3">
                <h2 id="enterprise-readiness-title" className="text-sm font-bold text-slate-900">Global &amp; enterprise readiness</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Honest boundaries: display FX is indicative only; settlement, ledger entries and payments stay in INR.
                </p>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                  <Globe2 size={14} aria-hidden className="text-emerald-700" /> White-label storefront
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">
                  Tenant-slug storefronts render at <code>/t/:slug/marketplace</code> with tenant branding, contact
                  details, scoped live supply and canonical SEO metadata.
                </p>
                <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-semibold">
                  <a href="/marketplace" target="_blank" rel="noreferrer" className="text-emerald-700 hover:underline">
                    Open marketplace
                  </a>
                  <a
                    href={`${apiUrl}/public/marketplace/sitemap.xml`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-emerald-700 hover:underline"
                  >
                    Sitemap XML
                  </a>
                </div>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                  <Building2 size={14} aria-hidden className="text-emerald-700" /> Enterprise exports
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">
                  CSV export is scoped to this report, audited as <code>marketplace.enterprise.export</code> and keeps
                  money columns in the settlement currency with cancelled bookings zeroed.
                </p>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                  <ShieldCheck size={14} aria-hidden className="text-emerald-700" /> Guarded access
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">
                  Backend requires <code>reports.view</code> plus the marketplace capability; tenant users are always
                  confined to their own company scope.
                </p>
              </div>
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}
