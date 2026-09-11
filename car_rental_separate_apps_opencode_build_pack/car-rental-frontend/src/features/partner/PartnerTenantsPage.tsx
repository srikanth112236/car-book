import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';

export const PartnerTenantsPage: React.FC = () => {
  const [partnerData, setPartnerData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const fetchTenants = async () => {
    try {
      setLoading(true);
      const res = await api.get<any>('/superadmin/partner-dashboard');
      setPartnerData(res.data);
    } catch (e) {
      // Phase 3: no mock PII fallback — empty state, user retries.
      setPartnerData({ promoCode: null, referrals: [], loadError: true });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTenants();
  }, []);

  const referrals: any[] = partnerData?.referrals || [];
  const promoCode = partnerData?.promoCode ?? '—';

  const filtered = referrals.filter((r) =>
    r.tenantName.toLowerCase().includes(search.toLowerCase()) ||
    r.adminEmail.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="p-6 bg-slate-50 min-h-screen space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <span>🏢</span> Registered Tenant Admins & Operator Roster
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Manage all car rental operators onboarded via your promo code <strong className="font-mono text-blue-600 font-bold">{promoCode}</strong> and track recurring revenue share.
          </p>
        </div>
        <input
          type="text"
          placeholder="Search by company or email..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="px-4 py-2 bg-white border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none w-64 shadow-sm"
        />
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 font-semibold text-slate-900 text-sm flex flex-wrap justify-between items-center gap-2">
          <span>Referred Operators ({filtered.length})</span>
          <span className="text-xs text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded font-bold border border-emerald-200">
            Active Monthly Share: ₹{referrals.reduce((sum, r) => sum + (r.monthlyCommissionEarned || 0), 0).toLocaleString('en-IN')}/mo
          </span>
        </div>

        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="p-3.5">Company Name</th>
                <th className="p-3.5">Admin Email</th>
                <th className="p-3.5">Access Tier</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5">Plan Price</th>
                <th className="p-3.5 text-right">Monthly Share (10%)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={6} className="p-8 text-center text-slate-400">Loading referred operators...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={6} className="p-8 text-center text-slate-400">{partnerData?.loadError ? 'Could not load referred operators. Please retry.' : 'No referred operators yet.'}</td></tr>
              ) : (
                filtered.map((ref, idx) => {
                  const isPaid = ref.isCommissionActive && !ref.isTrial;
                  const isTrial = ref.isTrial;

                  return (
                    <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                      <td className="p-3.5 font-bold text-slate-900">{ref.tenantName}</td>
                      <td className="p-3.5 text-slate-600 font-mono text-xs">{ref.adminEmail}</td>
                      <td className="p-3.5">
                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded uppercase ${ref.locationAccessMode === 'multi' ? 'bg-purple-100 text-purple-800 border border-purple-200' : 'bg-slate-100 text-slate-700 border border-slate-200'}`}>
                          {ref.locationAccessMode || 'single'} ({ref.locationLimit || 1} Loc)
                        </span>
                      </td>
                      <td className="p-3.5">
                        <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full capitalize ${isPaid ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' : isTrial ? 'bg-amber-100 text-amber-800 border border-amber-200' : 'bg-rose-100 text-rose-800 border border-rose-200'}`}>
                          {ref.subscriptionStatus?.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="p-3.5 font-semibold text-slate-900">₹{ref.monthlyPlanPrice?.toLocaleString('en-IN')}</td>
                      <td className={`p-3.5 font-bold text-right ${isPaid ? 'text-emerald-700' : 'text-slate-400'}`}>
                        ₹{ref.monthlyCommissionEarned?.toLocaleString('en-IN') || 0}/mo
                        <div className="text-[10px] font-normal text-slate-500">{ref.statusNote}</div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Card List View */}
        <div className="block md:hidden p-3 space-y-3">
          {loading ? (
            <div className="p-6 text-center text-slate-400 text-xs">Loading referred operators...</div>
          ) : filtered.length === 0 ? (
            <div className="p-6 text-center text-slate-400 text-xs">
              {partnerData?.loadError ? 'Could not load referred operators. Please retry.' : 'No referred operators yet.'}
            </div>
          ) : (
            filtered.map((ref, idx) => {
              const isPaid = ref.isCommissionActive && !ref.isTrial;
              const isTrial = ref.isTrial;

              return (
                <div key={idx} className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2 border-b border-slate-200/60 pb-2">
                    <div>
                      <div className="font-bold text-slate-900 text-sm">{ref.tenantName}</div>
                      <div className="text-[11px] font-mono text-slate-500">{ref.adminEmail}</div>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full capitalize ${
                        isPaid
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                          : isTrial
                          ? 'bg-amber-100 text-amber-800 border border-amber-200'
                          : 'bg-rose-100 text-rose-800 border border-rose-200'
                      }`}
                    >
                      {ref.subscriptionStatus?.replace('_', ' ')}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Tier</span>
                      <span className="font-semibold text-slate-700">
                        {ref.locationAccessMode || 'single'} ({ref.locationLimit || 1} Loc)
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Plan Price</span>
                      <span className="font-semibold text-slate-800">₹{ref.monthlyPlanPrice?.toLocaleString('en-IN')}</span>
                    </div>
                  </div>

                  <div className="border-t border-slate-200/60 pt-2 flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-500">Monthly Share (10%):</span>
                    <div className="text-right">
                      <span className={`font-black text-sm ${isPaid ? 'text-emerald-700' : 'text-slate-500'}`}>
                        ₹{ref.monthlyCommissionEarned?.toLocaleString('en-IN') || 0}/mo
                      </span>
                      {ref.statusNote && (
                        <div className="text-[10px] text-slate-400">{ref.statusNote}</div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
