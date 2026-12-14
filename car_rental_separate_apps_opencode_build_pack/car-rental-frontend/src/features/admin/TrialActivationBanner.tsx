import React, { useEffect, useState } from 'react';
import { useAuthStore, readPersistedSession } from '@/app/store';
import { api } from '@/lib/api-client';
import { triggerRazorpayCheckout } from '@/lib/razorpay';
import { CreditCard, AlertTriangle } from 'lucide-react';

export function TrialActivationBanner() {
  const { user } = useAuthStore();
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [trialConfig, setTrialConfig] = useState({ trialDurationDays: 7, trialFeeAmountINR: 11 });

  useEffect(() => {
    const session = readPersistedSession();
    api<{ trialDurationDays: number; trialFeeAmountINR: number }>('/saas/trial-config', {
      token: session?.accessToken,
    })
      .then((config) => setTrialConfig({
        trialDurationDays: Number(config?.trialDurationDays) || 7,
        trialFeeAmountINR: Number(config?.trialFeeAmountINR ?? 11),
      }))
      .catch(() => null);
  }, []);

  const roleUpper = (user?.role || '').toUpperCase();
  const isDriver = roleUpper === 'DRIVER' || user?.isDriver || Boolean((user as any)?.driverId);
  const isSales = roleUpper === 'SALES_EXECUTIVE' || roleUpper === 'SALES_REP';
  const isStaff = Boolean(user?.roleIds && user.roleIds.length > 0) || user?.allBranches === false || isDriver || isSales;

  // If SuperAdmin, staff member, or temporary password change required, don't show trial activation banner
  if (!user || user.isPlatformSuperAdmin || user.mustChangePassword || isStaff) return null;

  // Check if tenant requires trial fee activation
  const tenant = user.tenant;
  const isPaidActive = tenant?.status === 'active' || (tenant?.subscriptionExpiresAt && new Date(tenant.subscriptionExpiresAt) > new Date());
  const isTrialActive = !isPaidActive && tenant?.status === 'trial_active';
  const isPendingTrial = !isPaidActive && !isTrialActive && (tenant?.status === 'trial_pending_payment' || tenant?.trialFeePaid === false);

  if (!isPendingTrial) return null;

  const handleActivateTrial = async () => {
    try {
      setLoading(true);
      setStatusMsg(`Initiating ₹${trialConfig.trialFeeAmountINR} Trial Order...`);

      const session = readPersistedSession();
      const token = session?.accessToken;

      // Step 1: Initiate Razorpay Order for ₹11
      const orderRes = await api<{
        orderId: string;
        amountINR: number;
        currency: string;
        keyId: string;
      }>('/saas/initiate-trial-fee', {
        method: 'POST',
        token,
      });

      const { orderId, amountINR, keyId } = orderRes;

      // Step 2: Trigger Razorpay Checkout Modal
      const paymentResponse = await triggerRazorpayCheckout({
        key: keyId,
        orderId,
        amount: amountINR,
        name: `${tenant?.name || 'Enterprise'} Trial`,
        description: `${trialConfig.trialDurationDays}-Day Restriction-Free Trial Activation Fee (₹${trialConfig.trialFeeAmountINR})`,
        prefillEmail: user.email,
        prefillName: user.name,
      });

      setStatusMsg('Verifying Razorpay Signature...');

      // Step 3: Verify Payment Signature & Activate Trial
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

      alert(verifyRes.message || `🎉 ${trialConfig.trialDurationDays}-Day Restriction-Free Trial Activated!`);
      window.location.reload();
    } catch (err: any) {
      alert(err?.message || 'Trial activation payment failed');
    } finally {
      setLoading(false);
      setStatusMsg(null);
    }
  };

  return (
    <div className="bg-gradient-to-r from-amber-600 via-orange-600 to-indigo-700 text-white px-4 py-3 shadow-lg flex flex-col md:flex-row items-center justify-between gap-3 border-b border-orange-400/30">
      <div className="flex items-center gap-3">
        <div className="p-2 bg-white/20 rounded-lg backdrop-blur-sm shrink-0">
          <AlertTriangle className="w-5 h-5 text-amber-200 animate-pulse" />
        </div>
        <div>
          <h4 className="font-semibold text-sm flex items-center gap-2">
            <span>Trial Activation Required</span>
            <span className="bg-white/20 text-xs px-2 py-0.5 rounded-full text-white font-medium">₹{trialConfig.trialFeeAmountINR} Security Token</span>
          </h4>
          <p className="text-xs text-orange-100 mt-0.5">
            Pay the standard ₹{trialConfig.trialFeeAmountINR} Razorpay token verification fee to unlock your {trialConfig.trialDurationDays}-Day Restriction-Free Enterprise Trial with full features.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <button
          onClick={handleActivateTrial}
          disabled={loading}
          className="bg-white text-orange-700 hover:bg-orange-50 font-semibold px-4 py-2 rounded-lg text-xs transition shadow-md flex items-center gap-2 disabled:opacity-50"
        >
          <CreditCard className="w-4 h-4 text-orange-600" />
          {loading ? (statusMsg || 'Processing...') : `Pay ₹${trialConfig.trialFeeAmountINR} & Activate Trial`}
        </button>
      </div>
    </div>
  );
}
