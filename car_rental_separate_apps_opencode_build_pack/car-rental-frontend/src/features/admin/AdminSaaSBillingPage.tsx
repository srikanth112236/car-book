import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { triggerRazorpayCheckout } from '@/lib/razorpay';
import {
  CreditCard,
  CheckCircle2,
  Zap,
  Building2,
  Car,
  Gift,
  Sparkles,
  ShieldCheck,
  Clock,
  Tag,
  AlertCircle,
} from 'lucide-react';
import { useAuthStore, readPersistedSession } from '@/app/store';
import { useTrialConfig } from './useTrialConfig';

export function AdminSaaSBillingPage() {
  const trialConfig = useTrialConfig();
  const { user } = useAuthStore();
  const [loading, setLoading] = useState(true);
  const [subData, setSubData] = useState<any>(null);
  const [plans, setPlans] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [entitlements, setEntitlements] = useState<any>(null);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  
  // Promo code calculation states
  const [promoCode, setPromoCode] = useState('');
  const [appliedPromo, setAppliedPromo] = useState('');
  const [calcResult, setCalcResult] = useState<any>(null);
  const [validatingPromo, setValidatingPromo] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const fetchSubscriptionData = async () => {
    try {
      setLoading(true);
      const session = readPersistedSession();
      const token = session?.accessToken;

      const [subRes, plansRes, invoicesRes, entitlementsRes] = await Promise.all([
        api<any>('/saas/my-subscription', { token }),
        api<any[]>('/saas/plans', { token }),
        api<any[]>('/saas/invoices', { token }).catch(() => []),
        api<any>('/saas/entitlements', { token }).catch(() => null),
      ]);
      setSubData(subRes);
      setPlans(plansRes);
      setInvoices(invoicesRes || []);
      setEntitlements(entitlementsRes);

      if (plansRes?.length > 0) {
        const currentId = subRes?.currentPlan?._id;
        setSelectedPlanId(currentId || plansRes[0]._id);
      }
    } catch (err: any) {
      console.error('Failed to load subscription details', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSubscriptionData();
  }, []);

  const handleValidatePromo = async (codeToUse?: string) => {
    if (!selectedPlanId) return;
    try {
      setValidatingPromo(true);
      const session = readPersistedSession();
      const code = codeToUse !== undefined ? codeToUse : promoCode;
      const res = await api<any>('/saas/validate-promo', {
        method: 'POST',
        token: session?.accessToken,
        body: {
          code: code.trim(),
          planId: selectedPlanId,
          billingCycle,
        },
      });
      setCalcResult(res);
      setAppliedPromo(res.appliedCode || '');
      if (code && res.appliedCode) {
        setStatusMsg(`Promo code '${res.appliedCode}' applied!`);
      }
    } catch (err: any) {
      setCalcResult(null);
    } finally {
      setValidatingPromo(false);
    }
  };

  useEffect(() => {
    if (selectedPlanId) {
      handleValidatePromo(appliedPromo);
    }
  }, [selectedPlanId, billingCycle]);

  // Initiate Razorpay Checkout for Plan Payment
  const handleCheckoutPlan = async () => {
    if (!selectedPlanId) return;
    try {
      setCheckoutLoading(true);
      const session = readPersistedSession();
      const token = session?.accessToken;

      const res = await api<{
        orderId: string;
        amountINR: number;
        currency: string;
        keyId: string;
      }>('/saas/create-plan-checkout', {
        method: 'POST',
        token,
        body: {
          planId: selectedPlanId,
          billingCycle,
          promoCode: appliedPromo,
        },
      });

      const { orderId, amountINR, keyId } = res;

      // Trigger Razorpay Modal
      const selectedPlanObj = plans.find((p) => p._id === selectedPlanId);
      const paymentResponse = await triggerRazorpayCheckout({
        key: keyId,
        orderId,
        amount: amountINR,
        name: `SaaS Plan: ${selectedPlanObj?.name || 'Enterprise'}`,
        description: `${billingCycle.toUpperCase()} Subscription (${selectedPlanObj?.locationAccessMode === 'single' ? 'Single Location' : 'Multi Location'})`,
        prefillEmail: user?.email,
        prefillName: user?.name,
      });

      // Verify signature & activate plan in DB
      const verifyRes = await api<{
        success: boolean;
        message: string;
        tenant: any;
      }>('/saas/verify-plan-payment', {
        method: 'POST',
        token,
        body: {
          razorpayOrderId: paymentResponse.razorpay_order_id,
          razorpayPaymentId: paymentResponse.razorpay_payment_id,
          razorpaySignature: paymentResponse.razorpay_signature,
        },
      });

      alert(verifyRes.message || '🎉 SaaS Subscription Activated Successfully!');
      await fetchSubscriptionData();
    } catch (err: any) {
      alert(err?.message || 'Plan checkout payment failed');
    } finally {
      setCheckoutLoading(false);
    }
  };

  const handleActivateTrialFee = async () => {
    try {
      setCheckoutLoading(true);
      setStatusMsg(`Initiating ₹${trialConfig.trialFeeAmountINR} Trial Activation Order...`);
      const session = readPersistedSession();
      const token = session?.accessToken;

      const orderRes = await api<{
        orderId: string;
        amountINR: number;
        currency: string;
        keyId: string;
      }>('/saas/initiate-trial-fee', {
        method: 'POST',
        token,
      });

      const paymentResponse = await triggerRazorpayCheckout({
        key: orderRes.keyId,
        orderId: orderRes.orderId,
        amount: orderRes.amountINR,
        name: `${trialConfig.trialDurationDays}-Day Free Trial Activation`,
        description: `Standard ₹${trialConfig.trialFeeAmountINR} Security Token Fee for ${trialConfig.trialDurationDays}-Day Restriction-Free Access`,
        prefillEmail: user?.email,
        prefillName: user?.name,
      });

      const verifyRes = await api<{
        success: boolean;
        message: string;
      }>('/saas/verify-trial-fee', {
        method: 'POST',
        token,
        body: {
          razorpayOrderId: paymentResponse.razorpay_order_id,
          razorpayPaymentId: paymentResponse.razorpay_payment_id,
          razorpaySignature: paymentResponse.razorpay_signature,
        },
      });

      alert(verifyRes.message || `🎉 ${trialConfig.trialDurationDays}-Day Restriction-Free Free Trial Activated!`);
      await fetchSubscriptionData();
    } catch (err: any) {
      alert(err?.message || 'Trial activation payment failed');
    } finally {
      setCheckoutLoading(false);
      setStatusMsg(null);
    }
  };

  if (loading) {
    return (
      <div className="p-8 text-center text-slate-500">
        <div className="animate-spin w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full mx-auto mb-4"></div>
        Loading SaaS Subscription Portal...
      </div>
    );
  }

  const tenant = subData?.tenant;
  const quota = subData?.quotaUsage;
  const currentPlan = subData?.currentPlan;
  const customDiscount = subData?.customDiscount;

  const isPaidActive = tenant?.status === 'active' || (tenant?.subscriptionExpiresAt && new Date(tenant.subscriptionExpiresAt) > new Date());
  const isTrialActive = !isPaidActive && tenant?.status === 'trial_active';
  const isPendingTrial = !isPaidActive && !isTrialActive && (tenant?.status === 'trial_pending_payment' || tenant?.trialFeePaid === false);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-8">
      {/* Trial fee activation hero banner */}
      {isPendingTrial && (
        <div className="bg-gradient-to-r from-amber-600 via-orange-600 to-purple-700 text-white rounded-2xl p-6 shadow-xl flex flex-col md:flex-row items-center justify-between gap-5 border border-amber-400/30 animate-fadeIn">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="bg-amber-400 text-slate-950 text-xs font-black uppercase px-2.5 py-0.5 rounded-full">
                {trialConfig.trialDurationDays}-Day Free Trial Available
              </span>
              <span className="text-xs text-amber-200 font-semibold">Security Verification Token</span>
            </div>
            <h2 className="text-xl font-extrabold text-white">Activate Your {trialConfig.trialDurationDays}-Day Restriction-Free Free Trial for ₹{trialConfig.trialFeeAmountINR}</h2>
            <p className="text-xs text-orange-100 max-w-2xl">
              Pay the standard ₹{trialConfig.trialFeeAmountINR} Razorpay security token verification fee to unlock full multi-city operations, unlimited fleet management, and CaaS chauffeur duty rosters for {trialConfig.trialDurationDays} full days.
            </p>
          </div>
          <button
            onClick={handleActivateTrialFee}
            disabled={checkoutLoading}
            className="shrink-0 bg-white text-orange-700 hover:bg-orange-50 font-black px-6 py-3.5 rounded-xl text-sm transition shadow-2xl flex items-center gap-2.5 disabled:opacity-50 hover:scale-105 active:scale-95"
          >
            <CreditCard className="w-5 h-5 text-orange-600" />
            {checkoutLoading ? 'Opening Razorpay...' : `Pay ₹${trialConfig.trialFeeAmountINR} & Activate Trial Now →`}
          </button>
        </div>
      )}

      {/* Header Title */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Zap className="w-7 h-7 text-indigo-600" />
            SaaS Plan & Billing Management
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Manage your Enterprise SaaS Subscription, location quotas, Razorpay payment billing, and exclusive discounts.
          </p>
        </div>

        {/* Status Pill */}
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold uppercase text-slate-400">Current Status:</span>
          {isPaidActive && (
            <span className="px-3 py-1 bg-emerald-100 text-emerald-800 font-bold text-xs rounded-full flex items-center gap-1.5 shadow-sm">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" /> ACTIVE SUBSCRIPTION
            </span>
          )}
          {isTrialActive && (
            <span className="px-3 py-1 bg-amber-100 text-amber-800 font-bold text-xs rounded-full flex items-center gap-1.5 shadow-sm">
              <Sparkles className="w-4 h-4 text-amber-600 animate-pulse" /> {trialConfig.trialDurationDays}-DAY FREE TRIAL ACTIVE
            </span>
          )}
          {isPendingTrial && (
            <span className="px-3 py-1 bg-red-100 text-red-800 font-bold text-xs rounded-full flex items-center gap-1.5 shadow-sm">
              <AlertCircle className="w-4 h-4 text-red-600" /> TRIAL FEE PENDING (₹{trialConfig.trialFeeAmountINR})
            </span>
          )}
        </div>
      </div>

      {/* Subscription Summary & Quota Dashboard */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Card 1: Subscription Status & Expiry */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
              <Clock className="w-4 h-4 text-indigo-600" /> Plan Expiry & Renewal
            </h3>
            <span className="text-xs text-indigo-600 font-medium">
              {currentPlan?.name || 'Default Starter'}
            </span>
          </div>

          <div className="my-4">
            <div className="text-3xl font-extrabold text-slate-900">
              {isPaidActive
                ? tenant?.subscriptionExpiresAt
                  ? `${Math.max(0, Math.ceil((new Date(tenant.subscriptionExpiresAt).getTime() - Date.now()) / (1000 * 3600 * 24)))} Days Left`
                  : 'Active'
                : isTrialActive
                ? tenant?.trialExpiresAt
                  ? `${Math.max(0, Math.ceil((new Date(tenant.trialExpiresAt).getTime() - Date.now()) / (1000 * 3600 * 24)))} Trial Days`
                  : `${trialConfig.trialDurationDays} Days Trial`
                : 'Pending Activation'}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {tenant?.subscriptionExpiresAt
                ? `Expires on: ${new Date(tenant.subscriptionExpiresAt).toLocaleDateString()}`
                : tenant?.trialExpiresAt
                ? `Trial Expires: ${new Date(tenant.trialExpiresAt).toLocaleDateString()}`
                : `Complete ₹${trialConfig.trialFeeAmountINR} token payment to start trial.`}
            </p>
          </div>

          <div className="pt-3 border-t border-slate-100 text-xs text-slate-500 flex items-center justify-between">
            <span>Admin Email:</span>
            <span className="font-semibold text-slate-800">{tenant?.adminEmail}</span>
          </div>
        </div>

        {/* Card 2: Branch / Location Quota */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-emerald-600" /> Location Access Quota
            </h3>
            <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
              {tenant?.locationAccessMode === 'single' ? 'Single Location' : 'Multi-Location'}
            </span>
          </div>

          <div className="my-4 space-y-2">
            <div className="flex justify-between items-baseline">
              <span className="text-2xl font-bold text-slate-900">
                {quota?.branchesUsed || 0} / {quota?.branchLimit === 999999 ? 'Unlimited' : quota?.branchLimit}
              </span>
              <span className="text-xs text-slate-500 font-medium">Branches Active</span>
            </div>

            {/* Progress Bar */}
            <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
              <div
                className="bg-emerald-500 h-full rounded-full transition-all duration-300"
                style={{
                  width: `${
                    quota?.branchLimit === 999999
                      ? 100
                      : Math.min(100, ((quota?.branchesUsed || 0) / (quota?.branchLimit || 1)) * 100)
                  }%`,
                }}
              ></div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 text-xs text-slate-500">
            {tenant?.locationAccessMode === 'single'
              ? 'Upgrade to Pro or Enterprise plan to unlock Multi-Branch support.'
              : `Multi-Location quota allows up to ${quota?.branchLimit} distinct city branches.`}
          </div>
        </div>

        {/* Card 3: Vehicle Quota (UNLIMITED) */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
              <Car className="w-4 h-4 text-blue-600" /> Vehicle Fleet Capacity
            </h3>
            <span className="text-xs font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" /> UNLIMITED
            </span>
          </div>

          <div className="my-4">
            <div className="text-3xl font-extrabold text-slate-900">
              {quota?.vehiclesUsed || 0} <span className="text-sm font-normal text-slate-500">vehicles</span>
            </div>
            <p className="text-xs text-blue-600 font-medium mt-1">
              ⚡ Zero vehicle restrictions applied across all SaaS tiers!
            </p>
          </div>

          <div className="pt-3 border-t border-slate-100 text-xs text-slate-500 flex items-center justify-between">
            <span>Quota Cap:</span>
            <span className="font-semibold text-emerald-600">Unlimited Vehicles Allowed</span>
          </div>
        </div>
      </div>

      {/* Targeted Custom Discount Alert (if SuperAdmin set one) */}
      {customDiscount && (
        <div className="bg-gradient-to-r from-purple-600 to-indigo-600 text-white rounded-xl p-4 shadow-md flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-white/20 rounded-lg shrink-0">
              <Gift className="w-6 h-6 text-amber-300 animate-bounce" />
            </div>
            <div>
              <h4 className="font-bold text-sm">
                🎉 Exclusive Targeted Partner Discount Active!
              </h4>
              <p className="text-xs text-purple-100 mt-0.5">
                SuperAdmin has granted your account ({customDiscount.adminEmail}) a targeted discount of{' '}
                <span className="font-bold text-amber-200">
                  {customDiscount.discountPercentage ? `${customDiscount.discountPercentage}% OFF` : `₹${customDiscount.customPriceMonthly}/mo`}
                </span>
                . Discount will be automatically calculated at checkout!
              </p>
            </div>
          </div>
        </div>
      )}

      {/* SaaS Plans Selection Section */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Choose Your SaaS Subscription Plan</h2>
            <p className="text-xs text-slate-500">Select single-location or multi-location plans. All plans include unlimited vehicle capacity.</p>
          </div>

          {/* Billing Cycle Switcher */}
          <div className="flex items-center bg-slate-100 p-1 rounded-xl shrink-0">
            <button
              onClick={() => setBillingCycle('monthly')}
              className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition ${
                billingCycle === 'monthly' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Monthly Billing
            </button>
            <button
              onClick={() => setBillingCycle('yearly')}
              className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition flex items-center gap-1.5 ${
                billingCycle === 'yearly' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>Annual Billing</span>
              <span className="bg-amber-400 text-slate-900 text-[10px] font-extrabold px-1.5 py-0.5 rounded">SAVE 20%</span>
            </button>
          </div>
        </div>

        {/* Plans Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {plans.map((p) => {
            const isSelected = selectedPlanId === p._id;
            const price = billingCycle === 'yearly' ? p.priceYearlyINR : p.priceMonthlyINR;
            const isCurrentActive = currentPlan?._id === p._id;

            return (
              <div
                key={p._id}
                onClick={() => setSelectedPlanId(p._id)}
                className={`relative rounded-xl border-2 p-5 cursor-pointer transition-all flex flex-col justify-between ${
                  isSelected
                    ? 'border-indigo-600 bg-indigo-50/20 shadow-md ring-2 ring-indigo-500/20'
                    : 'border-slate-200 hover:border-indigo-300 hover:shadow-sm'
                }`}
              >
                {isCurrentActive ? (
                  <span className="absolute -top-3 left-4 bg-emerald-600 text-white text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full shadow-sm">
                    Current Active Plan
                  </span>
                ) : (
                  <span className="absolute -top-3 left-4 bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full shadow-sm">
                    {trialConfig.trialDurationDays}-Day Free Trial Included
                  </span>
                )}

                <div>
                  <div className="flex justify-between items-start">
                    <div>
                      <h3 className="font-bold text-slate-900 text-base">{p.name}</h3>
                      <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{p.description}</p>
                    </div>
                    <span
                      className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded shrink-0 ${
                        p.locationAccessMode === 'single'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-indigo-100 text-indigo-800'
                      }`}
                    >
                      {p.locationAccessMode === 'single' ? '1 Branch' : p.maxLocations === 999 ? 'Unlimited' : `${p.maxLocations} Branches`}
                    </span>
                  </div>

                  <div className="my-6">
                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl font-black text-slate-900">₹{price?.toLocaleString()}</span>
                      <span className="text-xs text-slate-500">/ {billingCycle === 'yearly' ? 'year' : 'month'}</span>
                    </div>
                    {billingCycle === 'yearly' && (
                      <p className="text-[11px] text-emerald-600 font-semibold mt-1">
                        Effective ₹{Math.round((price || 0) / 12).toLocaleString()}/mo (Billed annually)
                      </p>
                    )}
                  </div>

                  <ul className="space-y-2 text-xs text-slate-600 border-t border-slate-100 pt-4">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>
                        Location Access:{' '}
                        <strong>
                          {p.locationAccessMode === 'single' ? '1 Branch Only' : `Up to ${p.maxLocations} Branches`}
                        </strong>
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>
                        Vehicle Limit: <strong className="text-emerald-700">UNLIMITED Fleet Capacity</strong>
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Full Admin CRM, Operations & Finance Access</span>
                    </li>
                  </ul>
                </div>

                <div className="mt-6 pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    className={`w-full py-2.5 rounded-lg font-semibold text-xs transition ${
                      isSelected
                        ? 'bg-indigo-600 text-white shadow-sm hover:bg-indigo-700'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {isSelected ? 'Selected Plan' : 'Select Plan'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Promo Code & Price Calculation Engine */}
        <div className="bg-slate-50 rounded-xl p-6 border border-slate-200 space-y-4">
          <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
            <Tag className="w-4 h-4 text-indigo-600" /> Apply Promotional Coupon Code
          </h3>

          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              placeholder="Enter Promo Code (e.g. WELCOME50)"
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
              className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2 text-xs uppercase font-mono focus:ring-2 focus:ring-indigo-500 focus:outline-none"
            />
            <button
              onClick={() => handleValidatePromo()}
              disabled={validatingPromo || !promoCode}
              className="bg-slate-900 text-white hover:bg-slate-800 font-semibold px-5 py-2 rounded-lg text-xs transition disabled:opacity-50"
            >
              {validatingPromo ? 'Validating...' : 'Apply Code'}
            </button>
          </div>

          {statusMsg && (
            <div className="text-xs text-emerald-600 font-semibold">{statusMsg}</div>
          )}

          {/* Breakdown Calculation */}
          {calcResult && (
            <div className="bg-white rounded-lg p-4 border border-slate-200 space-y-2 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Base Plan Price ({billingCycle}):</span>
                <span className="font-semibold text-slate-900">₹{calcResult.basePrice?.toLocaleString()}</span>
              </div>
              {calcResult.discountAmount > 0 && (
                <div className="flex justify-between text-emerald-600 font-medium">
                  <span>Discount Applied ({calcResult.appliedCode}):</span>
                  <span>- ₹{calcResult.discountAmount?.toLocaleString()}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold text-slate-900 pt-2 border-t border-slate-100">
                <span>Final Payable Amount:</span>
                <span className="text-indigo-600 text-base">₹{calcResult.finalPrice?.toLocaleString()}</span>
              </div>
            </div>
          )}

          {/* Razorpay Action Button */}
          <div className="pt-2 flex justify-end">
            <button
              onClick={handleCheckoutPlan}
              disabled={checkoutLoading || !selectedPlanId}
              className="bg-gradient-to-r from-indigo-600 to-blue-600 text-white hover:from-indigo-700 hover:to-blue-700 font-bold px-8 py-3 rounded-xl text-sm transition shadow-lg flex items-center gap-2 disabled:opacity-50"
            >
              <CreditCard className="w-5 h-5 text-indigo-200" />
              {checkoutLoading
                ? 'Processing Razorpay Order...'
                : `Pay ₹${(calcResult?.finalPrice || 0).toLocaleString()} & Subscribe Plan`}
            </button>
          </div>
        </div>
      </div>

      {/* Persisted billing history */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" /> Billing History & GST Invoices
          </h2>
          <span className="text-xs text-slate-500">{invoices.length} invoice(s)</span>
        </div>
        {entitlements?.limits && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px]">
            {Object.entries(entitlements.limits).slice(0, 8).map(([key, value]: any) => (
              <div key={key} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="text-slate-500 capitalize">{key.replace(/([A-Z])/g, ' $1')}</div>
                <div className="font-bold text-slate-900">{Number(value) === 0 ? 'Unlimited' : value}</div>
              </div>
            ))}
          </div>
        )}
        {invoices.length === 0 ? (
          <p className="text-xs text-slate-500">No invoices yet. Your first paid plan invoice will appear here.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2 pr-3">Invoice</th>
                  <th className="py-2 pr-3">Plan</th>
                  <th className="py-2 pr-3">Period</th>
                  <th className="py-2 pr-3">Total</th>
                  <th className="py-2 pr-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoices.slice(0, 10).map((invoice) => (
                  <tr key={invoice._id || invoice.invoiceNumber}>
                    <td className="py-2.5 pr-3 font-mono font-bold text-indigo-700">{invoice.invoiceNumber}</td>
                    <td className="py-2.5 pr-3">{invoice.planName || '—'}</td>
                    <td className="py-2.5 pr-3 text-slate-500">
                      {invoice.periodStart ? new Date(invoice.periodStart).toLocaleDateString() : '—'}
                      {invoice.periodEnd ? ` → ${new Date(invoice.periodEnd).toLocaleDateString()}` : ''}
                    </td>
                    <td className="py-2.5 pr-3 font-bold">₹{Number(invoice.total || 0).toLocaleString()}</td>
                    <td className="py-2.5 pr-3">
                      <span className={`px-2 py-0.5 rounded-full font-bold ${invoice.status === 'paid' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                        {invoice.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
