import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { readPersistedSession } from '@/app/store';

interface SaaSPlan {
  _id: string;
  name: string;
  code: string;
  description?: string;
  priceMonthlyINR: number;
  priceYearlyINR: number;
  locationAccessMode: 'single' | 'multi';
  maxLocations: number;
  maxVehicles?: number;
  maxDrivers?: number;
  maxStaff?: number;
  maxBookingsPerMonth?: number;
  maxCustomers?: number;
  maxLeads?: number;
  storageMb?: number;
  apiCallsPerMonth?: number;
  features: string[];
  active: boolean;
}

interface SaaSPromo {
  _id: string;
  code: string;
  discountType: 'percentage' | 'flat';
  discountValue: number;
  validUntil?: string;
  maxUses: number;
  usedCount: number;
  active: boolean;
  description?: string;
}

interface TenantCustomDiscount {
  _id: string;
  adminEmail: string;
  companyId?: string;
  discountPercentage?: number;
  customPriceMonthly?: number;
  reason?: string;
  active: boolean;
  createdBy?: string;
  createdAt: string;
}

interface PlatformSettings {
  defaultTrialBookingLimit: number;
  defaultTrialVehicleLimit: number;
  defaultTrialDriverLimit: number;
  defaultTrialBranchLimit: number;
  defaultTrialStaffLimit: number;
  defaultTrialCustomerLimit: number;
  defaultTrialLeadLimit: number;
  defaultTrialMonthlyRevenueCapINR: number;
  expiryWarningDays: number;
  freezeGraceDays: number;
  autoLockoutSuspensionDays: number;
  enableDailyExpiryAlertCron: boolean;
  allowDataExportInFreezeMode: boolean;
  allowPromotionsInTrial: boolean;
  allowWhatsAppDispatchGlobally: boolean;
  allowCustomDiscountsInTrial: boolean;
  allowCustomerPortalInTrial: boolean;
  allowOnlinePaymentGatewayInTrial: boolean;
}

export const SuperadminPlansPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'plans' | 'promos' | 'discounts' | 'matrix' | 'governance'>('plans');

  // Data lists
  const [plans, setPlans] = useState<SaaSPlan[]>([]);
  const [promos, setPromos] = useState<SaaSPromo[]>([]);
  const [discounts, setDiscounts] = useState<TenantCustomDiscount[]>([]);
  const [featureMatrix, setFeatureMatrix] = useState<any[]>([]);
  const [subscriptionMatrix, setSubscriptionMatrix] = useState<any>(null);
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings>({
    defaultTrialBookingLimit: 10,
    defaultTrialVehicleLimit: 3,
    defaultTrialDriverLimit: 2,
    defaultTrialBranchLimit: 1,
    defaultTrialStaffLimit: 2,
    defaultTrialCustomerLimit: 25,
    defaultTrialLeadLimit: 30,
    defaultTrialMonthlyRevenueCapINR: 50000,
    expiryWarningDays: 7,
    freezeGraceDays: 3,
    autoLockoutSuspensionDays: 14,
    enableDailyExpiryAlertCron: true,
    allowDataExportInFreezeMode: true,
    allowPromotionsInTrial: false,
    allowWhatsAppDispatchGlobally: false,
    allowCustomDiscountsInTrial: true,
    allowCustomerPortalInTrial: true,
    allowOnlinePaymentGatewayInTrial: false,
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSuccess, setSettingsSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Modal States
  const [showPlanModal, setShowPlanModal] = useState<SaaSPlan | boolean>(false);
  const [showPromoModal, setShowPromoModal] = useState(false);
  const [showDiscountModal, setShowDiscountModal] = useState(false);

  // Plan Form State
  const [planName, setPlanName] = useState('');
  const [planCode, setPlanCode] = useState('');
  const [planDesc, setPlanDesc] = useState('');
  const [priceMonthly, setPriceMonthly] = useState<number>(2999);
  const [priceYearly, setPriceYearly] = useState<number>(29990);
  const [mode, setMode] = useState<'single' | 'multi'>('single');
  const [maxLocs, setMaxLocs] = useState<number>(1);
  const [maxVehicles, setMaxVehicles] = useState<number>(0);
  const [maxDrivers, setMaxDrivers] = useState<number>(0);
  const [maxStaff, setMaxStaff] = useState<number>(0);
  const [maxBookings, setMaxBookings] = useState<number>(0);
  const [maxCustomers, setMaxCustomers] = useState<number>(0);
  const [maxLeads, setMaxLeads] = useState<number>(0);
  const [storageMb, setStorageMb] = useState<number>(0);
  const [apiCalls, setApiCalls] = useState<number>(0);
  const [featureInput, setFeatureInput] = useState('');

  // Promo Form State
  const [promoCode, setPromoCode] = useState('');
  const [discountType, setDiscountType] = useState<'percentage' | 'flat'>('percentage');
  const [discountValue, setDiscountValue] = useState<number>(10);
  const [validUntil, setValidUntil] = useState('');
  const [maxUses, setMaxUses] = useState<number>(100);

  // Discount Form State
  const [targetEmail, setTargetEmail] = useState('');
  const [customDiscountPct, setCustomDiscountPct] = useState<number>(20);
  const [customMonthlyPrice, setCustomMonthlyPrice] = useState<number>(1999);
  const [discountReason, setDiscountReason] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchData = async () => {
    setLoading(true);
    try {
      const session = readPersistedSession();
      const [plansData, promosData, discountsData, matrixData, settingsData, fullMatrix] = await Promise.all([
        api<SaaSPlan[]>('/superadmin/saas-plans', { token: session?.accessToken }),
        api<SaaSPromo[]>('/superadmin/promotions', { token: session?.accessToken }),
        api<TenantCustomDiscount[]>('/superadmin/custom-discounts', { token: session?.accessToken }),
        api<any[]>('/superadmin/feature-matrix', { token: session?.accessToken }),
        api<PlatformSettings>('/superadmin/platform-settings', { token: session?.accessToken }).catch(() => null),
        api<any>('/superadmin/subscription-matrix', { token: session?.accessToken }).catch(() => null),
      ]);
      setPlans(plansData);
      setPromos(promosData);
      setDiscounts(discountsData);
      setFeatureMatrix(matrixData);
      setSubscriptionMatrix(fullMatrix);
      if (settingsData) {
        setPlatformSettings(settingsData);
      }
    } catch (err) {
      console.error('Failed to load SaaS billing data', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleSavePlatformSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsSuccess(null);
    try {
      const session = readPersistedSession();
      const updated = await api<PlatformSettings>('/superadmin/platform-settings', {
        method: 'PUT',
        token: session?.accessToken,
        body: platformSettings,
      });
      setPlatformSettings(updated);
      setSettingsSuccess('✓ Free trial & expiration governance rules updated successfully!');
      setTimeout(() => setSettingsSuccess(null), 4000);
    } catch (err: any) {
      alert(err?.message || 'Failed to update platform settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const session = readPersistedSession();
      const featuresArray = featureInput.split('\n').map((f) => f.trim()).filter(Boolean);

      if (typeof showPlanModal === 'object' && showPlanModal !== null) {
        await api(`/superadmin/saas-plans/${showPlanModal._id}`, {
          method: 'PATCH',
          token: session?.accessToken,
          body: {
            name: planName,
            description: planDesc,
            priceMonthlyINR: Number(priceMonthly),
            priceYearlyINR: Number(priceYearly),
            locationAccessMode: mode,
            maxLocations: mode === 'single' ? 1 : Number(maxLocs),
            maxVehicles: Number(maxVehicles),
            maxDrivers: Number(maxDrivers),
            maxStaff: Number(maxStaff),
            maxBookingsPerMonth: Number(maxBookings),
            maxCustomers: Number(maxCustomers),
            maxLeads: Number(maxLeads),
            storageMb: Number(storageMb),
            apiCallsPerMonth: Number(apiCalls),
            features: featuresArray,
          },
        });
      } else {
        await api('/superadmin/saas-plans', {
          method: 'POST',
          token: session?.accessToken,
          body: {
            name: planName,
            code: planCode.toLowerCase(),
            description: planDesc,
            priceMonthlyINR: Number(priceMonthly),
            priceYearlyINR: Number(priceYearly),
            locationAccessMode: mode,
            maxLocations: mode === 'single' ? 1 : Number(maxLocs),
            maxVehicles: Number(maxVehicles),
            maxDrivers: Number(maxDrivers),
            maxStaff: Number(maxStaff),
            maxBookingsPerMonth: Number(maxBookings),
            maxCustomers: Number(maxCustomers),
            maxLeads: Number(maxLeads),
            storageMb: Number(storageMb),
            apiCallsPerMonth: Number(apiCalls),
            features: featuresArray,
          },
        });
      }

      setShowPlanModal(false);
      fetchData();
    } catch (err: any) {
      setError(err?.message || 'Failed to save SaaS plan');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSavePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const session = readPersistedSession();
      await api('/superadmin/promotions', {
        method: 'POST',
        token: session?.accessToken,
        body: {
          code: promoCode,
          discountType,
          discountValue: Number(discountValue),
          validUntil: validUntil ? new Date(validUntil).toISOString() : undefined,
          maxUses: Number(maxUses),
        },
      });
      setShowPromoModal(false);
      fetchData();
    } catch (err: any) {
      setError(err?.message || 'Failed to create promo code');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveCustomDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const session = readPersistedSession();
      await api('/superadmin/custom-discounts', {
        method: 'POST',
        token: session?.accessToken,
        body: {
          adminEmail: targetEmail,
          discountPercentage: Number(customDiscountPct),
          customPriceMonthly: Number(customMonthlyPrice),
          reason: discountReason,
        },
      });
      setShowDiscountModal(false);
      fetchData();
    } catch (err: any) {
      setError(err?.message || 'Failed to create targeted custom discount');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTogglePlanActive = async (plan: SaaSPlan) => {
    try {
      const session = readPersistedSession();
      await api(`/superadmin/saas-plans/${plan._id}`, {
        method: 'PATCH',
        token: session?.accessToken,
        body: { active: !plan.active },
      });
      fetchData();
    } catch (err: any) {
      alert(err?.message || 'Failed to update plan status');
    }
  };

  const handleTogglePromoActive = async (promo: SaaSPromo) => {
    try {
      const session = readPersistedSession();
      await api(`/superadmin/promotions/${promo._id}`, {
        method: 'PATCH',
        token: session?.accessToken,
        body: { active: !promo.active },
      });
      fetchData();
    } catch (err: any) {
      alert(err?.message || 'Failed to update promo status');
    }
  };

  const applyRecommendedMatrix = async () => {
    if (!window.confirm('Apply the recommended limits and feature matrix to the standard plan codes? This will overwrite their current limits/features.')) return;
    try {
      const session = readPersistedSession();
      const res = await api<any>('/superadmin/subscription-matrix/apply-recommended', {
        method: 'POST',
        token: session?.accessToken,
        body: {},
      });
      alert(res?.message || 'Recommended matrix applied.');
      await fetchData();
    } catch (err: any) {
      alert(err?.message || 'Failed to apply recommended matrix');
    }
  };

  const handleToggleMatrixFeature = async (planCode: string, featureKey: string) => {
    try {
      const updated = featureMatrix.map((item) => {
        if (item.code === planCode) {
          return {
            ...item,
            features: {
              ...item.features,
              [featureKey]: !item.features[featureKey],
            },
          };
        }
        return item;
      });
      setFeatureMatrix(updated);

      const session = readPersistedSession();
      const target = updated.find((x) => x.code === planCode);
      await api('/superadmin/feature-matrix', {
        method: 'PATCH',
        token: session?.accessToken,
        body: { planCode, features: target?.features },
      });
    } catch (err: any) {
      alert(err?.message || 'Failed to update feature flag');
    }
  };

  const openEditPlan = (plan: SaaSPlan) => {
    setShowPlanModal(plan);
    setPlanName(plan.name);
    setPlanCode(plan.code);
    setPlanDesc(plan.description || '');
    setPriceMonthly(plan.priceMonthlyINR);
    setPriceYearly(plan.priceYearlyINR);
    setMode(plan.locationAccessMode);
    setMaxLocs(plan.maxLocations);
    setMaxVehicles(plan.maxVehicles || 0);
    setMaxDrivers(plan.maxDrivers || 0);
    setMaxStaff(plan.maxStaff || 0);
    setMaxBookings(plan.maxBookingsPerMonth || 0);
    setMaxCustomers(plan.maxCustomers || 0);
    setMaxLeads(plan.maxLeads || 0);
    setStorageMb(plan.storageMb || 0);
    setApiCalls(plan.apiCallsPerMonth || 0);
    setFeatureInput((plan.features || []).join('\n'));
    setError(null);
  };

  const openNewPlan = () => {
    setShowPlanModal(true);
    setPlanName('');
    setPlanCode('');
    setPlanDesc('');
    setPriceMonthly(2999);
    setPriceYearly(29990);
    setMode('single');
    setMaxLocs(1);
    setMaxVehicles(0);
    setMaxDrivers(0);
    setMaxStaff(0);
    setMaxBookings(0);
    setMaxCustomers(0);
    setMaxLeads(0);
    setStorageMb(0);
    setApiCalls(0);
    setFeatureInput('Single Location (1 Branch)\nUnlimited Vehicles\nCRM & Bookings');
    setError(null);
  };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto bg-slate-50 min-h-screen text-slate-900">
      {/* Header */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">SaaS Subscription Plans & Feature Flags</h1>
          <p className="text-xs text-slate-500 mt-1">
            Create & edit SaaS pricing plans, promo codes, custom discounts, and toggle modular feature gating per tier.
          </p>
        </div>

        {/* Tab Buttons */}
        <div className="flex items-center space-x-2 bg-white border border-slate-200 p-1.5 rounded-xl shadow-sm">
          <button
            onClick={() => setActiveTab('plans')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
              activeTab === 'plans' ? 'bg-indigo-600 text-white shadow' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            SaaS Plans ({plans.length})
          </button>
          <button
            onClick={() => setActiveTab('promos')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
              activeTab === 'promos' ? 'bg-indigo-600 text-white shadow' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Promo Codes ({promos.length})
          </button>
          <button
            onClick={() => setActiveTab('discounts')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
              activeTab === 'discounts' ? 'bg-indigo-600 text-white shadow' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Targeted Discounts ({discounts.length})
          </button>
          <button
            onClick={() => setActiveTab('matrix')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
              activeTab === 'matrix' ? 'bg-indigo-600 text-white shadow' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            🚩 Feature Matrix
          </button>
          <button
            onClick={() => setActiveTab('governance')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
              activeTab === 'governance' ? 'bg-indigo-600 text-white shadow' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            ⚙️ Free Trial & Expiry Governance
          </button>
        </div>
      </div>

      {loading ? (
        <div className="text-center py-12 text-xs text-slate-500">Loading SaaS pricing data...</div>
      ) : (
        <>
          {/* TAB 1: SaaS Plans */}
          {activeTab === 'plans' && (
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Platform SaaS Pricing Plans</h2>
                <button
                  onClick={openNewPlan}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition shadow"
                >
                  + Create Custom SaaS Plan
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {plans.map((p) => (
                  <div
                    key={p._id}
                    className={`bg-white border rounded-2xl p-6 shadow-sm flex flex-col justify-between space-y-4 relative ${
                      p.active ? 'border-slate-200' : 'border-rose-200 opacity-60'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] uppercase font-mono font-bold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-full border border-indigo-200">
                          {p.code}
                        </span>
                        <button
                          onClick={() => handleTogglePlanActive(p)}
                          className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                            p.active ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}
                        >
                          {p.active ? 'Active' : 'Disabled'}
                        </button>
                      </div>

                      <h3 className="text-lg font-bold text-slate-900 mt-3">{p.name}</h3>
                      <p className="text-xs text-slate-500 mt-1">{p.description || 'No description provided'}</p>

                      <div className="mt-4 pt-4 border-t border-slate-100">
                        <div className="text-2xl font-extrabold text-slate-900">
                          ₹{p.priceMonthlyINR.toLocaleString()}{' '}
                          <span className="text-xs text-slate-500 font-normal">/ month</span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          ₹{p.priceYearlyINR.toLocaleString()} / year (save ~17%)
                        </div>
                      </div>

                      <div className="mt-4 space-y-2">
                        <div className="text-xs font-semibold text-amber-800 bg-amber-50 p-2 rounded-lg border border-amber-200">
                          📍 Access: {p.locationAccessMode === 'single' ? 'Single Location (1 Branch)' : `Multi-Location (${p.maxLocations >= 999 ? 'Unlimited' : p.maxLocations} max)`}
                        </div>
                        <div className="text-xs font-semibold text-emerald-800 bg-emerald-50 p-2 rounded-lg border border-emerald-200">
                          🚗 Vehicles: {p.maxVehicles === 0 ? 'Unlimited' : Number(p.maxVehicles || 0).toLocaleString()}
                        </div>
                        <div className="text-xs font-semibold text-sky-800 bg-sky-50 p-2 rounded-lg border border-sky-200">
                          👥 Drivers: {p.maxDrivers === 0 ? 'Unlimited' : Number(p.maxDrivers || 0).toLocaleString()} · Staff: {p.maxStaff === 0 ? 'Unlimited' : Number(p.maxStaff || 0).toLocaleString()}
                        </div>
                      </div>

                      {p.features && p.features.length > 0 && (
                        <div className="mt-4 space-y-1">
                          <div className="text-[10px] font-bold text-slate-400 uppercase">Included Features:</div>
                          {p.features.map((f, i) => (
                            <div key={i} className="text-xs text-slate-700 flex items-center gap-1.5">
                              <span className="text-emerald-600 font-bold">✓</span> {f}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      onClick={() => openEditPlan(p)}
                      className="w-full bg-slate-100 hover:bg-slate-200 text-slate-800 py-2 rounded-xl text-xs font-bold border border-slate-200 transition"
                    >
                      Edit Plan Settings
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 2: Promotional Coupon Codes */}
          {activeTab === 'promos' && (
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Promotional Coupon Codes</h2>
                <button
                  onClick={() => {
                    setPromoCode('');
                    setDiscountType('percentage');
                    setDiscountValue(15);
                    setValidUntil('');
                    setMaxUses(100);
                    setError(null);
                    setShowPromoModal(true);
                  }}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition shadow"
                >
                  + Create Promo Code
                </button>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                <table className="w-full text-left text-xs text-slate-800">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-600 border-b border-slate-200 font-bold">
                    <tr>
                      <th className="px-6 py-4">Promo Code</th>
                      <th className="px-6 py-4">Discount Value</th>
                      <th className="px-6 py-4">Usage Stats</th>
                      <th className="px-6 py-4">Validity</th>
                      <th className="px-6 py-4">Status</th>
                      <th className="px-6 py-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium">
                    {promos.map((pr) => (
                      <tr key={pr._id} className="hover:bg-slate-50/80 transition">
                        <td className="px-6 py-4 font-mono font-bold text-indigo-700 text-sm">{pr.code}</td>
                        <td className="px-6 py-4 font-bold text-slate-900">
                          {pr.discountType === 'percentage' ? `${pr.discountValue}% OFF` : `₹${pr.discountValue} FLAT OFF`}
                        </td>
                        <td className="px-6 py-4 text-xs text-slate-600">
                          {pr.usedCount} / {pr.maxUses} used
                        </td>
                        <td className="px-6 py-4 text-xs text-slate-500">
                          {pr.validUntil ? new Date(pr.validUntil).toLocaleDateString() : 'No expiration'}
                        </td>
                        <td className="px-6 py-4">
                          <span
                            className={`px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                              pr.active ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'
                            }`}
                          >
                            {pr.active ? 'Active' : 'Disabled'}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right">
                          <button
                            onClick={() => handleTogglePromoActive(pr)}
                            className={`text-xs px-3 py-1 rounded-lg border transition ${
                              pr.active ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {pr.active ? 'Disable' : 'Enable'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: Person-Specific Targeted Custom Discounts */}
          {activeTab === 'discounts' && (
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Person-Specific Targeted Custom Discounts</h2>
                <button
                  onClick={() => {
                    setTargetEmail('');
                    setCustomDiscountPct(20);
                    setCustomMonthlyPrice(1999);
                    setDiscountReason('VIP Partner Special Rate');
                    setError(null);
                    setShowDiscountModal(true);
                  }}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition shadow"
                >
                  + Assign Custom Discount to Admin Email
                </button>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                <table className="w-full text-left text-xs text-slate-800">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-600 border-b border-slate-200 font-bold">
                    <tr>
                      <th className="px-6 py-4">Target Admin Email</th>
                      <th className="px-6 py-4">Discount Override</th>
                      <th className="px-6 py-4">Custom Monthly Rate</th>
                      <th className="px-6 py-4">Reason / Notes</th>
                      <th className="px-6 py-4">Assigned On</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium">
                    {discounts.map((d) => (
                      <tr key={d._id} className="hover:bg-slate-50/80 transition">
                        <td className="px-6 py-4 font-mono font-bold text-indigo-700">{d.adminEmail}</td>
                        <td className="px-6 py-4 font-bold text-emerald-700">{d.discountPercentage ?? 0}% OFF</td>
                        <td className="px-6 py-4 font-bold text-slate-900">₹{(d.customPriceMonthly ?? 0).toLocaleString()} / mo</td>
                        <td className="px-6 py-4 text-xs text-slate-600">{d.reason || '—'}</td>
                        <td className="px-6 py-4 text-xs text-slate-500">{new Date(d.createdAt).toLocaleDateString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: Server-backed plan + limit + feature matrix */}
          {activeTab === 'matrix' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Subscription Matrix</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    One persisted matrix for plan limits and feature gates. SuperAdmin writes; tenant portals read entitlements.
                  </p>
                </div>
                <button
                  onClick={() => void applyRecommendedMatrix()}
                  className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
                >
                  Apply recommended matrix
                </button>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl overflow-auto shadow-sm">
                <table className="min-w-[1100px] w-full text-left text-xs text-slate-800">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-600 border-b border-slate-200 font-bold">
                    <tr>
                      <th className="px-4 py-4 sticky left-0 bg-slate-50">Plan</th>
                      {(subscriptionMatrix?.limitColumns || [
                        { key: 'maxLocations', label: 'Branches' },
                        { key: 'maxVehicles', label: 'Vehicles' },
                        { key: 'maxDrivers', label: 'Drivers' },
                        { key: 'maxStaff', label: 'Staff' },
                        { key: 'maxBookingsPerMonth', label: 'Bookings/mo' },
                        { key: 'maxCustomers', label: 'Customers' },
                        { key: 'maxLeads', label: 'Leads' },
                      ]).map((col: any) => (
                        <th key={col.key} className="px-3 py-4 text-center whitespace-nowrap">{col.label}</th>
                      ))}
                      {(subscriptionMatrix?.featureColumns || []).map((col: any) => (
                        <th key={col.key} className="px-3 py-4 text-center whitespace-nowrap">{col.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium">
                    {(subscriptionMatrix?.plans || plans).map((plan: any) => {
                      const featureRow = featureMatrix.find((x) => x.code === plan.code);
                      return (
                        <tr key={plan.code} className="hover:bg-slate-50/80 transition">
                          <td className="px-4 py-4 sticky left-0 bg-white">
                            <div className="font-bold text-slate-900">{plan.name}</div>
                            <div className="text-[10px] font-mono text-indigo-700">{plan.code}</div>
                          </td>
                          {(subscriptionMatrix?.limitColumns || [
                            { key: 'maxLocations' }, { key: 'maxVehicles' }, { key: 'maxDrivers' },
                            { key: 'maxStaff' }, { key: 'maxBookingsPerMonth' }, { key: 'maxCustomers' }, { key: 'maxLeads' },
                          ]).map((col: any) => (
                            <td key={col.key} className="px-3 py-4 text-center font-mono">
                              {Number(plan[col.key] || 0) === 0 && col.unlimited ? '∞' : Number(plan[col.key] || 0).toLocaleString()}
                            </td>
                          ))}
                          {(subscriptionMatrix?.featureColumns || []).map((col: any) => {
                            const enabled = Boolean(featureRow?.features?.[col.key] ?? plan.featureMatrix?.[col.key]);
                            return (
                              <td key={col.key} className="px-3 py-4 text-center">
                                <button
                                  onClick={() => handleToggleMatrixFeature(plan.code, col.key)}
                                  className={`px-2 py-1 rounded-full text-[10px] font-extrabold border transition ${
                                    enabled
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                      : 'bg-slate-100 text-slate-400 border-slate-200'
                                  }`}
                                >
                                  {enabled ? '✓' : '—'}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 5: Free Trial & Expiry Governance */}
          {activeTab === 'governance' && (
            <div className="space-y-6">
              <div className="flex justify-between items-center">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider">
                    Free Trial Quotas & Expiration Lifecycle Governance
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Control dynamic resource restrictions for 7-day free trial accounts, notification lead times, and Freeze Mode grace periods globally.
                  </p>
                </div>
              </div>

              {settingsSuccess && (
                <div className="p-4 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-2xl text-xs font-semibold flex items-center gap-2">
                  <span>{settingsSuccess}</span>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
                <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-700">Who may manage what</h3>
                <p className="text-xs text-slate-500 mt-1">
                  Subscription governance is SuperAdmin-only. Tenant admins can buy or switch plans but cannot edit prices, limits or feature gates.
                </p>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                      <tr><th className="py-2 pr-4">Capability</th><th className="py-2 pr-4">SuperAdmin</th><th className="py-2 pr-4">Tenant Admin</th><th className="py-2">Tenant Staff</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      <tr><td className="py-2 pr-4">Create/edit plan price</td><td className="py-2 pr-4 text-emerald-700 font-bold">Yes</td><td className="py-2 pr-4">No</td><td className="py-2">No</td></tr>
                      <tr><td className="py-2 pr-4">Edit limits/features</td><td className="py-2 pr-4 text-emerald-700 font-bold">Yes</td><td className="py-2 pr-4">No</td><td className="py-2">No</td></tr>
                      <tr><td className="py-2 pr-4">Buy/switch plan</td><td className="py-2 pr-4">Yes</td><td className="py-2 pr-4 text-emerald-700 font-bold">Yes</td><td className="py-2">No</td></tr>
                      <tr><td className="py-2 pr-4">View entitlement/usage</td><td className="py-2 pr-4">Yes</td><td className="py-2 pr-4">Yes</td><td className="py-2">Role-gated</td></tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <form onSubmit={handleSavePlatformSettings} className="space-y-6">
                {/* SECTION 1: RESOURCE QUOTAS */}
                <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-6">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-700 mb-1">
                      1. Free Trial Resource Quotas & Usage Caps
                    </h3>
                    <p className="text-xs text-slate-500">
                      Limits applied to all trial tenants across the platform unless individually overridden in Tenant Management.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                      <label className="block text-xs font-bold text-slate-900 mb-1">
                        Max Lifetime Bookings
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        required
                        value={platformSettings.defaultTrialBookingLimit}
                        onChange={(e) =>
                          setPlatformSettings({
                            ...platformSettings,
                            defaultTrialBookingLimit: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold text-slate-900 mt-1"
                      />
                      <p className="text-[11px] text-rose-600 mt-2 font-medium">
                        Strictly blocks booking #{platformSettings.defaultTrialBookingLimit + 1}+ until plan upgrade.
                      </p>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                      <label className="block text-xs font-bold text-slate-900 mb-1">
                        Max Fleet Vehicles
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        required
                        value={platformSettings.defaultTrialVehicleLimit}
                        onChange={(e) =>
                          setPlatformSettings({
                            ...platformSettings,
                            defaultTrialVehicleLimit: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold text-slate-900 mt-1"
                      />
                      <p className="text-[11px] text-slate-500 mt-2">
                        Inventory vehicle upload limit for free trial companies.
                      </p>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                      <label className="block text-xs font-bold text-slate-900 mb-1">
                        Max Chauffeur Drivers
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        required
                        value={platformSettings.defaultTrialDriverLimit}
                        onChange={(e) =>
                          setPlatformSettings({
                            ...platformSettings,
                            defaultTrialDriverLimit: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold text-slate-900 mt-1"
                      />
                      <p className="text-[11px] text-slate-500 mt-2">
                        Maximum driver accounts that can be registered.
                      </p>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                      <label className="block text-xs font-bold text-slate-900 mb-1">
                        Max Operating Branches
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        required
                        value={platformSettings.defaultTrialBranchLimit}
                        onChange={(e) =>
                          setPlatformSettings({
                            ...platformSettings,
                            defaultTrialBranchLimit: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold text-slate-900 mt-1"
                      />
                      <p className="text-[11px] text-slate-500 mt-2">
                        Location isolation limit (Default: 1 branch).
                      </p>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                      <label className="block text-xs font-bold text-slate-900 mb-1">
                        Max Staff User Logins
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        required
                        value={platformSettings.defaultTrialStaffLimit}
                        onChange={(e) =>
                          setPlatformSettings({
                            ...platformSettings,
                            defaultTrialStaffLimit: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold text-slate-900 mt-1"
                      />
                      <p className="text-[11px] text-slate-500 mt-2">
                        Allowed admin & dispatcher accounts.
                      </p>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                      <label className="block text-xs font-bold text-slate-900 mb-1">
                        Max CRM Customers
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={1000}
                        required
                        value={platformSettings.defaultTrialCustomerLimit}
                        onChange={(e) =>
                          setPlatformSettings({
                            ...platformSettings,
                            defaultTrialCustomerLimit: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold text-slate-900 mt-1"
                      />
                      <p className="text-[11px] text-slate-500 mt-2">
                        Customer CRM records limit in trial.
                      </p>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                      <label className="block text-xs font-bold text-slate-900 mb-1">
                        Max Leads Pipeline Limit
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={1000}
                        required
                        value={platformSettings.defaultTrialLeadLimit}
                        onChange={(e) =>
                          setPlatformSettings({
                            ...platformSettings,
                            defaultTrialLeadLimit: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold text-slate-900 mt-1"
                      />
                      <p className="text-[11px] text-slate-500 mt-2">
                        Total inquiries & inbound leads limit.
                      </p>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                      <label className="block text-xs font-bold text-slate-900 mb-1">
                        Trial Monthly Revenue Cap (₹)
                      </label>
                      <input
                        type="number"
                        min={1000}
                        max={1000000}
                        required
                        value={platformSettings.defaultTrialMonthlyRevenueCapINR}
                        onChange={(e) =>
                          setPlatformSettings({
                            ...platformSettings,
                            defaultTrialMonthlyRevenueCapINR: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold text-slate-900 mt-1"
                      />
                      <p className="text-[11px] text-slate-500 mt-2">
                        Billed invoicing volume cap during trial (INR).
                      </p>
                    </div>
                  </div>
                </div>

                {/* SECTION 2: SUBSCRIPTION EXPIRY & FREEZE LIFECYCLE */}
                <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-6">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-amber-700 mb-1">
                      2. Subscription Expiry, Notifications & Freeze Mode Lifecycle
                    </h3>
                    <p className="text-xs text-slate-500">
                      Configure automated reminder frequencies and post-expiry data preservation behavior.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                      <label className="block text-xs font-bold text-slate-900 mb-1">
                        Pre-Expiry Warning (Days)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        required
                        value={platformSettings.expiryWarningDays}
                        onChange={(e) =>
                          setPlatformSettings({
                            ...platformSettings,
                            expiryWarningDays: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold text-slate-900 mt-1"
                      />
                      <p className="text-[11px] text-slate-500 mt-2">
                        Banners and daily alerts trigger once every 24 hours starting {platformSettings.expiryWarningDays} days before expiration.
                      </p>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                      <label className="block text-xs font-bold text-slate-900 mb-1">
                        Freeze Mode Grace Period (Days)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        required
                        value={platformSettings.freezeGraceDays}
                        onChange={(e) =>
                          setPlatformSettings({
                            ...platformSettings,
                            freezeGraceDays: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold text-slate-900 mt-1"
                      />
                      <p className="text-[11px] text-emerald-700 mt-2 font-medium">
                        ✓ Existing data is NEVER wiped. Days 0–{platformSettings.freezeGraceDays} are read-only.
                      </p>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                      <label className="block text-xs font-bold text-slate-900 mb-1">
                        Auto-Lockout Threshold (Days)
                      </label>
                      <input
                        type="number"
                        min={3}
                        max={90}
                        required
                        value={platformSettings.autoLockoutSuspensionDays}
                        onChange={(e) =>
                          setPlatformSettings({
                            ...platformSettings,
                            autoLockoutSuspensionDays: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold text-slate-900 mt-1"
                      />
                      <p className="text-[11px] text-slate-500 mt-2">
                        Days after grace period before tenant account status changes to suspended.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          Automated Daily Expiry Email & In-App Alerts
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Dispatch recurring reminders to tenant company admins whose subscriptions expire within the warning window.
                        </p>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer ml-3">
                        <input
                          type="checkbox"
                          checked={platformSettings.enableDailyExpiryAlertCron}
                          onChange={(e) =>
                            setPlatformSettings({
                              ...platformSettings,
                              enableDailyExpiryAlertCron: e.target.checked,
                            })
                          }
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
                      </label>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          Allow Data Export in Freeze Mode
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Permit company admins to download full ZIP / CSV data backups even when account is in freeze mode.
                        </p>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer ml-3">
                        <input
                          type="checkbox"
                          checked={platformSettings.allowDataExportInFreezeMode}
                          onChange={(e) =>
                            setPlatformSettings({
                              ...platformSettings,
                              allowDataExportInFreezeMode: e.target.checked,
                            })
                          }
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
                      </label>
                    </div>
                  </div>
                </div>

                {/* SECTION 3: FEATURE GATING & INTEGRATION CONTROLS */}
                <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-6">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-700 mb-1">
                      3. Feature Gating, Integrations & Channel Access (Trial Tenants)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Enable or restrict high-cost communications and advanced modules for companies during their free trial.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          Allow Promotional Coupon Creation in Trial
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Allow trial admins to configure promotional discount vouchers and coupon campaigns.
                        </p>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer ml-3">
                        <input
                          type="checkbox"
                          checked={platformSettings.allowPromotionsInTrial}
                          onChange={(e) =>
                            setPlatformSettings({
                              ...platformSettings,
                              allowPromotionsInTrial: e.target.checked,
                            })
                          }
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
                      </label>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          Allow Automated WhatsApp Dispatch in Trial
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Enable automated WhatsApp booking confirmations and driver trip alerts via Cloud API during trial.
                        </p>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer ml-3">
                        <input
                          type="checkbox"
                          checked={platformSettings.allowWhatsAppDispatchGlobally}
                          onChange={(e) =>
                            setPlatformSettings({
                              ...platformSettings,
                              allowWhatsAppDispatchGlobally: e.target.checked,
                            })
                          }
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
                      </label>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          Allow Custom Quote Discounts in Trial
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Permit trial staff to enter manual percentage and flat discounts on customer quotes.
                        </p>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer ml-3">
                        <input
                          type="checkbox"
                          checked={platformSettings.allowCustomDiscountsInTrial}
                          onChange={(e) =>
                            setPlatformSettings({
                              ...platformSettings,
                              allowCustomDiscountsInTrial: e.target.checked,
                            })
                          }
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
                      </label>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          Allow Customer Self-Service Portal Access
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Allow end-customers to log into their customer portal to download invoices and track rides.
                        </p>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer ml-3">
                        <input
                          type="checkbox"
                          checked={platformSettings.allowCustomerPortalInTrial}
                          onChange={(e) =>
                            setPlatformSettings({
                              ...platformSettings,
                              allowCustomerPortalInTrial: e.target.checked,
                            })
                          }
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
                      </label>
                    </div>

                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between md:col-span-2">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          Allow Online Payment Gateway (Razorpay/Stripe) in Trial
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Enable live payment gateway integration for advance payments during trial. When disabled, cash / bank transfers are used.
                        </p>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer ml-3">
                        <input
                          type="checkbox"
                          checked={platformSettings.allowOnlinePaymentGatewayInTrial}
                          onChange={(e) =>
                            setPlatformSettings({
                              ...platformSettings,
                              allowOnlinePaymentGatewayInTrial: e.target.checked,
                            })
                          }
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
                      </label>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-lg shadow-indigo-200 disabled:opacity-50 transition"
                  >
                    {savingSettings ? 'Saving Governance Rules...' : '💾 Save Governance Rules'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </>
      )}

      {/* Modal: Create/Edit SaaS Plan */}
      {showPlanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4 text-slate-900 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold">
                {typeof showPlanModal === 'object' ? `Edit Plan: ${showPlanModal.name}` : 'Create Custom SaaS Plan'}
              </h2>
              <button onClick={() => setShowPlanModal(false)} className="text-slate-400 hover:text-slate-600">
                ✕
              </button>
            </div>

            {error && <div className="text-xs bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-xl">{error}</div>}

            <form onSubmit={handleSavePlan} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Plan Name</label>
                <input
                  type="text"
                  required
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  placeholder="e.g. Pro Multi-Location"
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                />
              </div>

              {typeof showPlanModal !== 'object' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Plan Code (Unique)</label>
                  <input
                    type="text"
                    required
                    value={planCode}
                    onChange={(e) => setPlanCode(e.target.value)}
                    placeholder="e.g. pro_multi"
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900 font-mono"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
                <input
                  type="text"
                  value={planDesc}
                  onChange={(e) => setPlanDesc(e.target.value)}
                  placeholder="Brief overview of features included"
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Monthly Price (INR ₹)</label>
                  <input
                    type="number"
                    required
                    min={0}
                    value={priceMonthly}
                    onChange={(e) => setPriceMonthly(Number(e.target.value))}
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Yearly Price (INR ₹)</label>
                  <input
                    type="number"
                    required
                    min={0}
                    value={priceYearly}
                    onChange={(e) => setPriceYearly(Number(e.target.value))}
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Location Access Mode</label>
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value as 'single' | 'multi')}
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                  >
                    <option value="single">Single Location (1 Branch)</option>
                    <option value="multi">Multi Location (Multiple Branches)</option>
                  </select>
                </div>
                {mode === 'multi' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Max Locations (999 for Unlimited)</label>
                    <input
                      type="number"
                      required
                      min={1}
                      value={maxLocs}
                      onChange={(e) => setMaxLocs(Number(e.target.value))}
                      className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                {[
                  ['Max Vehicles (0 = unlimited)', maxVehicles, setMaxVehicles],
                  ['Max Drivers (0 = unlimited)', maxDrivers, setMaxDrivers],
                  ['Max Staff (0 = unlimited)', maxStaff, setMaxStaff],
                  ['Bookings / Month (0 = unlimited)', maxBookings, setMaxBookings],
                  ['Max Customers (0 = unlimited)', maxCustomers, setMaxCustomers],
                  ['Max Leads (0 = unlimited)', maxLeads, setMaxLeads],
                  ['Storage MB (0 = unlimited)', storageMb, setStorageMb],
                  ['API Calls / Month (0 = unlimited)', apiCalls, setApiCalls],
                ].map(([label, value, setter]: any) => (
                  <div key={String(label)}>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">{label}</label>
                    <input
                      type="number"
                      min={0}
                      value={value}
                      onChange={(e) => setter(Number(e.target.value))}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Features (One per line)</label>
                <textarea
                  rows={4}
                  value={featureInput}
                  onChange={(e) => setFeatureInput(e.target.value)}
                  placeholder="Single Location (1 Branch)&#10;Unlimited Vehicles&#10;CRM & Bookings"
                  className="w-full bg-white border border-slate-200 rounded-xl p-3 text-xs text-slate-900"
                />
              </div>

              <div className="pt-2 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setShowPlanModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow disabled:opacity-50"
                >
                  {submitting ? 'Saving Plan...' : 'Save SaaS Plan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Create Promo Code */}
      {showPromoModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4 text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold">Create Promotional Coupon Code</h2>
              <button onClick={() => setShowPromoModal(false)} className="text-slate-400 hover:text-slate-600">
                ✕
              </button>
            </div>

            {error && <div className="text-xs bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-xl">{error}</div>}

            <form onSubmit={handleSavePromo} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Promo Code (e.g. WELCOME20)</label>
                <input
                  type="text"
                  required
                  value={promoCode}
                  onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                  placeholder="WELCOME20"
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-indigo-700 font-mono font-bold"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Discount Type</label>
                  <select
                    value={discountType}
                    onChange={(e) => setDiscountType(e.target.value as 'percentage' | 'flat')}
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                  >
                    <option value="percentage">Percentage (%)</option>
                    <option value="flat">Flat Amount (₹)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Discount Value</label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={discountValue}
                    onChange={(e) => setDiscountValue(Number(e.target.value))}
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Max Redemptions / Uses</label>
                <input
                  type="number"
                  min={1}
                  value={maxUses}
                  onChange={(e) => setMaxUses(Number(e.target.value))}
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                />
              </div>

              <div className="pt-2 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setShowPromoModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow disabled:opacity-50"
                >
                  {submitting ? 'Creating Code...' : 'Create Promo Code'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Target Custom Discount */}
      {showDiscountModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4 text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold">Assign Custom Discount to Admin</h2>
              <button onClick={() => setShowDiscountModal(false)} className="text-slate-400 hover:text-slate-600">
                ✕
              </button>
            </div>

            {error && <div className="text-xs bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-xl">{error}</div>}

            <form onSubmit={handleSaveCustomDiscount} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Target Admin Email</label>
                <input
                  type="email"
                  required
                  value={targetEmail}
                  onChange={(e) => setTargetEmail(e.target.value)}
                  placeholder="admin@company.com"
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-indigo-700 font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Discount %</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={customDiscountPct}
                    onChange={(e) => setCustomDiscountPct(Number(e.target.value))}
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Custom Monthly Price (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={customMonthlyPrice}
                    onChange={(e) => setCustomMonthlyPrice(Number(e.target.value))}
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Reason / Internal Note</label>
                <input
                  type="text"
                  value={discountReason}
                  onChange={(e) => setDiscountReason(e.target.value)}
                  placeholder="e.g. VIP Partner Rate"
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                />
              </div>

              <div className="pt-2 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setShowDiscountModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow disabled:opacity-50"
                >
                  {submitting ? 'Assigning...' : 'Assign Custom Discount'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
