import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';

export const PartnerAnalyticsPage: React.FC = () => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeStage, setActiveStage] = useState<any | null>(null);

  const fetchAnalytics = async () => {
    try {
      setLoading(true);
      const res = await api.get('/superadmin/partner-analytics');
      setData(res.data);
    } catch (e) {
      // API fallback
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAnalytics();
  }, []);

  const conversionFunnel = data?.conversionFunnel || [];
  const planAdoption = data?.planAdoption || [];

  return (
    <div className="p-6 bg-slate-50 min-h-screen space-y-6 text-slate-900">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <span>📈</span> Sales Partner Growth Analytics & Conversion Engine
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            100% real-time database metrics on referral link click conversions, subscriber retention, and plan tier adoption for promo code <strong className="font-mono text-blue-600 font-bold">{data?.promoCode ?? '—'}</strong>.
          </p>
        </div>
        <button onClick={fetchAnalytics} className="px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold transition border border-slate-300 shadow-sm self-start md:self-center">
          Refresh Analytics 🔄
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
          <div className="text-xs font-bold uppercase text-slate-500">Total Referred Onboarded</div>
          <div className="text-2xl font-black text-slate-900 mt-1">{data?.totalReferred ?? 0}</div>
          <div className="text-xs text-slate-400 mt-1">Registered Tenant Accounts</div>
        </div>
        <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
          <div className="text-xs font-bold uppercase text-slate-500">Active Paid Subscribers</div>
          <div className="text-2xl font-black text-emerald-600 mt-1">{data?.activePaidCount ?? 0}</div>
          <div className="text-xs text-emerald-700 font-medium mt-1">Paying referred subscriptions</div>
        </div>
        <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
          <div className="text-xs font-bold uppercase text-slate-500">Weekly Partner Share</div>
          <div className="text-2xl font-black text-indigo-600 mt-1">₹{(data?.weeklyEarnings ?? 0).toLocaleString('en-IN')}/wk</div>
          <div className="text-xs text-slate-400 mt-1">Monthly commission ÷ 4</div>
        </div>
        <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
          <div className="text-xs font-bold uppercase text-slate-500">Monthly Partner Share</div>
          <div className="text-2xl font-black text-purple-600 mt-1">₹{(data?.monthlyEarnings ?? 0).toLocaleString('en-IN')}/mo</div>
          <div className="text-xs text-purple-700 font-medium mt-1">Active Billing Cycle</div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Conversion Funnel */}
        <div className="p-6 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex justify-between items-center">
            <h2 className="text-base font-extrabold text-slate-900">Referral Conversion Funnel</h2>
            <span className="text-xs text-slate-500 font-mono">Real-time Traffic Metrics</span>
          </div>
          <div className="space-y-3">
            {loading ? (
              <div className="p-8 text-center text-xs text-slate-400">Loading conversion metrics...</div>
            ) : (
              conversionFunnel.map((item: any, idx: number) => (
                <div
                  key={idx}
                  onClick={() => setActiveStage(item)}
                  className="p-4 bg-slate-50 hover:bg-slate-100/80 rounded-xl border border-slate-200 flex justify-between items-center text-xs transition cursor-pointer"
                >
                  <div>
                    <div className="font-extrabold text-slate-900">{item.stage}</div>
                    <div className="text-slate-500 mt-0.5">{item.count} total operators • {item.description}</div>
                  </div>
                  <span className="px-3 py-1 bg-blue-100 text-blue-800 font-bold rounded-lg text-xs shadow-sm">
                    {item.rate}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Plan Adoption */}
        <div className="p-6 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex justify-between items-center">
            <h2 className="text-base font-extrabold text-slate-900">Referred Tenant Plan Tier Adoption</h2>
            <span className="text-xs text-slate-500 font-mono">10% Revenue Share Breakdown</span>
          </div>
          <div className="space-y-3">
            {loading ? (
              <div className="p-8 text-center text-xs text-slate-400">Loading plan adoption breakdown...</div>
            ) : (
              planAdoption.map((plan: any, idx: number) => (
                <div key={idx} className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex justify-between items-center text-xs">
                  <div>
                    <div className="font-extrabold text-slate-900">{plan.tier}</div>
                    <div className="text-slate-500 mt-0.5">{plan.activeCount} active operators • {plan.percentage} of referred portfolio</div>
                  </div>
                  <span className="font-extrabold text-emerald-700 text-sm bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-lg">
                    {plan.commissionMonthly}/mo
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Stage Detail Modal */}
      {activeStage && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full p-6 space-y-4 text-slate-900">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <h2 className="text-base font-extrabold">{activeStage.stage}</h2>
              <button onClick={() => setActiveStage(null)} className="text-slate-400 hover:text-slate-600 text-xl font-bold">×</button>
            </div>
            <div className="space-y-3 text-xs">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex justify-between">
                <span className="text-slate-500">Operator Count:</span>
                <span className="font-bold text-slate-900">{activeStage.count}</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex justify-between">
                <span className="text-slate-500">Conversion Rate:</span>
                <span className="font-bold text-blue-700">{activeStage.rate}</span>
              </div>
              <p className="text-slate-600 leading-relaxed">{activeStage.description}</p>
            </div>
            <div className="pt-2 border-t border-slate-100 flex justify-end">
              <button onClick={() => setActiveStage(null)} className="px-4 py-2 bg-slate-200 text-slate-800 rounded-xl font-bold text-xs">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
