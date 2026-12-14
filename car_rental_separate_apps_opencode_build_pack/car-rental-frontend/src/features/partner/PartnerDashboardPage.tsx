import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { RoleWelcomeGuideModal } from '@/shared/components/ui/RoleWelcomeGuideModal';

export const PartnerDashboardPage: React.FC = () => {
  const [partnerData, setPartnerData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Tenant Onboarding Form State
  const [companyName, setCompanyName] = useState('');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPhone, setAdminPhone] = useState('');
  const [locationMode, setLocationMode] = useState<'single' | 'multi'>('single');
  const [locationLimit, setLocationLimit] = useState(1);
  const [planCode, setPlanCode] = useState('starter_single');

  const fetchPartner = async () => {
    try {
      setLoading(true);
      const res = await api.get('/superadmin/partner-dashboard');
      setPartnerData(res.data);
    } catch (e) {
      setPartnerData({
        name: 'Sales Partner',
        email: '',
        role: 'SALES_PARTNER',
        promoCode: null,
        commissionType: 'percentage',
        commissionValue: 10,
        totalActiveCommissionINR: 0,
        activeReferredCount: 0,
        freeTrialCount: 0,
        totalReferredCount: 0,
        referrals: [],
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPartner();
    const guideKey = 'partner_welcome_guide_seen';
    if (!localStorage.getItem(guideKey)) {
      setShowGuide(true);
    }
  }, []);

  const promoCode = partnerData?.promoCode ?? null;
  const referrals = partnerData?.referrals || [];
  const activeEarnings = partnerData?.monthlyEarnings ?? referrals.filter((r: any) => r.isCommissionActive).reduce((sum: number, r: any) => sum + (r.monthlyCommissionEarned || 0), 0);
  const activeCount = partnerData?.activeReferredCount || referrals.filter((r: any) => r.isCommissionActive).length;
  const freeTrialCount = partnerData?.freeTrialCount || referrals.filter((r: any) => r.isTrial).length;
  const totalReferred = partnerData?.totalReferredCount || referrals.length;

  const handleOnboardTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName || !adminEmail || !adminName) return;
    setSubmitting(true);
    setFormError(null);
    setFormSuccess(null);

    try {
      const res = await api.post('/superadmin/partner/tenants', {
        name: companyName,
        adminName,
        adminEmail,
        adminPhone: adminPhone || '9876543210',
        planCode,
        locationAccessMode: locationMode,
        locationLimit: locationMode === 'single' ? 1 : locationLimit,
        referralPromoCode: promoCode,
      });

      const tempPass = res.data?.tempPassword || 'Auto-generated';
      setFormSuccess(`Tenant '${companyName}' onboarded successfully with promo code '${promoCode}'! Admin temp password: ${tempPass}`);
      setCompanyName('');
      setAdminName('');
      setAdminEmail('');
      setAdminPhone('');
      fetchPartner();
    } catch (err: any) {
      setFormError(err?.response?.data?.message || err?.message || 'Failed to onboard tenant admin.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateLocationAccess = async (tenantId: string, mode: 'single' | 'multi') => {
    try {
      await api.patch(`/superadmin/tenants/${tenantId}/location-access`, {
        locationAccessMode: mode,
        locationLimit: mode === 'single' ? 1 : 5,
      });
      alert(`Location access mode updated to '${mode.toUpperCase()}' for tenant.`);
      fetchPartner();
    } catch (err: any) {
      alert(err?.response?.data?.message || 'Failed to update location access');
    }
  };

  const handleDeleteTenant = async (tenantId: string, companyName: string) => {
    if (!window.confirm(`Are you sure you want to purge tenant '${companyName}'? This will delete all tenant data.`)) return;
    try {
      await api.delete(`/superadmin/tenants/${tenantId}`);
      alert(`Tenant account '${companyName}' purged successfully.`);
      fetchPartner();
    } catch (err: any) {
      alert(err?.response?.data?.message || 'Failed to purge tenant account.');
    }
  };

  return (
    <div className="p-6 bg-slate-50 min-h-screen space-y-6">
      {/* Header & Onboard Button */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <span>🤝</span> Sales Partner & Tenant Onboarding Portal
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Welcome back, <strong className="text-slate-700">{partnerData?.name || 'Partner'}</strong>. Onboard tenant admins, grant Single/Multi-Location access, and track paid subscription revenue share.
          </p>
        </div>
        <div className="flex items-center gap-2.5 self-start md:self-center">
          <button
            onClick={() => setShowGuide(true)}
            className="px-3.5 py-2.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-lg font-bold text-xs shadow-xs transition-all flex items-center gap-1.5"
          >
            <span>💡</span> Partner Guide
          </button>
          <button
            onClick={() => { setShowModal(true); setFormError(null); setFormSuccess(null); }}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-bold text-sm shadow transition-all flex items-center gap-2"
          >
            <span>➕</span> Onboard New Tenant Admin
          </button>
        </div>
      </div>

      {/* Promo Code Banner & KPI Cards */}
      <div className="bg-gradient-to-r from-blue-50/80 via-white to-indigo-50/50 border border-blue-200 rounded-xl p-5 text-ink flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-xs">
        <div>
          <div className="text-xs uppercase tracking-wider text-blue-800 font-bold">Your Auto-Applied Partner Referral Promo Code</div>
          <div className="text-2xl font-extrabold font-mono text-emerald-700 mt-0.5">{promoCode ?? '…'}</div>
          <div className="text-xs text-slate-600 mt-1">
            All tenants registered directly or using code <strong className="text-ink">{promoCode}</strong> automatically bind to your partner account.
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="px-4 py-2 bg-white rounded-lg border border-blue-200 text-center shadow-xs">
            <div className="text-[11px] text-slate-500 font-semibold">Revenue Share Rate</div>
            <div className="text-lg font-bold text-emerald-700">
              {partnerData?.commissionType === 'flat' ? `₹${partnerData?.commissionValue || 0} Flat` : `${partnerData?.commissionValue || 0}% Monthly`}
            </div>
          </div>
          <button
            onClick={() => { navigator.clipboard.writeText(`https://vedasynk.com/register?promoCode=${promoCode}`); alert(`Referral link copied to clipboard: https://vedasynk.com/register?promoCode=${promoCode}`); }}
            className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg transition-all shadow-xs"
          >
            Copy Referral URL 📋
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Active Monthly Commission</div>
          <div className="text-2xl font-bold text-emerald-600 mt-1">₹{activeEarnings.toLocaleString('en-IN')}/mo</div>
          <div className="text-xs text-slate-400 mt-1">Earned on Paid Subscriptions</div>
        </div>
        <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Active Paid Subscribers</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{activeCount}</div>
          <div className="text-xs text-emerald-600 font-medium mt-1">Recurring share active</div>
        </div>
        <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Free Trial Registered Admins</div>
          <div className="text-2xl font-bold text-amber-600 mt-1">{freeTrialCount}</div>
          <div className="text-xs text-slate-400 mt-1">₹0 Commission (Trial Mode)</div>
        </div>
        <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Total Referred Onboarded</div>
          <div className="text-2xl font-bold text-blue-600 mt-1">{totalReferred}</div>
          <div className="text-xs text-slate-400 mt-1">Registered Tenant Accounts</div>
        </div>
      </div>

      {/* Tenant Roster & Management Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 font-semibold text-slate-900 text-sm flex justify-between items-center">
          <span>Referred Tenant Admins & Subscription Revenue Share</span>
          <span className="text-xs text-slate-500">Auto-bound with Promo Code <strong className="font-mono text-blue-600">{promoCode}</strong></span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="p-3.5">Referred Tenant</th>
                <th className="p-3.5">Admin Email</th>
                <th className="p-3.5">Access Mode</th>
                <th className="p-3.5">Subscription Status</th>
                <th className="p-3.5">Monthly Plan</th>
                <th className="p-3.5">Your Commission</th>
                <th className="p-3.5 text-right">Tenant Management</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-400">Loading referred tenant roster...</td></tr>
              ) : referrals.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-400">No referred tenant admins yet. Click 'Onboard New Tenant Admin' above to register your first client.</td></tr>
              ) : (
                referrals.map((ref: any, idx: number) => {
                  const isPaid = ref.isCommissionActive || ref.subscriptionStatus === 'active';
                  const isTrial = ref.isTrial || ref.subscriptionStatus?.includes('trial');
                  return (
                    <tr key={idx} className="hover:bg-slate-50 transition-colors">
                      <td className="p-3.5 font-semibold text-slate-900">
                        {ref.tenantName}
                        <div className="text-[11px] text-slate-400 font-mono">{ref.companyId || 'COMP-10X'}</div>
                      </td>
                      <td className="p-3.5 text-slate-600 text-xs font-mono">{ref.adminEmail}</td>
                      <td className="p-3.5">
                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded uppercase ${ref.locationAccessMode === 'multi' ? 'bg-purple-100 text-purple-800 border border-purple-200' : 'bg-slate-100 text-slate-700 border border-slate-200'}`}>
                          {ref.locationAccessMode || 'single'} ({ref.locationLimit || 1} Loc)
                        </span>
                      </td>
                      <td className="p-3.5">
                        <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full capitalize ${isPaid ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' : isTrial ? 'bg-amber-100 text-amber-800 border border-amber-200' : 'bg-rose-100 text-rose-800 border border-rose-200'}`}>
                          {ref.subscriptionStatus?.replace('_', ' ') || 'Trial'}
                        </span>
                      </td>
                      <td className="p-3.5 font-medium text-slate-900">₹{ref.monthlyPlanPrice?.toLocaleString('en-IN')}/mo</td>
                      <td className={`p-3.5 font-bold ${isPaid ? 'text-emerald-700' : 'text-slate-400'}`}>
                        ₹{ref.monthlyCommissionEarned?.toLocaleString('en-IN') || 0}
                        <div className="text-[10px] font-normal text-slate-500">{ref.statusNote}</div>
                      </td>
                      <td className="p-3.5 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          onClick={() => handleUpdateLocationAccess(ref.tenantId || ref.companyId, ref.locationAccessMode === 'multi' ? 'single' : 'multi')}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded border border-slate-200 transition-all"
                        >
                          Toggle {ref.locationAccessMode === 'multi' ? 'Single' : 'Multi'} 🏢
                        </button>
                        <button
                          onClick={() => handleDeleteTenant(ref.tenantId || ref.companyId, ref.tenantName)}
                          className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded border border-rose-200 transition-all"
                        >
                          Purge 🗑️
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Onboard New Tenant Admin Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 max-w-lg w-full p-6 space-y-4">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Onboard Registered Tenant Admin</h2>
                <p className="text-xs text-slate-500">Auto-attaching Sales Partner Promo Code: <strong className="font-mono text-blue-600">{promoCode}</strong></p>
              </div>
              <button onClick={() => setShowModal(false)} className="text-slate-400 hover:text-slate-600 text-xl font-bold">×</button>
            </div>

            {formSuccess ? (
              <div className="p-5 bg-emerald-50 border border-emerald-200 rounded-xl space-y-3 text-center">
                <div className="text-3xl">🎉</div>
                <h3 className="text-sm font-bold text-emerald-900">Tenant Registered Successfully!</h3>
                <p className="text-xs text-emerald-800 leading-relaxed">{formSuccess}</p>
                <button
                  onClick={() => setShowModal(false)}
                  className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg transition-all"
                >
                  Close & View in Roster ✓
                </button>
              </div>
            ) : (
              <form onSubmit={handleOnboardTenant} className="space-y-4">
                {formError && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 font-medium">
                    ⚠️ {formError}
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Company / Rental Brand Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Royal Star Car Rentals"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Contact Name</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Rajesh Kumar"
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Email Address</label>
                    <input
                      type="email"
                      required
                      placeholder="admin@royalstar.com"
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Phone Number</label>
                    <input
                      type="text"
                      placeholder="+91 98765 43210"
                      value={adminPhone}
                      onChange={(e) => setAdminPhone(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Location Access Tier</label>
                    <select
                      value={locationMode}
                      onChange={(e) => setLocationMode(e.target.value as 'single' | 'multi')}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    >
                      <option value="single">Single Location Hub (1 Location)</option>
                      <option value="multi">Multi-Location Network (5+ Locations)</option>
                    </select>
                  </div>
                </div>
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-xs text-blue-900 flex justify-between items-center">
                  <span>Auto Partner Referral Promo Code:</span>
                  <span className="font-mono font-bold text-blue-700 bg-white px-2 py-0.5 rounded border border-blue-300">{promoCode}</span>
                </div>
                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowModal(false)}
                    className="px-4 py-2 text-slate-600 hover:bg-slate-100 text-sm rounded-lg font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm rounded-lg font-medium shadow-sm disabled:opacity-50"
                  >
                    {submitting ? 'Registering Tenant...' : 'Onboard Tenant Admin ✓'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* 5-Slide Sales Partner Welcome Guide */}
      <RoleWelcomeGuideModal
        isOpen={showGuide}
        onClose={() => {
          setShowGuide(false);
          localStorage.setItem('partner_welcome_guide_seen', 'true');
        }}
        roleOverride="SALES_PARTNER"
      />
    </div>
  );
};
