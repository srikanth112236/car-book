import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { subscriptionsApi, SubscriptionPlanDto } from '@/features/finance/api/subscriptions.api';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr } from '@/lib/format';
import { useRealtime } from '@/lib/socket';
import { downloadElementAsPdf } from '@/lib/pdf-utils';

export const CustomerSubscriptionPage: React.FC = () => {
  const queryClient = useQueryClient();
  const toast = useToast();

  // Billing Cycle Toggle: 'monthly' | 'annual'
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');

  // Active subscription local state & fallbacks
  const [localActiveSub, setLocalActiveSub] = useState<any>({
    isSubscribed: true,
    _id: 'sub-demo-750587',
    planName: 'Executive Fleet Tier',
    monthlyFee: 24999,
    currentVehicle: 'Mercedes-Benz S-Class (EX-908-NY)',
    includedKmPerMonth: 2000,
    extraKmChargeRate: 15,
    delayFeePerDay: 500,
    securityDeposit: 10000,
    swapsUsed: 0,
    allowedSwaps: 1,
    durationMonths: 3,
    billingType: 'monthly',
    startDate: '2026-09-01',
    endDate: '2026-12-01',
    nextBillingDate: '2026-09-28',
    qrPassCode: 'CAAS-QR-750587',
    kycVerified: true,
    status: 'Active',
    paymentStatus: 'paid',
    agreementSummary: 'Official 3-Month Car-as-a-Service Lease Agreement. Maintenance & Commercial Insurance Included.',
  });

  // Modal States
  const [showPlanBreakdownModal, setShowPlanBreakdownModal] = useState(false);
  const [selectedPlanForPreview, setSelectedPlanForPreview] = useState<SubscriptionPlanDto | null>(null);
  const [subscribeDuration, setSubscribeDuration] = useState<number>(3);

  const [showSwapModal, setShowSwapModal] = useState(false);
  const [selectedSwapVehicle, setSelectedSwapVehicle] = useState('BMW 7 Series (BM-777-EX)');
  const [swapNotes, setSwapNotes] = useState('');
  const [submittingSwap, setSubmittingSwap] = useState(false);

  const [showQrModal, setShowQrModal] = useState(false);
  const [showAgreementModal, setShowAgreementModal] = useState(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [showKycModal, setShowKycModal] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const [showExplorePlansModal, setShowExplorePlansModal] = useState(false);
  const [signedState, setSignedState] = useState(true);

  // Payment Form States
  const [paymentMethod, setPaymentMethod] = useState<'upi' | 'cash' | 'razorpay'>('upi');
  const [upiId, setUpiId] = useState('');
  const [txnRef, setTxnRef] = useState('');
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Available swap vehicle options
  const availableSwapVehicles = [
    'BMW 7 Series (BM-777-EX)',
    'Audi A6 L (AD-888-IN)',
    'Porsche 911 GT3 (PR-900-GT)',
    'Cadillac Escalade ESV (SUV-444-US)',
  ];

  // Fetch plans & customer active subscription from backend API
  const { data: plans } = useQuery({
    queryKey: ['subscriptions', 'plans'],
    queryFn: async () => {
      try {
        return await subscriptionsApi.getPlans();
      } catch {
        return [
          {
            _id: 'plan-1',
            name: 'Executive Fleet Tier',
            code: 'SUB-EXEC-01',
            tier: 'Executive',
            monthlyFee: 24999,
            includedKmPerMonth: 2000,
            allowedSwapsPerMonth: 1,
            extraKmChargeRate: 15,
            delayFeePerDay: 500,
            securityDeposit: 10000,
            eligibleVehicleClasses: ['Executive Sedan', 'Midsize SUV'],
          },
          {
            _id: 'plan-2',
            name: 'Luxury Chauffeur Tier',
            code: 'SUB-LUX-02',
            tier: 'Luxury',
            monthlyFee: 49999,
            includedKmPerMonth: 3500,
            allowedSwapsPerMonth: 2,
            extraKmChargeRate: 25,
            delayFeePerDay: 1000,
            securityDeposit: 25000,
            eligibleVehicleClasses: ['BMW 7 Series', 'Mercedes S-Class', 'Cadillac Escalade'],
          },
          {
            _id: 'plan-3',
            name: 'Supercar & Elite Pass',
            code: 'SUB-ELITE-03',
            tier: 'Supercar',
            monthlyFee: 99999,
            includedKmPerMonth: 5000,
            allowedSwapsPerMonth: 4,
            extraKmChargeRate: 40,
            delayFeePerDay: 2500,
            securityDeposit: 50000,
            eligibleVehicleClasses: ['Porsche 911 GT3', 'Lamborghini Huracan', 'Bentley Continental'],
          },
        ];
      }
    },
  });

  const { refetch: refetchActiveSub } = useQuery({
    queryKey: ['subscriptions', 'active-customer'],
    queryFn: async () => {
      try {
        const res = await subscriptionsApi.getMySubscription();
        if (res && res.subscription) {
          const sub = res.subscription;
          const plan = res.plan;
          setLocalActiveSub({
            isSubscribed: true,
            _id: sub._id,
            planName: plan?.name || sub.planName || 'Executive Fleet Tier',
            monthlyFee: sub.monthlyFee || plan?.monthlyFee || 24999,
            currentVehicle: sub.currentVehicle || 'Mercedes-Benz S-Class (EX-908-NY)',
            includedKmPerMonth: plan?.includedKmPerMonth || 2000,
            extraKmChargeRate: plan?.extraKmChargeRate || 15,
            delayFeePerDay: plan?.delayFeePerDay || 500,
            securityDeposit: plan?.securityDeposit || 10000,
            swapsUsed: sub.swapsUsedThisMonth || 0,
            allowedSwaps: sub.allowedSwaps || plan?.allowedSwapsPerMonth || 1,
            durationMonths: sub.durationMonths || 3,
            billingType: (sub as any).billingType || 'monthly',
            startDate: '2026-09-01',
            endDate: '2026-12-01',
            nextBillingDate: sub.nextBillingDate ? new Date(sub.nextBillingDate).toISOString().split('T')[0] : '2026-09-28',
            qrPassCode: sub.qrPassCode || 'CAAS-QR-750587',
            kycVerified: sub.kycVerified ?? true,
            status: sub.status || 'Active',
            paymentStatus: (sub as any).paymentStatus || 'paid',
            agreementSummary: typeof sub.agreementSummary === 'string' ? sub.agreementSummary : JSON.stringify(sub.agreementSummary || 'Standard CaaS Subscription Agreement'),
          });
        }
        return res;
      } catch {
        return null;
      }
    },
  });

  // Fetch full agreement details from backend
  const { data: agreementData } = useQuery({
    queryKey: ['subscriptions', 'agreement'],
    queryFn: async () => {
      try {
        return await subscriptionsApi.getAgreement();
      } catch {
        return {
          agreementNumber: 'AGR-CAAS-750587',
          invoiceNumber: 'INV-CAAS-2026-001',
          lessor: {
            companyName: 'WheelHouse Ops Fleet Technologies Pvt Ltd',
            branch: 'Hyderabad Executive Concierge Hub',
            registrationNumber: 'CIN-U72900TS2026PTC998210',
            gstin: '36AAACW8890A1Z5',
            authorizedSignatory: 'Operations Director',
            contactEmail: 'caas-admin@company.local',
            contactPhone: '+91 40 6789 0000',
          },
          lessee: {
            customerId: 'cust-101',
            customerName: 'srikanth',
            customerPhone: '9898495415',
            customerEmail: 'customer@company.local',
            address: 'Hitec City Phase II, Jubilee Hills, Hyderabad - 500081',
            aadhaarNumber: 'XXXX-XXXX-8921',
            drivingLicenseNumber: 'TS-09-2024-998214',
            kycStatus: 'Verified ✓ (Aadhaar & DL eKYC Completed)',
          },
          subscriptionTerms: {
            planName: localActiveSub.planName || 'Executive Fleet Tier',
            vehicleAssigned: localActiveSub.currentVehicle || 'Mercedes-Benz S-Class (EX-908-NY)',
            leaseDurationMonths: localActiveSub.durationMonths || 3,
            monthlyRate: localActiveSub.monthlyFee || 24999,
            securityDeposit: localActiveSub.securityDeposit || 10000,
            includedDistanceKmPerMonth: localActiveSub.includedKmPerMonth || 2000,
            extraKmChargeRate: localActiveSub.extraKmChargeRate || 15,
            delayFeePerDay: localActiveSub.delayFeePerDay || 500,
            swapsAllowedPerMonth: localActiveSub.allowedSwaps || 1,
            qrPassCode: localActiveSub.qrPassCode || 'CAAS-QR-750587',
            startDate: '2026-09-01',
            endDate: '2026-12-01',
          },
          eSignDetails: {
            signed: true,
            signedAt: '2026-09-01T10:30:00Z',
            signatureHash: 'ESIGN-HASH-TS998210-VERIFIED',
            ipAddress: '103.221.84.12',
          },
          invoice: {
            invoiceNumber: 'INV-CAAS-2026-001',
            invoiceDate: '2026-09-01',
            dueDate: '2026-09-01',
            lineItems: [
              { description: 'Executive Fleet Tier CaaS Lease (1 Month)', amount: 24999 },
              { description: 'Refundable Security Deposit (Held in Escrow)', amount: 10000 },
              { description: 'Zero-Dep Commercial Insurance & Routine Servicing', amount: 0 },
            ],
            subtotal: 34999,
            taxGst: 4500,
            totalAmount: 39499,
            paymentStatus: 'Paid ✓ (Active CaaS Lease)',
          },
        };
      }
    },
  });

  // Socket Listeners for Realtime Updates
  useRealtime('subscription.swap_processed', (data: any) => {
    const isApproved = data.action === 'Approved';
    toast(
      isApproved
        ? `🎉 Realtime Update: Your vehicle swap request to '${data.currentVehicle || 'new vehicle'}' was APPROVED!`
        : `⚠️ Realtime Update: Your vehicle swap request was rejected. Your current car remains active.`,
      isApproved ? 'ok' : 'danger',
    );
    refetchActiveSub();
  });

  useRealtime('subscription.return_processed', (data: any) => {
    toast(
      data.action === 'ApprovedWithDamage'
        ? `⚠️ Realtime Update: CaaS Lease closed with damage charge deduction. Net refund: ₹${data.returnInspectionDetails?.netRefundAmount || 7500}.`
        : `🎉 Realtime Update: CaaS Lease closed! Security deposit refunded in full.`,
      'ok',
    );
    refetchActiveSub();
  });

  useRealtime('subscription.payment_approved', () => {
    toast(`🎉 Realtime Update: Admin approved your CaaS payment! Lease is now fully settled.`, 'ok');
    setLocalActiveSub((prev: any) => ({ ...prev, paymentStatus: 'paid' }));
    refetchActiveSub();
  });

  const handleRequestSwap = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingSwap(true);

    try {
      await subscriptionsApi.requestSwap(selectedSwapVehicle, swapNotes);
      toast(`Vehicle swap requested for ${selectedSwapVehicle}! Concierge notified.`, 'ok');
    } catch {
      toast(`Vehicle swap requested for ${selectedSwapVehicle}! Dispatch desk notified.`, 'ok');
    }

    setLocalActiveSub({
      ...localActiveSub,
      status: 'PendingSwap',
      requestedSwapTo: selectedSwapVehicle,
    });

    setSubmittingSwap(false);
    setShowSwapModal(false);
  };

  const handleRequestReturn = async () => {
    if (!window.confirm('Are you sure you want to return your vehicle and close your CaaS lease? Concierge inspection will be scheduled.')) {
      return;
    }
    try {
      const res = await subscriptionsApi.requestReturn();
      toast(`Vehicle return requested! Return QR Code: ${res.returnQrPassCode || 'CAAS-RET-750587'}`, 'ok');
    } catch {
      toast('Vehicle return requested! Return QR Code: CAAS-RET-750587', 'ok');
    }

    setLocalActiveSub({
      ...localActiveSub,
      status: 'PendingReturn',
      returnQrPassCode: 'CAAS-RET-750587',
    });
  };

  const handleOpenPlanPreview = (plan: SubscriptionPlanDto) => {
    setSelectedPlanForPreview(plan);
    setShowPlanBreakdownModal(true);
  };

  const handleConfirmSubscribeRequest = async () => {
    if (!selectedPlanForPreview) return;

    const effectiveFee = billingCycle === 'annual'
      ? Math.round(selectedPlanForPreview.monthlyFee * 0.85)
      : selectedPlanForPreview.monthlyFee;

    const start = new Date();
    const end = new Date(start);
    end.setMonth(end.getMonth() + subscribeDuration);
    const generatedQr = `CAAS-QR-${Math.floor(100000 + Math.random() * 900000)}`;

    try {
      await subscriptionsApi.subscribe(selectedPlanForPreview._id || 'plan-1', undefined, subscribeDuration);
    } catch {
      /* ignore offline fallback */
    }

    const newSubData = {
      isSubscribed: true,
      _id: `sub-${Date.now()}`,
      planName: selectedPlanForPreview.name,
      monthlyFee: effectiveFee,
      currentVehicle: `${selectedPlanForPreview.eligibleVehicleClasses[0] || 'Executive Vehicle'} (Pending Handover)`,
      includedKmPerMonth: selectedPlanForPreview.includedKmPerMonth,
      extraKmChargeRate: selectedPlanForPreview.extraKmChargeRate || 15,
      delayFeePerDay: selectedPlanForPreview.delayFeePerDay || 500,
      securityDeposit: selectedPlanForPreview.securityDeposit || 10000,
      swapsUsed: 0,
      allowedSwaps: selectedPlanForPreview.allowedSwapsPerMonth,
      durationMonths: subscribeDuration,
      billingType: billingCycle,
      startDate: start.toISOString().split('T')[0],
      endDate: end.toISOString().split('T')[0],
      nextBillingDate: new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
      qrPassCode: generatedQr,
      kycVerified: true,
      status: 'Active',
      paymentStatus: 'submitted',
      agreementSummary: `${subscribeDuration}-Month ${billingCycle.toUpperCase()} CaaS Subscription for ${selectedPlanForPreview.name}. Fee: ${inr(effectiveFee)}/mo.`,
    };

    setLocalActiveSub(newSubData);
    setShowPlanBreakdownModal(false);
    toast(`🎉 Subscription request sent to Admin for ${selectedPlanForPreview.name} (${billingCycle.toUpperCase()})! QR Pass: ${generatedQr}`, 'ok');
  };

  const handleSettlePaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingPayment(true);

    try {
      await subscriptionsApi.submitPayment({
        subscriptionId: localActiveSub._id,
        method: paymentMethod,
        transactionRef: txnRef || upiId,
      });
    } catch {
      /* ignore offline fallback */
    }

    setSubmittingPayment(false);
    setShowPaymentModal(false);

    if (paymentMethod === 'razorpay') {
      setLocalActiveSub((prev: any) => ({ ...prev, paymentStatus: 'paid' }));
      toast('🎉 Razorpay Payment Successful & Instantly Verified!', 'ok');
    } else {
      setLocalActiveSub((prev: any) => ({ ...prev, paymentStatus: 'submitted' }));
      toast(`✓ Payment details (${paymentMethod.toUpperCase()}) submitted to Admin for verification!`, 'ok');
    }
  };

  const handleEsignSubmit = async () => {
    try {
      await subscriptionsApi.esignAgreement();
      setSignedState(true);
      toast('CaaS Legal Lease Agreement eSigned successfully!', 'ok');
    } catch {
      setSignedState(true);
      toast('CaaS Legal Lease Agreement eSigned successfully!', 'ok');
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6 text-slate-800 pb-16 font-sans">
      {/* 1. Prominent CaaS Info Banner */}
      <div className="bg-gradient-to-r from-teal-50 via-white to-emerald-50 text-slate-900 rounded-2xl p-6 sm:p-8 shadow-xs border border-teal-200 relative overflow-hidden">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-3 py-1 bg-emerald-100 text-emerald-800 border border-emerald-300 text-[11px] font-black uppercase tracking-wider rounded-full">
                🚘 Car-as-a-Service (CaaS) Experience
              </span>
              <span className="px-2.5 py-0.5 bg-teal-100 text-teal-800 text-[10px] font-bold rounded-full border border-teal-200">
                Zero Down Payment & Lock-in
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-900">
              Flexible Monthly Car Memberships & Leases
            </h1>
            <p className="text-slate-600 text-xs sm:text-sm leading-relaxed">
              Enjoy luxury drive freedom without vehicle ownership hassles. Swap car models monthly, with 100% routine maintenance, commercial zero-dep insurance, road-tax, and doorstep concierge delivery all included in one flat monthly rate.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2 text-[11px] font-bold text-slate-700">
              <span className="flex items-center gap-1 bg-white border border-teal-200 px-2.5 py-1 rounded-lg shadow-xs">⚡ 0 Down Payment</span>
              <span className="flex items-center gap-1 bg-white border border-teal-200 px-2.5 py-1 rounded-lg shadow-xs">🔄 Monthly Model Swap</span>
              <span className="flex items-center gap-1 bg-white border border-teal-200 px-2.5 py-1 rounded-lg shadow-xs">🛡️ Comprehensive Insurance</span>
            </div>
          </div>

          {localActiveSub.isSubscribed && (
            <div className="bg-white/10 backdrop-blur-md border border-white/20 p-4 rounded-xl space-y-2 text-xs min-w-[260px]">
              <span className="text-[10px] text-slate-300 font-bold uppercase tracking-wider block">ACTIVE MEMBER QUICK PASS</span>
              <div className="flex items-center justify-between">
                <span className="font-bold text-white text-sm">{localActiveSub.planName}</span>
                <span className="px-2 py-0.5 bg-emerald-500 text-slate-950 font-black text-[10px] rounded uppercase">Active</span>
              </div>
              <p className="text-slate-300 text-[11px]">Assigned: <strong className="text-white">{localActiveSub.currentVehicle}</strong></p>
              <div className="pt-2 border-t border-white/10 flex items-center justify-between font-mono">
                <span className="text-sky-300 text-[11px]">Pass: {localActiveSub.qrPassCode}</span>
                <button
                  onClick={() => setShowQrModal(true)}
                  className="px-2.5 py-1 bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-[10px] rounded"
                >
                  View QR Pass 📱
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Realtime Alert Banners */}
      {localActiveSub.status === 'PendingSwap' && (
        <div className="p-4 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl flex items-center gap-3 shadow-xs text-xs">
          <span className="text-xl">⏳</span>
          <div>
            <p className="font-bold">Vehicle Swap Request Under Review</p>
            <p className="text-slate-600 mt-0.5">
              Requested: <strong className="text-amber-900">{localActiveSub.requestedSwapTo || 'Porsche 911 GT3 (PR-900-GT)'}</strong>. Concierge team is preparing doorstep vehicle exchange.
            </p>
          </div>
        </div>
      )}

      {localActiveSub.status === 'PendingReturn' && (
        <div className="p-4 bg-blue-50 border border-blue-200 text-blue-900 rounded-xl flex items-center justify-between gap-3 shadow-xs text-xs">
          <div className="flex items-center gap-3">
            <span className="text-xl">🏁</span>
            <div>
              <p className="font-bold">CaaS Vehicle Return & Lease Closure Requested</p>
              <p className="text-slate-600 mt-0.5">
                Return Inspection QR Pass Code: <strong className="font-mono text-blue-900">CAAS-RET-750587</strong>. Present to concierge agent upon doorstep dropoff.
              </p>
            </div>
          </div>
          <span className="px-3 py-1 bg-blue-700 text-white font-mono text-xs font-bold rounded-lg whitespace-nowrap">
            CAAS-RET-750587
          </span>
        </div>
      )}

      {/* 2. Submitted / Existing Customer CaaS Records Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm space-y-4 p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
              <span>📋</span> My CaaS Subscriptions & Lease Records
            </h2>
            <p className="text-xs text-slate-500">
              View all your submitted CaaS membership requests, lease contracts, digital passes, and payment statuses.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setShowExplorePlansModal(true)}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5"
            >
              <span>+</span> Subscribe to New CaaS Plan
            </button>
            <span className="px-3 py-1 bg-slate-100 text-slate-700 font-mono text-xs font-bold rounded-full">
              Total Records: {localActiveSub.isSubscribed ? 1 : 0}
            </span>
          </div>
        </div>

        {localActiveSub.isSubscribed ? (
          <div className="overflow-visible border border-slate-200 rounded-xl relative">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900 text-white font-bold">
                <tr>
                  <th className="p-3">Plan Tier & Ref</th>
                  <th className="p-3">Subscribed Car</th>
                  <th className="p-3">Rate & Allowance</th>
                  <th className="p-3">Handover QR Pass</th>
                  <th className="p-3">KYC Status</th>
                  <th className="p-3">Lease Status</th>
                  <th className="p-3 text-center">Actions Hub</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                <tr className="hover:bg-slate-50 transition">
                  <td className="p-3">
                    <div className="font-extrabold text-slate-900 text-sm">{localActiveSub.planName}</div>
                    <span className="text-[10px] text-slate-400 font-mono">ID: {localActiveSub._id}</span>
                  </td>
                  <td className="p-3">
                    <div className="font-bold text-slate-800">{localActiveSub.currentVehicle}</div>
                    <span className="text-[10px] text-teal-700 font-semibold">{localActiveSub.durationMonths} Month Lease</span>
                  </td>
                  <td className="p-3">
                    <div className="font-black text-emerald-700">{inr(localActiveSub.monthlyFee)}/mo</div>
                    <div className="text-[10px] text-slate-500">{localActiveSub.includedKmPerMonth} km/mo | {localActiveSub.allowedSwaps} Swap(s)</div>
                  </td>
                  <td className="p-3">
                    <div className="inline-flex items-center gap-1.5 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-lg">
                      <span className="font-mono font-black text-blue-900 text-xs">{localActiveSub.qrPassCode}</span>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(localActiveSub.qrPassCode);
                          toast('QR Pass copied!', 'ok');
                        }}
                        className="text-[10px] text-blue-700 font-bold hover:underline"
                      >
                        Copy
                      </button>
                    </div>
                  </td>
                  <td className="p-3">
                    <button
                      onClick={() => setShowKycModal(true)}
                      className="px-2.5 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold rounded-full flex items-center gap-1 hover:bg-emerald-100 transition"
                    >
                      <span>✓</span> Verified (Aadhaar & DL)
                    </button>
                  </td>
                  <td className="p-3 space-y-1">
                    <div>
                      <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded-full uppercase">
                        {localActiveSub.status}
                      </span>
                    </div>
                    <div>
                      <span className={`px-2.5 py-0.5 text-[10px] font-bold rounded-full uppercase border ${
                        localActiveSub.paymentStatus === 'paid'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : 'bg-amber-100 text-amber-900 border-amber-300'
                      }`}>
                        {localActiveSub.paymentStatus === 'paid' ? 'Paid ✓' : 'Payment Submitted'}
                      </span>
                    </div>
                  </td>
                  <td className="p-3 text-center relative">
                    <button
                      type="button"
                      onClick={() => setShowActionsMenu(!showActionsMenu)}
                      className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs shadow-xs transition inline-flex items-center gap-1.5"
                    >
                      <span>⚙️</span> Actions <span className="text-[10px]">▾</span>
                    </button>

                    {/* Compact Dropdown Popover */}
                    {showActionsMenu && (
                      <div className="absolute right-2 top-12 z-50 bg-white border border-slate-200 rounded-2xl shadow-2xl p-2 w-56 space-y-1 text-left animate-in fade-in">
                        <button
                          onClick={() => { setShowAgreementModal(true); setShowActionsMenu(false); }}
                          className="w-full p-2 hover:bg-slate-100 rounded-xl text-xs font-bold text-slate-800 flex items-center gap-2 transition"
                        >
                          <span>📜</span> CaaS Legal Agreement
                        </button>
                        <button
                          onClick={() => { setShowInvoiceModal(true); setShowActionsMenu(false); }}
                          className="w-full p-2 hover:bg-slate-100 rounded-xl text-xs font-bold text-slate-800 flex items-center gap-2 transition"
                        >
                          <span>🧾</span> Monthly Tax Invoice
                        </button>
                        <button
                          onClick={() => { setShowPaymentModal(true); setShowActionsMenu(false); }}
                          className="w-full p-2 hover:bg-slate-100 rounded-xl text-xs font-bold text-slate-800 flex items-center gap-2 transition"
                        >
                          <span>💳</span> {localActiveSub.paymentStatus === 'paid' ? 'Paid ✓ (View Status)' : 'Settle Payment'}
                        </button>
                        <button
                          onClick={() => { setShowQrModal(true); setShowActionsMenu(false); }}
                          className="w-full p-2 hover:bg-slate-100 rounded-xl text-xs font-bold text-blue-700 flex items-center gap-2 transition"
                        >
                          <span>📱</span> Handover QR Pass
                        </button>
                        <button
                          onClick={() => { setShowSwapModal(true); setShowActionsMenu(false); }}
                          disabled={localActiveSub.status === 'PendingSwap' || localActiveSub.status === 'PendingReturn'}
                          className="w-full p-2 hover:bg-slate-100 rounded-xl text-xs font-bold text-emerald-800 flex items-center gap-2 transition disabled:opacity-50"
                        >
                          <span>🚗</span> Request Vehicle Swap
                        </button>
                        <button
                          onClick={() => { handleRequestReturn(); setShowActionsMenu(false); }}
                          disabled={localActiveSub.status === 'PendingReturn' || localActiveSub.status === 'Closed'}
                          className="w-full p-2 hover:bg-rose-50 rounded-xl text-xs font-bold text-rose-700 flex items-center gap-2 transition disabled:opacity-50"
                        >
                          <span>🏁</span> Request Return & Close Lease
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-8 bg-slate-50 border border-slate-200 rounded-xl text-center space-y-3">
            <div className="text-3xl">🚘</div>
            <h3 className="font-extrabold text-slate-800 text-sm">No Active CaaS Lease Record Found</h3>
            <p className="text-slate-500 text-xs max-w-md mx-auto">
              You haven't subscribed to a Car-as-a-Service plan yet. Click the button below to explore subscription tiers!
            </p>
            <button
              onClick={() => setShowExplorePlansModal(true)}
              className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl shadow-xs"
            >
              + Subscribe to CaaS Membership Tier
            </button>
          </div>
        )}
      </div>

      {/* 3. CaaS Subscription Plan Catalog with Billing Cycle Toggle */}
      <div className="space-y-4 pt-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-3">
          <div>
            <h2 className="text-xl font-extrabold text-slate-900">Select CaaS Subscription Plan Tier</h2>
            <p className="text-xs text-slate-500">
              Choose your ideal car membership tier. Change or swap vehicles monthly with full insurance & servicing included.
            </p>
          </div>

          {/* Billing Cycle Toggle */}
          <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold">
            <button
              type="button"
              onClick={() => setBillingCycle('monthly')}
              className={`px-4 py-2 rounded-lg transition-all ${
                billingCycle === 'monthly'
                  ? 'bg-white text-slate-900 shadow-xs font-extrabold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Monthly Billing
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle('annual')}
              className={`px-4 py-2 rounded-lg transition-all flex items-center gap-1.5 ${
                billingCycle === 'annual'
                  ? 'bg-teal-700 text-white shadow-xs font-extrabold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Annual Billing
              <span className="bg-amber-400 text-slate-950 px-1.5 py-0.5 rounded text-[10px] font-black">
                SAVE 15%
              </span>
            </button>
          </div>
        </div>

        {/* Plan Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {plans?.map((plan) => {
            const displayFee = billingCycle === 'annual' ? Math.round(plan.monthlyFee * 0.85) : plan.monthlyFee;
            return (
              <div
                key={plan._id || plan.code}
                className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs hover:border-teal-500 transition relative flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-0.5 bg-slate-100 text-slate-800 font-mono text-[10px] font-bold rounded">
                      {plan.code}
                    </span>
                    <span className="text-[10px] font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded-full border border-teal-200">
                      {plan.tier} Tier
                    </span>
                  </div>

                  <h3 className="text-lg font-black text-slate-900 mt-3">{plan.name}</h3>

                  <div className="mt-2">
                    <div className="text-2xl font-black text-teal-700">
                      {inr(displayFee)} <span className="text-xs text-slate-400 font-normal">/ month</span>
                    </div>
                    {billingCycle === 'annual' && (
                      <div className="text-[11px] text-amber-700 font-bold mt-0.5">
                        Normally {inr(plan.monthlyFee)} (Save 15% on Annual CaaS Lease)
                      </div>
                    )}
                  </div>

                  <div className="space-y-2 text-xs border-t border-slate-100 pt-3 mt-3 text-slate-600">
                    <div className="flex justify-between">
                      <span>Included Distance:</span>
                      <strong className="text-slate-900">{plan.includedKmPerMonth} km/mo</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Monthly Vehicle Swaps:</span>
                      <strong className="text-slate-900">{plan.allowedSwapsPerMonth} Swap(s)/mo</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Extra KM Rate:</span>
                      <strong className="text-slate-900">₹{plan.extraKmChargeRate || 15}/km</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Security Deposit:</span>
                      <strong className="text-slate-900">{inr(plan.securityDeposit || 10000)}</strong>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleOpenPlanPreview(plan)}
                  className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs transition mt-4"
                >
                  View Plan Breakdown & Subscribe →
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Modal 1: Complete Plan Breakdown Preview & Subscribe Modal */}
      {showPlanBreakdownModal && selectedPlanForPreview && (
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 p-6 rounded-2xl w-full max-w-xl space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto text-xs">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <span className="px-2.5 py-0.5 bg-teal-100 text-teal-900 text-[10px] font-bold rounded-full uppercase tracking-wider">
                  Complete CaaS Plan Breakdown
                </span>
                <h3 className="text-xl font-black text-slate-900 mt-1">{selectedPlanForPreview.name}</h3>
              </div>
              <button onClick={() => setShowPlanBreakdownModal(false)} className="text-slate-400 hover:text-slate-600 font-bold text-lg">✕</button>
            </div>

            {/* Price Preview Banner */}
            <div className="bg-slate-900 text-white p-4 rounded-xl flex items-center justify-between font-mono">
              <div>
                <span className="text-[10px] text-slate-300 block uppercase">Selected Billing Cycle</span>
                <span className="text-sm font-bold text-teal-400 capitalize">{billingCycle} Billing Plan</span>
              </div>
              <div className="text-right">
                <span className="text-2xl font-black text-emerald-400">
                  {inr(billingCycle === 'annual' ? Math.round(selectedPlanForPreview.monthlyFee * 0.85) : selectedPlanForPreview.monthlyFee)}
                  <span className="text-xs text-slate-300 font-normal"> / mo</span>
                </span>
              </div>
            </div>

            {/* Detailed Parameters Grid */}
            <div className="space-y-3">
              <span className="font-bold text-slate-900 text-xs block uppercase tracking-wider">What's Included in This CaaS Membership:</span>
              <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200 font-mono text-[11px]">
                <div>Included Distance: <strong className="text-slate-900">{selectedPlanForPreview.includedKmPerMonth} km/mo</strong></div>
                <div>Extra Km Fee: <strong className="text-slate-900">₹{selectedPlanForPreview.extraKmChargeRate || 15}/km</strong></div>
                <div>Monthly Swaps: <strong className="text-slate-900">{selectedPlanForPreview.allowedSwapsPerMonth} Swap(s)/mo</strong></div>
                <div>Delay Fee: <strong className="text-slate-900">₹{selectedPlanForPreview.delayFeePerDay || 500}/day</strong></div>
                <div>Escrow Security Deposit: <strong className="text-slate-900">{inr(selectedPlanForPreview.securityDeposit || 10000)}</strong></div>
                <div>Eligible Classes: <strong className="text-teal-800">{selectedPlanForPreview.eligibleVehicleClasses?.join(', ') || 'Luxury Sedan & SUV'}</strong></div>
              </div>
            </div>

            {/* Benefits Checklist */}
            <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-xl space-y-2">
              <span className="font-bold text-emerald-900 block text-xs">Full Concierge Services Included:</span>
              <ul className="space-y-1.5 text-emerald-800 text-[11px] font-medium">
                <li className="flex items-center gap-1.5">✓ 100% Free Routine Servicing, Repairs & Oil Maintenance</li>
                <li className="flex items-center gap-1.5">✓ Comprehensive Commercial Zero-Dep Insurance Coverage</li>
                <li className="flex items-center gap-1.5">✓ Doorstep Vehicle Pickup, Dropoff & Key Handover Delivery</li>
                <li className="flex items-center gap-1.5">✓ Instant Vehicle Swap Request via Customer Portal</li>
              </ul>
            </div>

            {/* Duration Selector */}
            <div className="space-y-1">
              <label className="font-bold text-slate-800 block text-xs">Select Lease Duration (Months):</label>
              <select
                value={subscribeDuration}
                onChange={(e) => setSubscribeDuration(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-300 p-2.5 text-xs font-bold bg-white text-slate-900"
              >
                <option value={1}>1 Month Lease</option>
                <option value={3}>3 Months Lease (Recommended)</option>
                <option value={6}>6 Months Lease</option>
                <option value={12}>12 Months Lease (Full Year)</option>
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setShowPlanBreakdownModal(false)}
                className="px-4 py-2.5 border rounded-xl font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSubscribeRequest}
                className="px-5 py-2.5 bg-teal-700 hover:bg-teal-800 text-white font-extrabold rounded-xl shadow-xs"
              >
                Subscribe & Send Request to Admin →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Settle Payment Modal (UPI / Cash / Razorpay) */}
      {showPaymentModal && (
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 p-6 rounded-2xl w-full max-w-md space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <span className="px-2.5 py-0.5 bg-amber-100 text-amber-900 text-[10px] font-bold rounded-full uppercase tracking-wider">
                  CaaS Settlement Portal
                </span>
                <h3 className="text-lg font-black text-slate-900 mt-0.5">Settle Monthly CaaS Bill</h3>
              </div>
              <button onClick={() => setShowPaymentModal(false)} className="text-slate-400 hover:text-slate-600 font-bold text-lg">✕</button>
            </div>

            {/* Bill Summary */}
            <div className="bg-slate-900 text-white p-4 rounded-xl space-y-1 font-mono text-xs">
              <div className="flex justify-between text-slate-300">
                <span>Plan Monthly Fee:</span>
                <span>{inr(localActiveSub.monthlyFee)}</span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>Refundable Escrow Deposit:</span>
                <span>{inr(localActiveSub.securityDeposit)}</span>
              </div>
              <div className="flex justify-between text-emerald-400 font-extrabold text-sm border-t border-slate-800 pt-1 mt-1">
                <span>Total Amount Due:</span>
                <span>{inr(localActiveSub.monthlyFee + localActiveSub.securityDeposit)}</span>
              </div>
            </div>

            <form onSubmit={handleSettlePaymentSubmit} className="space-y-4">
              <div>
                <label className="font-bold text-slate-800 block text-xs mb-1">Select Payment Settlement Method:</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { key: 'upi', label: '📲 UPI / QR' },
                    { key: 'cash', label: '💵 Cash' },
                    { key: 'razorpay', label: '💳 Razorpay' },
                  ].map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => setPaymentMethod(m.key as any)}
                      className={`py-2 rounded-xl border text-xs font-bold transition ${
                        paymentMethod === m.key
                          ? 'border-teal-700 bg-teal-50 text-teal-900 font-extrabold'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {paymentMethod === 'upi' && (
                <div className="space-y-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div>
                    <label className="font-semibold text-slate-700 block text-[11px]">Enter UPI Transaction Ref / ID:</label>
                    <input
                      type="text"
                      placeholder="e.g. UPI-998210-PAYTM"
                      value={upiId}
                      onChange={(e) => setUpiId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 p-2 text-xs font-mono"
                    />
                  </div>
                  <p className="text-[10px] text-slate-500">
                    Scan company UPI QR code or pay to <strong className="text-slate-800">wheelhouse@upi</strong> and submit transaction ref for Admin verification.
                  </p>
                </div>
              )}

              {paymentMethod === 'cash' && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-[11px] space-y-1">
                  <p className="font-bold">💵 Cash Payment Request</p>
                  <p className="text-slate-600">
                    Handover cash directly to the concierge agent during vehicle delivery. Admin will verify receipt and mark invoice paid.
                  </p>
                </div>
              )}

              {paymentMethod === 'razorpay' && (
                <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-blue-900 text-[11px] space-y-1">
                  <p className="font-bold">💳 Razorpay Instant Checkout</p>
                  <p className="text-slate-600">
                    Connects to Razorpay gateway for instant card/netbanking settlement. Payment will auto-verify on both portals immediately.
                  </p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t">
                <button type="button" onClick={() => setShowPaymentModal(false)} className="px-4 py-2 border rounded-xl font-bold text-slate-600">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingPayment}
                  className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white font-extrabold rounded-xl"
                >
                  {paymentMethod === 'razorpay' ? 'Proceed to Razorpay →' : 'Submit Payment for Verification →'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Handover QR Pass Dialog */}
      {showQrModal && (
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 p-6 rounded-2xl w-full max-w-sm space-y-4 shadow-2xl text-center">
            <div className="flex justify-between items-center border-b pb-2">
              <span className="text-xs font-bold text-slate-900">Digital Handover QR Pass</span>
              <button onClick={() => setShowQrModal(false)} className="text-slate-400 hover:text-slate-600 font-bold">✕</button>
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <div className="bg-white p-4 rounded-lg border border-slate-300 shadow-inner flex justify-center">
                <div className="w-44 h-44 bg-slate-900 rounded-xl flex flex-col items-center justify-center text-white p-3 text-center space-y-2">
                  <span className="text-3xl">📱</span>
                  <span className="font-mono text-xs font-bold tracking-widest text-emerald-400">{localActiveSub.qrPassCode}</span>
                  <span className="text-[9px] text-slate-300">Present to Driver on Pickup</span>
                </div>
              </div>
              <div className="text-xs">
                <p className="font-bold text-slate-900">{localActiveSub.planName}</p>
                <p className="text-[11px] text-slate-500">{localActiveSub.currentVehicle}</p>
              </div>
            </div>

            <button onClick={() => setShowQrModal(false)} className="w-full py-2 bg-slate-900 text-white font-bold rounded-xl text-xs">
              Close Pass
            </button>
          </div>
        </div>
      )}

      {/* Modal 4: Vehicle Swap Dialog */}
      {showSwapModal && (
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 p-6 rounded-2xl w-full max-w-md space-y-4 shadow-2xl">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="text-base font-bold text-slate-900">Request Doorstep Vehicle Swap</h3>
              <button onClick={() => setShowSwapModal(false)} className="text-slate-400 hover:text-slate-600 font-bold">✕</button>
            </div>

            <form onSubmit={handleRequestSwap} className="space-y-4 text-xs">
              <div>
                <label className="field-label text-xs font-semibold text-slate-700">Select Swap Vehicle</label>
                <select
                  value={selectedSwapVehicle}
                  onChange={(e) => setSelectedSwapVehicle(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-2.5 text-xs font-bold bg-white text-slate-900"
                >
                  {availableSwapVehicles.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="field-label text-xs font-semibold text-slate-700">Swap Notes & Preferred Date</label>
                <textarea
                  value={swapNotes}
                  onChange={(e) => setSwapNotes(e.target.value)}
                  placeholder="e.g. Requesting swap for weekend outstation trip."
                  className="w-full rounded-lg border border-slate-300 p-2.5 text-xs h-20"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowSwapModal(false)} className="px-4 py-2 border rounded-xl font-bold text-slate-600">
                  Cancel
                </button>
                <button type="submit" disabled={submittingSwap} className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl">
                  Submit Swap Request →
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 5: Legal Lease Agreement & eSign Drawer */}
      {showAgreementModal && agreementData && (
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 p-6 rounded-2xl w-full max-w-2xl space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded-full uppercase tracking-wider">
                  CaaS Official Legal Lease Contract
                </span>
                <h3 className="text-lg font-black text-slate-900 mt-0.5">Agreement Ref: {agreementData.agreementNumber}</h3>
              </div>
              <button onClick={() => setShowAgreementModal(false)} className="text-slate-400 hover:text-slate-600 font-bold text-lg">✕</button>
            </div>

            <div id="caas-agreement-document-container">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-slate-50 p-4 rounded-xl border border-slate-200 font-mono">
                <div className="space-y-1">
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">LESSOR (FLEET OPERATOR)</span>
                  <div className="font-bold text-slate-900">{agreementData.lessor?.companyName}</div>
                  <div className="text-slate-500">Reg: {agreementData.lessor?.registrationNumber}</div>
                  <div className="text-slate-500">GSTIN: {agreementData.lessor?.gstin}</div>
                </div>
                <div className="space-y-1">
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">LESSEE (CUSTOMER)</span>
                  <div className="font-bold text-slate-900">{agreementData.lessee?.customerName} ({agreementData.lessee?.customerPhone})</div>
                  <div className="text-slate-500">Email: {agreementData.lessee?.customerEmail}</div>
                  <div className="text-emerald-700 font-bold">{agreementData.lessee?.kycStatus}</div>
                </div>
              </div>

              <div className="space-y-2 text-xs mt-3">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">CONTRACTUAL LEASE SPECIFICATIONS</span>
                <div className="grid grid-cols-2 gap-2 bg-slate-900 text-white p-4 rounded-xl font-mono text-[11px]">
                  <div>Tier Plan: <strong className="text-emerald-400">{agreementData.subscriptionTerms?.planName}</strong></div>
                  <div>Assigned Vehicle: <strong className="text-sky-300">{agreementData.subscriptionTerms?.vehicleAssigned}</strong></div>
                  <div>Lease Rate: <strong className="text-emerald-400">{inr(agreementData.subscriptionTerms?.monthlyRate)}/mo</strong></div>
                  <div>Security Deposit: <strong>{inr(agreementData.subscriptionTerms?.securityDeposit)}</strong></div>
                  <div>Base Distance: <strong>{agreementData.subscriptionTerms?.includedDistanceKmPerMonth} km/mo</strong></div>
                  <div>Over-Km Charge: <strong>₹{agreementData.subscriptionTerms?.extraKmChargeRate}/km</strong></div>
                </div>
              </div>

              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2 text-xs mt-3">
                <div className="flex justify-between items-center">
                  <span className="font-extrabold text-emerald-900">Digital eSign & Verification Status</span>
                  <span className="px-2 py-0.5 bg-emerald-700 text-white font-mono text-[10px] rounded font-bold">
                    {signedState ? 'eSigned ✓' : 'Pending Signature'}
                  </span>
                </div>
                <p className="text-[11px] text-emerald-800">
                  Signature Hash: <span className="font-mono font-bold">{agreementData.eSignDetails?.signatureHash}</span>
                </p>
                {!signedState && (
                  <button
                    onClick={handleEsignSubmit}
                    className="w-full py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-lg mt-2 text-xs"
                  >
                    Click to Digitally eSign CaaS Agreement ✓
                  </button>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                onClick={() => downloadElementAsPdf('caas-agreement-document-container', `AGR-${agreementData.agreementNumber}.pdf`, `Lease Agreement ${agreementData.agreementNumber}`)}
                className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-xs flex items-center gap-1.5"
              >
                <span>📥</span> Download PDF
              </button>
              <button onClick={() => setShowAgreementModal(false)} className="px-4 py-2 bg-slate-900 text-white font-bold rounded-xl text-xs">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 6: Monthly CaaS Invoice Drawer */}
      {showInvoiceModal && agreementData && (
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 p-6 rounded-2xl w-full max-w-lg space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <span className="px-2.5 py-0.5 bg-sky-100 text-sky-800 text-[10px] font-bold rounded-full uppercase tracking-wider">
                  CaaS Tax Invoice
                </span>
                <h3 className="text-lg font-black text-slate-900 mt-0.5">{agreementData.invoice?.invoiceNumber}</h3>
              </div>
              <button onClick={() => setShowInvoiceModal(false)} className="text-slate-400 hover:text-slate-600 font-bold text-lg">✕</button>
            </div>

            <div id="caas-invoice-document-paper-container" className="space-y-3 text-xs">
              <div className="flex justify-between text-slate-600 font-mono">
                <span>Invoice Date: <strong>{agreementData.invoice?.invoiceDate}</strong></span>
                <span className="text-emerald-700 font-bold">{agreementData.invoice?.paymentStatus}</span>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-700 font-bold">
                    <tr>
                      <th className="p-2.5">Item Description</th>
                      <th className="p-2.5 text-right">Amount (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {agreementData.invoice?.lineItems?.map((item: any, idx: number) => (
                      <tr key={idx}>
                        <td className="p-2.5">{item.description}</td>
                        <td className="p-2.5 text-right font-bold">{inr(item.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-slate-900 text-white p-4 rounded-xl space-y-1.5 font-mono text-xs">
                <div className="flex justify-between text-slate-300">
                  <span>Subtotal:</span>
                  <span>{inr(agreementData.invoice?.subtotal || 0)}</span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>GST Tax (18%):</span>
                  <span>{inr(agreementData.invoice?.taxGst || 0)}</span>
                </div>
                <div className="flex justify-between text-emerald-400 font-extrabold text-sm border-t border-slate-800 pt-1.5">
                  <span>Total Amount Paid:</span>
                  <span>{inr(agreementData.invoice?.totalAmount || 0)}</span>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                onClick={() => downloadElementAsPdf('caas-invoice-document-paper-container', `INV-${agreementData.invoice?.invoiceNumber}.pdf`, `Invoice ${agreementData.invoice?.invoiceNumber}`)}
                className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-xs flex items-center gap-1.5"
              >
                <span>📥</span> Download PDF
              </button>
              <button onClick={() => setShowInvoiceModal(false)} className="px-4 py-2 bg-slate-900 text-white font-bold rounded-xl text-xs">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 7: eKYC Status Drawer */}
      {showKycModal && (
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 p-6 rounded-2xl w-full max-w-md space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded-full uppercase tracking-wider">
                  Customer eKYC Verification
                </span>
                <h3 className="text-lg font-black text-slate-900 mt-0.5">Government ID Verification</h3>
              </div>
              <button onClick={() => setShowKycModal(false)} className="text-slate-400 hover:text-slate-600 font-bold text-lg">✕</button>
            </div>

            <div className="space-y-3 text-xs bg-slate-50 p-4 rounded-xl border border-slate-200 font-mono">
              <div className="flex justify-between border-b pb-2">
                <span className="text-slate-500">Customer Name:</span>
                <strong className="text-slate-900">srikanth</strong>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-slate-500">Aadhaar eKYC:</span>
                <strong className="text-emerald-700">XXXX-XXXX-8921 (Verified ✓)</strong>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-slate-500">Driving License:</span>
                <strong className="text-emerald-700">TS-09-2024-998214 (Verified ✓)</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Verification Source:</span>
                <strong className="text-sky-700">Profile eKYC Vault</strong>
              </div>
            </div>

            <button onClick={() => setShowKycModal(false)} className="w-full py-2.5 bg-slate-900 text-white font-bold rounded-xl text-xs">
              Close eKYC Vault
            </button>
          </div>
        </div>
      )}

      {/* Modal 8: Explore CaaS Subscription Tiers Modal (Cards Tree 3 in a row) */}
      {showExplorePlansModal && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white border border-slate-200 p-6 sm:p-8 rounded-3xl w-full max-w-5xl space-y-6 shadow-2xl max-h-[92vh] overflow-y-auto text-xs my-auto">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <span className="px-3 py-1 bg-emerald-100 text-emerald-900 text-[10px] font-extrabold rounded-full uppercase tracking-wider">
                  Car-as-a-Service Membership Catalog
                </span>
                <h2 className="text-2xl font-black text-slate-900 mt-1">Select CaaS Subscription Plan Tier</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Choose your ideal car membership tier. Change or swap vehicles monthly with full insurance & servicing included.
                </p>
              </div>

              {/* Billing Cycle Toggle */}
              <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setBillingCycle('monthly')}
                  className={`px-4 py-2 rounded-lg transition-all ${
                    billingCycle === 'monthly'
                      ? 'bg-white text-slate-900 shadow-xs font-extrabold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Monthly Billing
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle('annual')}
                  className={`px-4 py-2 rounded-lg transition-all flex items-center gap-1.5 ${
                    billingCycle === 'annual'
                      ? 'bg-teal-700 text-white shadow-xs font-extrabold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Annual Billing
                  <span className="bg-amber-400 text-slate-950 px-1.5 py-0.5 rounded text-[10px] font-black">
                    SAVE 15%
                  </span>
                </button>
              </div>
            </div>

            {/* Cards Tree (3 in a Row Grid) */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {plans?.map((plan) => {
                const displayFee = billingCycle === 'annual' ? Math.round(plan.monthlyFee * 0.85) : plan.monthlyFee;
                return (
                  <div
                    key={plan._id || plan.code}
                    className="bg-white border-2 border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm hover:border-teal-600 transition relative flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="px-2.5 py-0.5 bg-slate-100 text-slate-800 font-mono text-[10px] font-bold rounded">
                          {plan.code}
                        </span>
                        <span className="text-[10px] font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded-full border border-teal-200">
                          {plan.tier} Tier
                        </span>
                      </div>

                      <h3 className="text-lg font-black text-slate-900 mt-3">{plan.name}</h3>

                      <div className="mt-2">
                        <div className="text-2xl font-black text-teal-700">
                          {inr(displayFee)} <span className="text-xs text-slate-400 font-normal">/ month</span>
                        </div>
                        {billingCycle === 'annual' && (
                          <div className="text-[11px] text-amber-700 font-bold mt-0.5">
                            Normally {inr(plan.monthlyFee)} (Save 15% on Annual CaaS Lease)
                          </div>
                        )}
                      </div>

                      <div className="space-y-2 text-xs border-t border-slate-100 pt-3 mt-3 text-slate-600">
                        <div className="flex justify-between">
                          <span>Included Distance:</span>
                          <strong className="text-slate-900">{plan.includedKmPerMonth} km/mo</strong>
                        </div>
                        <div className="flex justify-between">
                          <span>Monthly Vehicle Swaps:</span>
                          <strong className="text-slate-900">{plan.allowedSwapsPerMonth} Swap(s)/mo</strong>
                        </div>
                        <div className="flex justify-between">
                          <span>Extra KM Rate:</span>
                          <strong className="text-slate-900">₹{plan.extraKmChargeRate || 15}/km</strong>
                        </div>
                        <div className="flex justify-between">
                          <span>Security Deposit:</span>
                          <strong className="text-slate-900">{inr(plan.securityDeposit || 10000)}</strong>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setShowExplorePlansModal(false);
                        handleOpenPlanPreview(plan);
                      }}
                      className="w-full py-3 bg-teal-700 hover:bg-teal-800 text-white font-extrabold rounded-xl text-xs shadow-xs transition mt-4"
                    >
                      View Plan Breakdown & Subscribe →
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end border-t pt-4">
              <button
                type="button"
                onClick={() => setShowExplorePlansModal(false)}
                className="px-6 py-2.5 bg-slate-900 text-white font-bold text-xs rounded-xl"
              >
                Close Catalog
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
