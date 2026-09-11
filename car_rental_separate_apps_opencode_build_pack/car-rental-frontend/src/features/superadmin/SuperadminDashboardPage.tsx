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
  totalVehicles?: number;
  totalGmv?: number;
}

export const SuperadminDashboardPage: React.FC = () => {
  const [stats, setStats] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchAnalytics = async () => {
      try {
        const session = readPersistedSession();
        const data = await api<AnalyticsData>('/superadmin/analytics', {
          token: session?.accessToken,
        });
        setStats(data);
      } catch (err) {
        console.error('Failed to load analytics', err);
      } finally {
        setLoading(false);
      }
    };
    fetchAnalytics();
  }, []);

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
              <div className="text-xs font-semibold text-amber-900 uppercase tracking-wider">Pending ₹11 Trial Pay</div>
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
                • New Admins complete ₹11 payment to activate 7-day trial.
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
