import React, { useEffect, useState } from 'react';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { api } from '@/lib/api-client';

export const SuperadminPartnerCommissionsPage: React.FC = () => {
  const [timeframe, setTimeframe] = useState<'weekly' | 'monthly' | 'all'>('monthly');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activePartner, setActivePartner] = useState<any | null>(null);
  const [triggeringPayout, setTriggeringPayout] = useState(false);
  const [payoutSuccessMsg, setPayoutSuccessMsg] = useState<string | null>(null);

  const fetchAnalytics = async () => {
    try {
      setLoading(true);
      const res = await api.get(`/superadmin/partner-commissions-analytics?timeframe=${timeframe}`);
      setData(res.data);
    } catch (e) {
      // Fallback
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAnalytics();
  }, [timeframe]);

  const partners = data?.partners || [];
  const weeklyTotal = data?.totalWeeklyCommissions || 0;
  const monthlyTotal = data?.totalMonthlyCommissions || 0;
  const lifetimePaidTotal = data?.totalLifetimePaid || data?.totalAllTimeCommissions || 0;

  const handleTriggerPayout = async (partnerEmail: string, amount: number) => {
    setTriggeringPayout(true);
    setPayoutSuccessMsg(null);
    try {
      const res = await api.post(`/superadmin/partner-payouts/withdraw?email=${encodeURIComponent(partnerEmail)}`, {
        amount,
      });
      setPayoutSuccessMsg(res.data?.message || 'Payout transfer initiated successfully via Razorpay Route!');
      fetchAnalytics();
    } catch (err: any) {
      setPayoutSuccessMsg(`❌ ${err?.response?.data?.message || err?.message || 'Failed to process payout.'}`);
    } finally {
      setTriggeringPayout(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto bg-slate-50 min-h-screen p-6 text-slate-900">
      <PageHeader
        title="SuperAdmin Partner Commissions & Payouts Hub"
        description="Comprehensive real-time tracking of sales referral partners, promo codes, recurring 10% revenue share, and commission payout cycles."
        actions={
          <a href="/superadmin/team" className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl text-xs font-bold transition shadow-sm flex items-center gap-2">
            <span>👥</span> SuperAdmin Staff Roster
          </a>
        }
      />

      {/* Partner Billing Cycle & Payout Policy Information Banner */}
      <div className="p-5 bg-gradient-to-r from-indigo-50/70 via-white to-indigo-50/40 rounded-2xl text-ink border border-indigo-200 shadow-xs space-y-3">
        <div className="flex justify-between items-center flex-wrap gap-2">
          <div className="text-xs uppercase tracking-wider text-indigo-800 font-extrabold flex items-center gap-2">
            <span>🔄</span> Monthly Partner Billing Cycle & Payout Rules
          </div>
          <span className="text-[11px] bg-emerald-100 text-emerald-800 border border-emerald-300 px-3 py-1 rounded-full font-mono font-bold">
            Payout Window: 1st – 3rd of Every Month
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-3.5 bg-white rounded-xl border border-indigo-100 shadow-xs space-y-1">
            <div className="font-bold text-indigo-800">📆 Billing Calculation Cycle</div>
            <div className="text-slate-600 leading-relaxed">
              Commissions are calculated from the <strong>1st to 30th/31st</strong> of every month for all operators with an active paid subscription.
            </div>
          </div>
          <div className="p-3.5 bg-white rounded-xl border border-indigo-100 shadow-xs space-y-1">
            <div className="font-bold text-emerald-800">💸 Flexible Payout Withdrawals</div>
            <div className="text-slate-600 leading-relaxed">
              Partners can request <strong>full or partial payouts</strong> anytime during the month. Unwithdrawn funds stay safely in their wallet balance.
            </div>
          </div>
          <div className="p-3.5 bg-white rounded-xl border border-indigo-100 shadow-xs space-y-1">
            <div className="font-bold text-purple-800">⚡ Automatic Auto-Transfer</div>
            <div className="text-slate-600 leading-relaxed">
              If no manual withdrawal request is submitted by month end, the <strong>full balance is automatically transferred</strong> on the 1st–3rd.
            </div>
          </div>
        </div>
      </div>

      {/* Timeframe Selector Tabs */}
      <div className="flex items-center justify-between border-b border-slate-200 pb-3 flex-wrap gap-3">
        <div className="flex items-center gap-2">
          {(['weekly', 'monthly', 'all'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setTimeframe(tab)}
              className={`px-4 py-2 text-xs font-bold rounded-xl capitalize transition-all border ${
                timeframe === tab
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border-slate-200'
              }`}
            >
              {tab === 'weekly' ? '📅 Weekly Basis (7 Days)' : tab === 'monthly' ? '📆 Monthly Basis (Current Cycle)' : '📊 Lifetime Paid Payouts'}
            </button>
          ))}
        </div>
        <span className="text-xs text-slate-500 font-medium">100% Live MongoDB Database Engine</span>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
          <div className="text-xs font-bold uppercase text-slate-500">Active Sales Partners</div>
          <div className="text-2xl font-black text-slate-900 mt-1">{data?.activePartnerCount || partners.length || 1}</div>
          <div className="text-xs text-slate-400 mt-1">Affiliate Referral Accounts</div>
        </div>
        <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
          <div className="text-xs font-bold uppercase text-slate-500">Weekly Partner Payouts</div>
          <div className="text-2xl font-black text-indigo-600 mt-1">₹{weeklyTotal.toLocaleString('en-IN')}/wk</div>
          <div className="text-xs text-slate-400 mt-1">Estimated 7-Day Revenue Share</div>
        </div>
        <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
          <div className="text-xs font-bold uppercase text-slate-500">Monthly Partner Payouts</div>
          <div className="text-2xl font-black text-emerald-600 mt-1">₹{monthlyTotal.toLocaleString('en-IN')}/mo</div>
          <div className="text-xs text-emerald-700 font-medium mt-1">Active Paid Subscriptions (10%)</div>
        </div>
        <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
          <div className="text-xs font-bold uppercase text-slate-500">Lifetime Paid Payouts</div>
          <div className="text-2xl font-black text-purple-600 mt-1">₹{lifetimePaidTotal.toLocaleString('en-IN')}</div>
          <div className="text-xs text-slate-400 mt-1">Processed settlement records only</div>
        </div>
      </div>

      {/* Partner Commissions Roster Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 font-bold text-slate-900 text-sm flex justify-between items-center">
          <span>Sales Partners Commission Roster — [{timeframe.toUpperCase()} VIEW]</span>
          <span className="text-xs text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-lg font-bold border border-indigo-200">
            Total Filtered Commissions: ₹{(timeframe === 'weekly' ? weeklyTotal : timeframe === 'all' ? lifetimePaidTotal : monthlyTotal).toLocaleString('en-IN')}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="p-3.5">Partner Name</th>
                <th className="p-3.5">Promo Code</th>
                <th className="p-3.5">Referred Admins</th>
                <th className="p-3.5">Weekly Share</th>
                <th className="p-3.5">Monthly Share</th>
                <th className="p-3.5">Lifetime Paid</th>
                <th className="p-3.5 text-right">Commission Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-400">Loading partner commissions data...</td></tr>
              ) : partners.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-400">No sales partner records found.</td></tr>
              ) : (
                partners.map((partner: any) => (
                  <tr key={partner._id} className="hover:bg-slate-50 transition-colors">
                    <td className="p-3.5 font-extrabold text-slate-900">
                      {partner.name}
                      <div className="text-[11px] font-mono text-slate-400 font-normal">{partner.email}</div>
                    </td>
                    <td className="p-3.5">
                      <span className="font-mono font-bold text-xs bg-indigo-50 text-indigo-700 px-2.5 py-1 rounded border border-indigo-200">
                        {partner.promoCode ?? '—'}
                      </span>
                    </td>
                    <td className="p-3.5 text-xs font-semibold">
                      <span className="text-emerald-700 font-bold">{partner.activeReferredCount || 0} Active Paid</span>
                      <span className="text-slate-400 ml-1">({partner.freeTrialCount || 0} Free Trial)</span>
                    </td>
                    <td className="p-3.5 font-bold text-indigo-700">₹{(partner.weeklyEarnings || 0).toLocaleString('en-IN')}/wk</td>
                    <td className="p-3.5 font-bold text-emerald-700">₹{(partner.monthlyEarnings || 0).toLocaleString('en-IN')}/mo</td>
                    <td className="p-3.5 font-bold text-purple-700">₹{(partner.lifetimePaid ?? 0).toLocaleString('en-IN')}</td>
                    <td className="p-3.5 text-right space-x-2">
                      <button
                        onClick={() => { setActivePartner(partner); setPayoutSuccessMsg(null); }}
                        className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl text-xs font-bold border border-indigo-200 transition"
                      >
                        View Details 🔍
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Partner Breakdown Drawer Modal */}
      {activePartner && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full p-6 space-y-4 max-h-[85vh] flex flex-col text-slate-900">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-extrabold">{activePartner.name}</h2>
                <div className="text-xs text-slate-500 font-mono">
                  Promo Code: <strong className="text-indigo-600 font-bold">{activePartner.promoCode ?? '—'}</strong> • {activePartner.email}
                </div>
              </div>
              <button onClick={() => setActivePartner(null)} className="text-slate-400 hover:text-slate-600 text-xl font-bold">×</button>
            </div>

            {payoutSuccessMsg && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-medium">
                ✅ {payoutSuccessMsg}
              </div>
            )}

            <div className="grid grid-cols-3 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs">
              <div>
                <div className="text-slate-500">Weekly Earnings</div>
                <div className="font-bold text-indigo-700 text-sm mt-0.5">₹{(activePartner.weeklyEarnings || 0).toLocaleString('en-IN')}</div>
              </div>
              <div>
                <div className="text-slate-500">Current Monthly Share</div>
                <div className="font-bold text-emerald-700 text-sm mt-0.5">₹{(activePartner.monthlyEarnings || 0).toLocaleString('en-IN')}</div>
              </div>
              <div>
                <div className="text-slate-500">Lifetime Paid</div>
                <div className="font-bold text-purple-700 text-sm mt-0.5">₹{(activePartner.lifetimePaid ?? 0).toLocaleString('en-IN')}</div>
              </div>
            </div>

            <div className="text-xs bg-indigo-50 border border-indigo-200 rounded-xl p-3 text-indigo-900 space-y-1">
              <div className="font-bold flex items-center justify-between">
                <span>🔄 Billing Cycle & Payout Rules</span>
                <span className="text-[10px] bg-white text-indigo-700 px-2 py-0.5 rounded font-mono font-bold">Cycle: 1st – 30th/31st</span>
              </div>
              <p className="text-[11px] text-indigo-800 leading-relaxed">
                Commissions for next month are calculated starting 1st of every month. Automated full transfers occur between 1st–3rd unless a partial/full withdrawal request is submitted earlier.
              </p>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2">
              <div className="text-xs font-bold text-slate-700 uppercase">Referred Car Rental Operators ({activePartner.referrals?.length || 0})</div>
              {(activePartner.referrals || []).length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-400 border rounded-xl">No referred tenant operators linked yet.</div>
              ) : (
                (activePartner.referrals || []).map((ref: any, idx: number) => (
                  <div key={idx} className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex justify-between items-center text-xs">
                    <div>
                      <div className="font-bold text-slate-900">{ref.tenantName}</div>
                      <div className="text-[11px] text-slate-500 font-mono">{ref.adminEmail} • Mode: {ref.locationAccessMode || 'single'}</div>
                    </div>
                    <div className="text-right">
                      {ref.isCommissionActive ? (
                        <div className="font-bold text-emerald-700">+₹{ref.monthlyCommissionEarned}/mo</div>
                      ) : (
                        <div className="font-semibold text-amber-700">₹0 (Free Trial)</div>
                      )}
                      <div className="text-[10px] text-slate-500">{ref.statusNote}</div>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 flex justify-between items-center">
              <button
                disabled={triggeringPayout || (activePartner.monthlyEarnings || 0) <= 0}
                onClick={() => handleTriggerPayout(activePartner.email, activePartner.monthlyEarnings || 1010)}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow transition disabled:opacity-50"
              >
                {triggeringPayout ? 'Processing...' : '⚡ Trigger Razorpay Route Payout'}
              </button>
              <button onClick={() => setActivePartner(null)} className="px-4 py-2 bg-slate-200 text-slate-800 rounded-xl text-xs font-bold">
                Close View
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
