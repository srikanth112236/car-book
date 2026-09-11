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

export const SuperadminPlansPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'plans' | 'promos' | 'discounts' | 'matrix'>('plans');

  // Data lists
  const [plans, setPlans] = useState<SaaSPlan[]>([]);
  const [promos, setPromos] = useState<SaaSPromo[]>([]);
  const [discounts, setDiscounts] = useState<TenantCustomDiscount[]>([]);
  const [featureMatrix, setFeatureMatrix] = useState<any[]>([]);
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
      const [plansData, promosData, discountsData, matrixData] = await Promise.all([
        api<SaaSPlan[]>('/superadmin/saas-plans', { token: session?.accessToken }),
        api<SaaSPromo[]>('/superadmin/promotions', { token: session?.accessToken }),
        api<TenantCustomDiscount[]>('/superadmin/custom-discounts', { token: session?.accessToken }),
        api<any[]>('/superadmin/feature-matrix', { token: session?.accessToken }),
      ]);
      setPlans(plansData);
      setPromos(promosData);
      setDiscounts(discountsData);
      setFeatureMatrix(matrixData);
    } catch (err) {
      console.error('Failed to load SaaS billing data', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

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
                          🚗 Vehicles: Unlimited Vehicles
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

          {/* TAB 4: Modular Feature Flag Matrix per Tier */}
          {activeTab === 'matrix' && (
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Modular Feature Flag Matrix per Tier</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Toggle feature module availability globally across plan tiers.
                  </p>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                <table className="w-full text-left text-xs text-slate-800">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-600 border-b border-slate-200 font-bold">
                    <tr>
                      <th className="px-6 py-4">Plan Tier Name</th>
                      <th className="px-6 py-4 text-center">AI Route Dispatcher</th>
                      <th className="px-6 py-4 text-center">Fastag Toll Auto-Rec</th>
                      <th className="px-6 py-4 text-center">Telematics OBD-II Live GPS</th>
                      <th className="px-6 py-4 text-center">Chauffeur Duty Console</th>
                      <th className="px-6 py-4 text-center">Self-Drive KYC OCR</th>
                      <th className="px-6 py-4 text-center">B2B GST Invoicing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium">
                    {featureMatrix.map((item) => (
                      <tr key={item.code} className="hover:bg-slate-50/80 transition">
                        <td className="px-6 py-4">
                          <div className="font-bold text-slate-900">{item.name}</div>
                          <div className="text-[10px] font-mono text-indigo-700">{item.code}</div>
                        </td>
                        {['aiDispatcher', 'fastagTolls', 'telematicsObd', 'chauffeurDuty', 'selfDriveKyc', 'b2bInvoice'].map((feat) => (
                          <td key={feat} className="px-6 py-4 text-center">
                            <button
                              onClick={() => handleToggleMatrixFeature(item.code, feat)}
                              className={`px-3 py-1 rounded-full text-[10px] font-extrabold border transition ${
                                item.features[feat]
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                  : 'bg-slate-100 text-slate-400 border-slate-200'
                              }`}
                            >
                              {item.features[feat] ? '✓ Enabled' : '✕ Gated'}
                            </button>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
