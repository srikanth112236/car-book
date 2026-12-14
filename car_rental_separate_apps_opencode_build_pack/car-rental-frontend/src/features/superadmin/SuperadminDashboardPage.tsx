import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { readPersistedSession } from '@/app/store';
import { Link } from 'react-router-dom';

interface AnalyticsData {
  totalTenants: number;
  activeTenants: number;
  pendingTrialTenants: number;
  suspendedTenants: number;
  singleLocationCount: number;
  multiLocationCount: number;
  totalAdmins: number;
  mrr?: number;
  arr?: number;
  arpu?: number;
  churnRate?: number;
  activeTrialCount?: number;
  convertedTrialCount?: number;
  trialConversionRate?: number;
  pastDueCount?: number;
  totalVehicles?: number;
  totalGmv?: number;
  activePaidTenants?: number;
}

interface RevenueSnapshot {
  _id: string;
  period: string;
  currency: string;
  mrr: number;
  arr: number;
  arpu: number;
  activeTenants: number;
  activePaidTenants: number;
  newTenants: number;
  churnedTenants: number;
  churnRate: number;
  totalGmv: number;
  generatedAt: string;
}

export const SuperadminDashboardPage: React.FC = () => {
  const [stats, setStats] = useState<AnalyticsData | null>(null);
  const [snapshots, setSnapshots] = useState<RevenueSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [snapshotBusy, setSnapshotBusy] = useState(false);

  const fetchAnalytics = async () => {
    try {
      const session = readPersistedSession();
      const [data, revenue] = await Promise.all([
        api<AnalyticsData>('/superadmin/analytics', { token: session?.accessToken }),
        api<any>('/superadmin/revenue-snapshots?limit=12', { token: session?.accessToken }),
      ]);
      setStats(data);
      setSnapshots(Array.isArray(revenue?.data) ? revenue.data : []);
    } catch (err) {
      console.error('Failed to load analytics', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchAnalytics();
  }, []);

  const generateSnapshot = async () => {
    setSnapshotBusy(true);
    try {
      const session = readPersistedSession();
      await api('/superadmin/revenue-snapshots', { method: 'POST', body: {}, token: session?.accessToken });
      await fetchAnalytics();
    } finally {
      setSnapshotBusy(false);
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto bg-slate-50 min-h-screen text-slate-900">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <span className="text-xs uppercase tracking-wider font-bold text-indigo-700 bg-indigo-50 px-3 py-1 rounded-full border border-indigo-200">
            Platform Master Console
          </span>
          <h1 className="text-2xl font-extrabold text-slate-900 mt-2">Platform SuperAdmin Control Center</h1>
          <p className="text-xs text-slate-500 mt-1">
            Global view of registered Admins, multi-tenant company locations, and SaaS BI analytics.
          </p>
        </div>
        <Link
          to="/superadmin/tenants"
          className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl font-bold text-xs shadow transition"
        >
          + Register New Admin Account
        </Link>
      </div>

      {loading ? (
        <div className="text-center py-12 text-xs text-slate-500">Loading SuperAdmin Dashboard metrics...</div>
      ) : (
        <>
          {/* Executive SaaS BI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-1">
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">MRR (Monthly Recurring)</div>
              <div className="text-2xl font-black text-indigo-700">₹{(stats?.mrr ?? 0).toLocaleString()}</div>
              <div className="text-[11px] font-bold text-indigo-600">ARR: ₹{(stats?.arr ?? 0).toLocaleString()}</div>
            </div>

            <div className="bg-emerald-50/60 border border-emerald-200 rounded-2xl p-5 shadow-sm space-y-1">
              <div className="text-xs font-semibold text-emerald-800 uppercase tracking-wider">Active Paid Subscribers</div>
              <div className="text-2xl font-black text-emerald-950">{stats?.activeTenants ?? 0}</div>
              <div className="text-[11px] font-bold text-emerald-700">ARPU: ₹{(stats?.arpu ?? 0).toLocaleString()} / tenant</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-1">
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Platform Fleet Size</div>
              <div className="text-2xl font-black text-slate-900">{stats?.totalVehicles ?? 0}</div>
              <div className="text-[11px] font-bold text-teal-700">Active Vehicles Across India</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-1">
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Platform GMV</div>
              <div className="text-2xl font-black text-slate-900">₹{(stats?.totalGmv ?? 0).toLocaleString()}</div>
              <div className="text-[11px] font-bold text-slate-500">Gross Rental Volume</div>
            </div>
          </div>

          {/* Secondary Metric Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Registered Admins</div>
              <div className="text-xl font-bold text-slate-900 mt-1">{stats?.totalTenants ?? 0}</div>
            </div>

            <div className="bg-amber-50/60 border border-amber-200 rounded-2xl p-4 shadow-sm">
              <div className="text-xs font-semibold text-amber-900 uppercase tracking-wider">Pending trial activation</div>
              <div className="text-xl font-bold text-amber-950 mt-1">{stats?.pendingTrialTenants ?? 0}</div>
            </div>

            <div className="bg-rose-50/60 border border-rose-200 rounded-2xl p-4 shadow-sm">
              <div className="text-xs font-semibold text-rose-900 uppercase tracking-wider">Net Churn Rate</div>
              <div className="text-xl font-bold text-rose-950 mt-1">{stats?.churnRate ?? 0}%</div>
            </div>

            <div className="bg-indigo-50/60 border border-indigo-200 rounded-2xl p-4 shadow-sm">
              <div className="text-xs font-semibold text-indigo-900 uppercase tracking-wider">Location Access Ratio</div>
              <div className="text-sm font-bold text-indigo-950 mt-1">
                {stats?.singleLocationCount ?? 0} Single / {stats?.multiLocationCount ?? 0} Multi
              </div>
            </div>

            <div className="bg-sky-50/60 border border-sky-200 rounded-2xl p-4 shadow-sm">
              <div className="text-xs font-semibold text-sky-900 uppercase tracking-wider">Active Trials</div>
              <div className="text-xl font-bold text-sky-950 mt-1">{stats?.activeTrialCount ?? 0}</div>
            </div>

            <div className="bg-violet-50/60 border border-violet-200 rounded-2xl p-4 shadow-sm">
              <div className="text-xs font-semibold text-violet-900 uppercase tracking-wider">Trial Conversion</div>
              <div className="text-xl font-bold text-violet-950 mt-1">{stats?.trialConversionRate ?? 0}%</div>
              <div className="text-[11px] text-violet-700 mt-1">{stats?.convertedTrialCount ?? 0} converted</div>
            </div>

            <div className="bg-orange-50/60 border border-orange-200 rounded-2xl p-4 shadow-sm">
              <div className="text-xs font-semibold text-orange-900 uppercase tracking-wider">Past Due Accounts</div>
              <div className="text-xl font-bold text-orange-950 mt-1">{stats?.pastDueCount ?? 0}</div>
            </div>
          </div>

          {/* Revenue snapshot ledger */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Revenue & churn snapshot ledger</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Monthly MRR/ARR, new tenants and period churn calculated from the previous snapshot.
                </p>
              </div>
              <button
                onClick={() => void generateSnapshot()}
                disabled={snapshotBusy}
                className="bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white px-4 py-2 rounded-xl text-xs font-bold"
              >
                {snapshotBusy ? 'Generating…' : 'Generate current snapshot'}
              </button>
            </div>

            {snapshots.length === 0 ? (
              <p className="text-xs text-slate-500">
                No revenue snapshots yet. The scheduler runs daily and upserts the current month; use the button to generate one now.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-xl bg-indigo-50 border border-indigo-200 p-3">
                    <div className="text-[10px] uppercase font-bold text-indigo-800">Period MRR</div>
                    <div className="text-xl font-black text-indigo-950">₹{snapshots[0].mrr.toLocaleString()}</div>
                    <div className="text-[10px] text-indigo-700">{snapshots[0].period} · ARR ₹{snapshots[0].arr.toLocaleString()}</div>
                  </div>
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                    <div className="text-[10px] uppercase font-bold text-emerald-800">New tenants</div>
                    <div className="text-xl font-black text-emerald-950">+{snapshots[0].newTenants}</div>
                    <div className="text-[10px] text-emerald-700">vs previous snapshot</div>
                  </div>
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3">
                    <div className="text-[10px] uppercase font-bold text-rose-800">Churned tenants</div>
                    <div className="text-xl font-black text-rose-950">-{snapshots[0].churnedTenants}</div>
                    <div className="text-[10px] text-rose-700">{snapshots[0].churnRate}% period churn</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <div className="text-[10px] uppercase font-bold text-slate-500">Active paid</div>
                    <div className="text-xl font-black text-slate-900">{snapshots[0].activePaidTenants}</div>
                    <div className="text-[10px] text-slate-500">{snapshots[0].activeTenants} active/trial</div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-[10px] uppercase text-slate-500 border-b">
                      <tr>
                        <th className="py-2">Period</th>
                        <th>MRR</th>
                        <th>Active</th>
                        <th>New</th>
                        <th>Churned</th>
                        <th>Churn %</th>
                        <th>Generated</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snapshots.slice(0, 6).map((snapshot) => (
                        <tr key={snapshot._id} className="border-b last:border-0">
                          <td className="py-2 font-mono font-bold">{snapshot.period}</td>
                          <td>₹{snapshot.mrr.toLocaleString()}</td>
                          <td>{snapshot.activeTenants}</td>
                          <td className="text-emerald-700">+{snapshot.newTenants}</td>
                          <td className="text-rose-700">-{snapshot.churnedTenants}</td>
                          <td>{snapshot.churnRate}%</td>
                          <td className="text-slate-500">{new Date(snapshot.generatedAt).toLocaleDateString('en-IN')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {/* Quick Actions */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
              <h2 className="text-base font-bold text-slate-900">SuperAdmin Operations Console</h2>
              <div className="flex flex-wrap gap-3">
                <Link
                  to="/superadmin/tenants"
                  className="bg-slate-100 hover:bg-slate-200 text-slate-800 px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 transition"
                >
                  Manage Registered Admins
                </Link>
                <Link
                  to="/superadmin/subscriptions-roster"
                  className="bg-slate-100 hover:bg-slate-200 text-slate-800 px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 transition"
                >
                  Subscription Roster
                </Link>
                <Link
                  to="/superadmin/system-health"
                  className="bg-slate-100 hover:bg-slate-200 text-slate-800 px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 transition"
                >
                  Gateway & Webhook Health
                </Link>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-2">
              <h2 className="text-base font-bold text-slate-900">Trial & Billing Rules</h2>
              <p className="text-xs text-slate-600">
                • New Admins complete the configured trial activation payment before the trial starts.
              </p>
              <p className="text-xs text-slate-600">
                • Support impersonation sessions are logged under Security Audit Trail.
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
