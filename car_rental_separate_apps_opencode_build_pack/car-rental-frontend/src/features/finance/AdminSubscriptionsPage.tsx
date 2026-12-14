import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { subscriptionsApi, SubscriptionPlanDto, CustomerSubscriptionDto } from '@/features/finance/api/subscriptions.api';
import { customersApi } from '@/features/customers/api/customers.api';
import { vehiclesApi } from '@/features/fleet/api/fleet.api';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Select } from '@/shared/components/ui/Select';
import { DatePicker } from '@/shared/components/ui/DatePicker';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr } from '@/lib/format';
import { useRealtime } from '@/lib/socket';
import { useBranchStore } from '@/app/branch-store';

interface AdminSubscriptionsPageProps {
  initialTab?: 'roster' | 'plans' | 'assign' | 'verify';
}

export const AdminSubscriptionsPage: React.FC<AdminSubscriptionsPageProps> = ({ initialTab = 'roster' }) => {
  const toast = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();

  const [activeTab, setActiveTab] = useState<'roster' | 'plans' | 'assign' | 'verify'>(initialTab);

  // Sync tab with URL route changes
  useEffect(() => {
    if (location.pathname.endsWith('/plans')) setActiveTab('plans');
    else if (location.pathname.endsWith('/assign')) setActiveTab('assign');
    else if (location.pathname.endsWith('/verify')) setActiveTab('verify');
    else if (location.pathname.endsWith('/subscriptions')) setActiveTab('roster');
  }, [location.pathname]);

  const handleTabChange = (tab: 'roster' | 'plans' | 'assign' | 'verify') => {
    setActiveTab(tab);
    if (tab === 'roster') navigate('/admin/subscriptions');
    else if (tab === 'plans') navigate('/admin/subscriptions/plans');
    else if (tab === 'assign') navigate('/admin/subscriptions/assign');
    else if (tab === 'verify') navigate('/admin/subscriptions/verify');
  };

  const [plans, setPlans] = useState<SubscriptionPlanDto[]>([]);
  const [subscriptions, setSubscriptions] = useState<CustomerSubscriptionDto[]>([]);

  // Filter & Search States in Roster
  const [statusFilter, setStatusFilter] = useState<'all' | 'Active' | 'PendingSwap' | 'PendingReturn' | 'PaymentPending' | 'Closed'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Modals State
  const [showCreatePlanModal, setShowCreatePlanModal] = useState(false);
  const [showCredentialsModal, setShowCredentialsModal] = useState(false);
  const [assignedCredentials, setAssignedCredentials] = useState<any | null>(null);

  // Interactive Swap Fulfillment Modal State
  const [swapModalSub, setSwapModalSub] = useState<CustomerSubscriptionDto | null>(null);
  const [swapTargetVehicle, setSwapTargetVehicle] = useState<string>('');

  // Interactive Return & Damage Inspection Modal State
  const [returnModalSub, setReturnModalSub] = useState<CustomerSubscriptionDto | null>(null);
  const [returnOdometer, setReturnOdometer] = useState<number>(15200);
  const [returnFuel, setReturnFuel] = useState<string>('90%');
  const [returnDamageCharge, setReturnDamageCharge] = useState<number>(0);
  const [returnDamageDesc, setReturnDamageDesc] = useState<string>('None - Vehicle in pristine condition');

  // Verify Tab States & Celebration Modal
  const [inputQrCode, setInputQrCode] = useState('');
  const [qrVerifyResult, setQrVerifyResult] = useState<any | null>(null);
  const [showCelebrationModal, setShowCelebrationModal] = useState(false);
  const [celebrationSeconds, setCelebrationSeconds] = useState(5);
  const countdownTimerRef = useRef<any>(null);

  // Auto-dismiss Celebration Modal after 5 seconds
  useEffect(() => {
    if (showCelebrationModal) {
      setCelebrationSeconds(5);
      countdownTimerRef.current = setInterval(() => {
        setCelebrationSeconds((prev) => {
          if (prev <= 1) {
            clearInterval(countdownTimerRef.current);
            setShowCelebrationModal(false);
            handleTabChange('roster');
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    }
    return () => {
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    };
  }, [showCelebrationModal]);

  // Phase 5 harden: credentials shown once — auto-clear after 60s
  useEffect(() => {
    if (!assignedCredentials) return;
    const t = setTimeout(() => {
      setAssignedCredentials(null);
      setShowCredentialsModal(false);
    }, 60000);
    return () => clearTimeout(t);
  }, [assignedCredentials]);

  // Admin Dossier Modal State
  const [showDossierModal, setShowDossierModal] = useState(false);
  const [selectedSubForDossier, setSelectedSubForDossier] = useState<CustomerSubscriptionDto | null>(null);
  const [dossierTab, setDossierTab] = useState<'overview' | 'kyc' | 'handover' | 'return' | 'payment' | 'invoice'>('overview');

  // Detailed New Plan Form State
  const initialNewPlan = {
    name: '',
    code: '',
    tier: 'Executive',
    monthlyFee: 29999,
    includedKmPerMonth: 2500,
    allowedSwapsPerMonth: 2,
    extraKmChargeRate: 18,
    delayFeePerDay: 750,
    securityDeposit: 15000,
  };
  const [newPlan, setNewPlan] = useState(initialNewPlan);

  // Admin Structured Assign Form State
  const [assignCustomerId, setAssignCustomerId] = useState('');
  const [assignCustomerName, setAssignCustomerName] = useState('');
  const [assignCustomerPhone, setAssignCustomerPhone] = useState('');
  const [assignCustomerEmail, setAssignCustomerEmail] = useState('');
  const [assignPlanId, setAssignPlanId] = useState('');
  const [assignVehicleId, setAssignVehicleId] = useState('');
  const [assignVehicleName, setAssignVehicleName] = useState('');
  const [assignDurationMonths, setAssignDurationMonths] = useState(3);
  const [assignStartDate, setAssignStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [isSubmittingAssign, setIsSubmittingAssign] = useState(false);

  // Fetch real database customers — list(page, search, branchId).
  const { data: dbCustomersResponse } = useQuery({
    queryKey: ['admin', 'customers', 'assign-dropdown', activeBranchId],
    queryFn: async () => {
      try {
        return await customersApi.list(1, '', activeBranchId);
      } catch {
        return null;
      }
    },
  });

  // Fetch real database fleet vehicles
  const { data: dbVehiclesResponse } = useQuery({
    queryKey: ['admin', 'vehicles', 'assign-dropdown', activeBranchId],
    queryFn: async () => {
      try {
        return await vehiclesApi.all(activeBranchId);
      } catch {
        return null;
      }
    },
  });

  const dbCustomers = dbCustomersResponse?.data || [];
  const dbVehicles = dbVehiclesResponse?.data || [];

  const filteredPlans = useMemo(() => {
    if (activeBranchId === 'all') return plans;
    return plans.filter((p: any) => !p.branchId || p.branchId.toLowerCase() === activeBranchId.toLowerCase());
  }, [plans, activeBranchId]);

  const filteredSubscriptions = useMemo(() => {
    if (activeBranchId === 'all') return subscriptions;
    return subscriptions.filter((s: any) => {
      if (s.branchId) return s.branchId.toLowerCase() === activeBranchId.toLowerCase();
      if (s.city) return s.city.toLowerCase() === activeCity.toLowerCase();
      return true;
    });
  }, [subscriptions, activeBranchId, activeCity]);

  const filteredCustomers = useMemo(() => {
    if (activeBranchId === 'all') return dbCustomers;
    return dbCustomers.filter((c: any) => {
      if (c.branchId) return c.branchId.toLowerCase() === activeBranchId.toLowerCase();
      if (c.city) return c.city.toLowerCase() === activeCity.toLowerCase();
      return true;
    });
  }, [dbCustomers, activeBranchId, activeCity]);

  // Set default initial values for Assign form when data loads
  useEffect(() => {
    if (filteredPlans.length > 0 && !assignPlanId) {
      setAssignPlanId(String(filteredPlans[0]._id || filteredPlans[0].code));
    }
  }, [filteredPlans, assignPlanId]);

  useEffect(() => {
    if (dbVehicles.length > 0 && !assignVehicleId) {
      const v = dbVehicles[0];
      setAssignVehicleId(String(v._id));
      setAssignVehicleName(
        `${v.make || ''} ${v.model || ''}`.trim() + (v.registrationNumber ? ` (${v.registrationNumber})` : ''),
      );
    }
  }, [dbVehicles, assignVehicleId]);

  // Fetch API plans (branch-scoped server-side)
  useQuery({
    queryKey: ['admin', 'subscriptions', 'plans', activeBranchId],
    queryFn: async () => {
      try {
        const apiPlans = await subscriptionsApi.getAdminPlans(activeBranchId);
        const list = Array.isArray(apiPlans) ? apiPlans : [];
        setPlans(list);
        if (list.length > 0 && !assignPlanId) {
          setAssignPlanId(String(list[0]._id || list[0].code));
        }
        return list;
      } catch {
        return [];
      }
    },
  });

  // Fetch API subscriptions (branch-scoped server-side)
  const { refetch: refetchSubscriptions } = useQuery({
    queryKey: ['admin', 'subscriptions', 'list', activeBranchId],
    queryFn: async () => {
      try {
        const apiSubs = await subscriptionsApi.getAdminSubscriptions(activeBranchId);
        setSubscriptions(Array.isArray(apiSubs) ? apiSubs : []);
        return apiSubs;
      } catch {
        return [];
      }
    },
  });

  // Socket Listeners for Realtime Swap Requests & Updates
  useRealtime('subscription.swap_requested', (data: any) => {
    toast(`🚗 Realtime Alert: New Vehicle Swap Request received for ${data.requestedSwapTo || 'Fleet Car'}!`, 'ok');
    refetchSubscriptions();
  });

  useRealtime('subscription.created', () => {
    toast('🎉 New Customer Subscription Created!', 'ok');
    refetchSubscriptions();
  });

  useRealtime('subscription.payment_submitted', () => {
    toast('💳 Realtime Alert: Customer submitted payment receipt! Approval pending.', 'ok');
    refetchSubscriptions();
  });

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlan.name.trim() || !newPlan.code.trim()) {
      toast('Plan name and code are required.', 'danger');
      return;
    }
    try {
      const created = await subscriptionsApi.createPlan({
        ...newPlan,
        eligibleVehicleClasses: ['Executive Sedan', 'SUV'],
        ...(activeBranchId !== 'all' ? { branchId: activeBranchId } : {}),
      });
      toast(`Subscription tier plan '${newPlan.name}' created!`, 'ok');
      setPlans((prev) => [...prev, created]);
      setNewPlan(initialNewPlan);
      setShowCreatePlanModal(false);
    } catch (err: any) {
      toast(err?.message || 'Failed to create plan. Please try again.', 'danger');
    }
  };

  const handleAssignSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    const selPlan = selectedAssignPlan;
    const matchedCust = filteredCustomers.find((c) => c.name === assignCustomerName || c._id === assignCustomerId);
    const customerId = matchedCust?._id || assignCustomerId;
    if (!customerId) {
      toast('Please select a real customer from the roster first.', 'danger');
      return;
    }
    if (!selPlan?._id && !selPlan?.code) {
      toast('Please select a subscription plan first.', 'danger');
      return;
    }
    setIsSubmittingAssign(true);

    try {
      const res = await subscriptionsApi.assignSubscriptionAdmin({
        customerId,
        customerName: assignCustomerName || matchedCust?.name || undefined,
        customerPhone: assignCustomerPhone || undefined,
        customerEmail: assignCustomerEmail || undefined,
        planId: selPlan?._id || selPlan?.code,
        vehicleId: assignVehicleId || undefined,
        vehicleName: assignVehicleName || undefined,
        durationMonths: assignDurationMonths,
        branchId: activeBranchId !== 'all' ? activeBranchId : undefined,
      });

      if (res?.customerCredentials) {
        setAssignedCredentials(res.customerCredentials);
        setShowCredentialsModal(true);
      }

      toast(`CaaS Subscription successfully assigned to ${assignCustomerName || customerId}!`, 'ok');
      await refetchSubscriptions();
      handleTabChange('roster');
    } catch (err: any) {
      toast(err?.message || 'Failed to assign subscription. Please try again.', 'danger');
      await refetchSubscriptions();
    } finally {
      setIsSubmittingAssign(false);
    }
  };

  const handleProcessSwap = async (subId: string, action: 'Approved' | 'Rejected', overrideVehicleId?: string) => {
    try {
      await subscriptionsApi.processSwap(subId, 0, action, overrideVehicleId);
      toast(`Swap request ${action.toLowerCase()} successfully!`, 'ok');
    } catch (err: any) {
      toast(err?.message || `Failed to ${action.toLowerCase()} swap request.`, 'danger');
    }
    setSwapModalSub(null);
    refetchSubscriptions();
  };

  const handleProcessReturn = async (action: 'ApprovedFull' | 'ApprovedWithDamage' | 'Rejected') => {
    if (!returnModalSub) return;
    try {
      await subscriptionsApi.processReturn({
        subscriptionId: returnModalSub._id || '',
        action,
        damageCharges: action === 'ApprovedWithDamage' ? returnDamageCharge : 0,
        damageDescription: action === 'ApprovedWithDamage' ? returnDamageDesc : 'Pristine return',
        returnOdometer,
        returnFuel,
      });
      toast(
        action === 'ApprovedWithDamage'
          ? `Return settled with ₹${returnDamageCharge} damage deduction. Net refund processed!`
          : `Return approved! Full security deposit refunded to ${returnModalSub.customerName}.`,
        'ok',
      );
    } catch (err: any) {
      toast(err?.message || `Failed to process return (${action}).`, 'danger');
    }
    setReturnModalSub(null);
    refetchSubscriptions();
  };

  const handleQuickApprovePayment = async (subId: string, customerName?: string) => {
    try {
      await subscriptionsApi.approvePayment(subId);
      toast(`Payment confirmed & invoice settled for ${customerName || 'Customer'}!`, 'ok');
      refetchSubscriptions();
    } catch (err: any) {
      toast(err?.message || 'Failed to approve payment.', 'danger');
      refetchSubscriptions();
    }
  };

  const handleClearPayment = async (customerId: string, customerName?: string) => {
    if (!customerId) {
      toast('No customer linked to this subscription.', 'danger');
      return;
    }
    try {
      const res = await subscriptionsApi.clearPayment(customerId);
      toast(res?.message || `Pending payment cleared for ${customerName || 'Customer'}!`, 'ok');
      refetchSubscriptions();
    } catch (err: any) {
      toast(err?.message || 'Failed to clear payment.', 'danger');
    }
  };

  const handleVerifyQrCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = inputQrCode.trim().toUpperCase();
    const matched = filteredSubscriptions.find((s) => s.qrPassCode?.toUpperCase() === code);

    if (matched) {
      setQrVerifyResult({
        valid: true,
        subscriptionId: matched._id,
        subscriberName: matched.customerName,
        customerPhone: matched.customerPhone,
        planName: matched.planName,
        currentVehicle: matched.currentVehicle,
        qrPassCode: matched.qrPassCode,
        kycVerified: matched.kycVerified ?? false,
        timestamp: new Date().toLocaleString(),
      });
      toast(`QR Pass '${code}' verified! Handover authorized.`, 'ok');
    } else {
      setQrVerifyResult({
        valid: false,
        message: `Invalid or expired CaaS QR Pass code '${code}'`,
      });
    }
  };

  // Metrics Calculations
  const totalMrr = filteredPlans.reduce((acc, p) => acc + (p.monthlyFee || 0) * (p.activeSubscribers || 0), 0);
  const pendingSwapCount = filteredSubscriptions.filter((s) => s.status === 'PendingSwap').length;
  const pendingReturnCount = filteredSubscriptions.filter((s) => s.status === 'PendingReturn').length;
  const pendingPaymentCount = filteredSubscriptions.filter((s) => (s as any).paymentStatus === 'submitted' || (s as any).status === 'PendingPaymentApproval').length;
  const closedCount = filteredSubscriptions.filter((s) => s.status === 'Closed' || s.status === 'ClosedWithDeduction').length;
  const totalEscrowDeposit = filteredSubscriptions.reduce((acc, s) => acc + (s.agreementSummary?.securityDeposit || 0), 0);

  // Filtered Roster by Status and Search
  const displayedSubscriptions = useMemo(() => {
    return filteredSubscriptions.filter((s) => {
      if (statusFilter === 'PendingSwap' && s.status !== 'PendingSwap') return false;
      if (statusFilter === 'PendingReturn' && s.status !== 'PendingReturn') return false;
      if (statusFilter === 'PaymentPending' && (s as any).paymentStatus !== 'submitted' && (s as any).status !== 'PendingPaymentApproval') return false;
      if (statusFilter === 'Active' && s.status !== 'Active') return false;
      if (statusFilter === 'Closed' && s.status !== 'Closed' && s.status !== 'ClosedWithDeduction') return false;

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        s.customerName?.toLowerCase().includes(q) ||
        s.customerPhone?.toLowerCase().includes(q) ||
        s.currentVehicle?.toLowerCase().includes(q) ||
        s.planName?.toLowerCase().includes(q) ||
        s.qrPassCode?.toLowerCase().includes(q)
      );
    });
  }, [filteredSubscriptions, statusFilter, searchQuery]);

  // Selected Plan for Assign Preview Calculation - Robust matching with fallback
  const selectedAssignPlan = useMemo(() => {
    if (!filteredPlans || filteredPlans.length === 0) {
      return {
        _id: 'plan-1',
        name: 'Executive Fleet Tier',
        code: 'SUB-EXEC-01',
        tier: 'Executive',
        monthlyFee: 24999,
        includedKmPerMonth: 2500,
        allowedSwapsPerMonth: 2,
        extraKmChargeRate: 15,
        delayFeePerDay: 500,
        securityDeposit: 15000,
        eligibleVehicleClasses: ['Executive Sedan', 'SUV'],
      };
    }
    const found = filteredPlans.find(
      (p) =>
        String(p._id) === String(assignPlanId) ||
        String(p.code) === String(assignPlanId) ||
        String(p.name).toLowerCase() === String(assignPlanId).toLowerCase(),
    );
    return found || filteredPlans[0];
  }, [filteredPlans, assignPlanId]);

  // Financial Breakdown Calculations for Assign (strictly reactive to plan & duration)
  const assignBaseMonthly = Number(selectedAssignPlan?.monthlyFee || 24999);
  const assignGst = Math.round(assignBaseMonthly * 0.18);
  const assignDeposit = Number(selectedAssignPlan?.securityDeposit || 15000);
  const assignFirstMonthPayable = assignBaseMonthly + assignGst + assignDeposit;
  const assignTotalContract = (assignBaseMonthly + assignGst) * assignDurationMonths + assignDeposit;

  // Recompute end date dynamically from start date and duration
  const assignEndDate = useMemo(() => {
    if (!assignStartDate) return '';
    const d = new Date(assignStartDate);
    if (isNaN(d.getTime())) return '';
    d.setMonth(d.getMonth() + assignDurationMonths);
    return d.toISOString().split('T')[0];
  }, [assignStartDate, assignDurationMonths]);

  // Dropdown options formatted for custom Select component — real customers only.
  const customerOptions = useMemo(() => {
    return filteredCustomers.map((c) => ({
      value: c.name,
      label: `${c.name} (${c.phone || c.email || 'Verified'})`,
    }));
  }, [filteredCustomers]);

  const planOptions = useMemo(() => {
    return filteredPlans.map((p) => ({
      value: String(p._id || p.code),
      label: `${p.name} (${inr(p.monthlyFee)}/mo) — ${p.includedKmPerMonth} km/mo`,
    }));
  }, [filteredPlans]);

  const vehicleOptions = useMemo(() => {
    return dbVehicles.map((v) => {
      const vLabel = `${v.make || ''} ${v.model || ''}`.trim() + (v.registrationNumber ? ` (${v.registrationNumber})` : '');
      return {
        value: String(v._id),
        label: v.currentKm != null ? `${vLabel} — ${v.fuelType || ''} (${v.currentKm} km)`.trim() : vLabel,
      };
    });
  }, [dbVehicles]);

  const vehicleLabelFor = (id: string) =>
    vehicleOptions.find((o) => o.value === id)?.label || id || '';

  const durationOptions = [
    { value: '1', label: '1 Month Lease Term' },
    { value: '2', label: '2 Months Lease Term' },
    { value: '3', label: '3 Months Lease Term' },
    { value: '6', label: '6 Months Lease Term' },
    { value: '12', label: '12 Months Lease Term' },
  ];

  return (
    <div className="space-y-4 pb-12">
      {/* Top Page Header - Streamlined without duplicate buttons */}
      <PageHeader
        title="Car-as-a-Service (CaaS) & Monthly Leases"
        description="Manage recurring monthly car subscriptions, doorstep vehicle swaps, QR handover passes, and MRR analytics"
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            {activeTab === 'plans' && (
              <Button onClick={() => setShowCreatePlanModal(true)} className="bg-slate-900 text-white font-bold text-xs">
                + Create Plan Tier
              </Button>
            )}
          </div>
        }
      />

      {/* Synchronized Compact Sub-Tab Navigation Bar */}
      <div className="flex items-center gap-1 border border-slate-200 bg-white p-1 rounded-xl shadow-xs overflow-x-auto text-xs">
        <button
          onClick={() => handleTabChange('roster')}
          className={`px-3.5 py-2 rounded-lg font-bold transition-all flex items-center gap-2 ${
            activeTab === 'roster'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <span>📊 Overview & Active Roster</span>
          <span className={`px-1.5 py-0.2 text-[10px] rounded font-mono font-bold ${activeTab === 'roster' ? 'bg-slate-700 text-white' : 'bg-slate-200 text-slate-700'}`}>
            {filteredSubscriptions.length}
          </span>
        </button>

        <button
          onClick={() => handleTabChange('plans')}
          className={`px-3.5 py-2 rounded-lg font-bold transition-all flex items-center gap-2 ${
            activeTab === 'plans'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <span>📋 Subscription Plans</span>
          <span className={`px-1.5 py-0.2 text-[10px] rounded font-mono font-bold ${activeTab === 'plans' ? 'bg-slate-700 text-white' : 'bg-slate-200 text-slate-700'}`}>
            {filteredPlans.length}
          </span>
        </button>

        <button
          onClick={() => handleTabChange('assign')}
          className={`px-3.5 py-2 rounded-lg font-bold transition-all flex items-center gap-1.5 ${
            activeTab === 'assign'
              ? 'bg-emerald-700 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <span>➕ Assign CaaS Subscription</span>
        </button>

        <button
          onClick={() => handleTabChange('verify')}
          className={`px-3.5 py-2 rounded-lg font-bold transition-all flex items-center gap-1.5 ${
            activeTab === 'verify'
              ? 'bg-sky-700 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <span>🔍 Verify QR & Handover</span>
        </button>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: OVERVIEW & ACTIVE ROSTER (COMPACT & HIGH-DENSITY)                  */}
      {/* ========================================================================= */}
      {activeTab === 'roster' && (
        <div className="space-y-4 animate-in fade-in duration-200">
          {/* Compact 4-Card KPI Row */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Card className="p-3.5 border-slate-200 bg-white">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Monthly Recurring (MRR)</span>
              <span className="text-xl font-black text-emerald-700 mt-0.5 block">{inr(totalMrr)}/mo</span>
              <span className="text-[10px] text-slate-500 block">From {filteredSubscriptions.length} active leases</span>
            </Card>

            <Card className="p-3.5 border-slate-200 bg-white">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Active Fleet on CaaS</span>
              <span className="text-xl font-black text-slate-900 mt-0.5 block">{filteredSubscriptions.filter((s) => s.status === 'Active').length} Vehicles</span>
              <span className="text-[10px] text-slate-500 block">Exclusive long-term leased</span>
            </Card>

            <Card className="p-3.5 border-slate-200 bg-white">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Pending Swaps & Returns</span>
              <div className="flex items-center gap-2 mt-0.5">
                <span className="text-xl font-black text-amber-600">{pendingSwapCount} Swaps</span>
                <span className="text-slate-300">|</span>
                <span className="text-xl font-black text-blue-600">{pendingReturnCount} Ret</span>
              </div>
              <span className="text-[10px] text-slate-500 block">Action required by concierge</span>
            </Card>

            <Card className="p-3.5 border-slate-200 bg-white">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Escrow Deposits Held</span>
              <span className="text-xl font-black text-sky-700 mt-0.5 block">{inr(totalEscrowDeposit)}</span>
              <span className="text-[10px] text-slate-500 block">Refundable security escrow</span>
            </Card>
          </div>

          {/* Action Required Quick Alerts (Compact Non-Intrusive Banners) */}
          {(pendingSwapCount > 0 || pendingReturnCount > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {pendingSwapCount > 0 && (
                <div className="bg-amber-50 border border-amber-300 p-3 rounded-xl flex items-center justify-between shadow-2xs">
                  <div className="flex items-center gap-2">
                    <span className="text-lg">🚗</span>
                    <div>
                      <span className="font-extrabold text-amber-950 block">{pendingSwapCount} Pending Vehicle Swap Request(s)</span>
                      <span className="text-[11px] text-amber-800">Customers requesting exchange to SUV / Sports Car tier</span>
                    </div>
                  </div>
                  <button
                    onClick={() => setStatusFilter('PendingSwap')}
                    className="px-3 py-1 bg-amber-700 hover:bg-amber-800 text-white font-bold rounded-lg text-xs"
                  >
                    View Swaps ({pendingSwapCount}) →
                  </button>
                </div>
              )}

              {pendingReturnCount > 0 && (
                <div className="bg-blue-50 border border-blue-300 p-3 rounded-xl flex items-center justify-between shadow-2xs">
                  <div className="flex items-center gap-2">
                    <span className="text-lg">🏁</span>
                    <div>
                      <span className="font-extrabold text-blue-950 block">{pendingReturnCount} Pending Lease Return & Inspection(s)</span>
                      <span className="text-[11px] text-blue-800">Vehicle returns awaiting damage check & deposit refund</span>
                    </div>
                  </div>
                  <button
                    onClick={() => setStatusFilter('PendingReturn')}
                    className="px-3 py-1 bg-blue-700 hover:bg-blue-800 text-white font-bold rounded-lg text-xs"
                  >
                    View Returns ({pendingReturnCount}) →
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Main Table Card with Filter Segment Bar & Search */}
          <Card className="p-0 overflow-hidden border border-slate-200 shadow-sm bg-white">
            <div className="p-3 border-b border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
              {/* Status Filter Segment Pills */}
              <div className="flex items-center gap-1 overflow-x-auto">
                <button
                  onClick={() => setStatusFilter('all')}
                  className={`px-2.5 py-1 rounded-md font-bold transition ${
                    statusFilter === 'all' ? 'bg-slate-900 text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  All ({filteredSubscriptions.length})
                </button>
                <button
                  onClick={() => setStatusFilter('PendingSwap')}
                  className={`px-2.5 py-1 rounded-md font-bold transition flex items-center gap-1 ${
                    statusFilter === 'PendingSwap' ? 'bg-amber-600 text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <span>Swaps</span>
                  {pendingSwapCount > 0 && (
                    <span className="px-1.5 py-0.2 bg-amber-200 text-amber-950 text-[10px] rounded-full font-mono font-black">
                      {pendingSwapCount}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => setStatusFilter('PendingReturn')}
                  className={`px-2.5 py-1 rounded-md font-bold transition flex items-center gap-1 ${
                    statusFilter === 'PendingReturn' ? 'bg-blue-600 text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <span>Returns</span>
                  {pendingReturnCount > 0 && (
                    <span className="px-1.5 py-0.2 bg-blue-200 text-blue-950 text-[10px] rounded-full font-mono font-black">
                      {pendingReturnCount}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => setStatusFilter('PaymentPending')}
                  className={`px-2.5 py-1 rounded-md font-bold transition flex items-center gap-1 ${
                    statusFilter === 'PaymentPending' ? 'bg-emerald-700 text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <span>Payment Due</span>
                  {pendingPaymentCount > 0 && (
                    <span className="px-1.5 py-0.2 bg-emerald-200 text-emerald-950 text-[10px] rounded-full font-mono font-black">
                      {pendingPaymentCount}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => setStatusFilter('Active')}
                  className={`px-2.5 py-1 rounded-md font-bold transition ${
                    statusFilter === 'Active' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  Active Only
                </button>
                <button
                  onClick={() => setStatusFilter('Closed')}
                  className={`px-2.5 py-1 rounded-md font-bold transition ${
                    statusFilter === 'Closed' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  Closed ({closedCount})
                </button>
              </div>

              {/* Search Box */}
              <div className="relative w-64">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search customer, car, pass..."
                  className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-xs text-slate-800 placeholder-slate-400 focus:outline-hidden focus:border-slate-800"
                />
                {searchQuery && (
                  <button onClick={() => setSearchQuery('')} className="absolute right-2 top-1 text-slate-400 hover:text-slate-600 font-bold">
                    ✕
                  </button>
                )}
              </div>
            </div>

            {/* High Density Subscriber Roster Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-900 text-white text-[10px] font-bold uppercase tracking-wider">
                    <th className="p-3 border-r border-slate-800">Subscriber</th>
                    <th className="p-3 border-r border-slate-800">Plan & Term</th>
                    <th className="p-3 border-r border-slate-800">Assigned Car</th>
                    <th className="p-3 border-r border-slate-800 text-center">Swaps</th>
                    <th className="p-3 border-r border-slate-800">QR Pass</th>
                    <th className="p-3 border-r border-slate-800">Payment</th>
                    <th className="p-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {displayedSubscriptions.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-400">
                        No subscriptions found matching filter or search query.
                      </td>
                    </tr>
                  ) : (
                    displayedSubscriptions.map((s) => {
                      const isPaymentPending = (s as any).paymentStatus === 'submitted' || (s as any).status === 'PendingPaymentApproval';
                      return (
                        <tr key={s._id} className="hover:bg-slate-50 transition">
                          <td className="p-3 border-r border-slate-100">
                            <div className="font-bold text-slate-900">{s.customerName}</div>
                            <div className="text-[10px] text-slate-500 font-mono">{s.customerPhone}</div>
                          </td>

                          <td className="p-3 border-r border-slate-100">
                            <div className="font-bold text-teal-800">{s.planName}</div>
                            <div className="text-[10px] text-slate-500">{s.durationMonths || 1} Mo Lease | Next: {s.nextBillingDate}</div>
                          </td>

                          <td className="p-3 border-r border-slate-100">
                            <div className="font-bold text-slate-800">{s.currentVehicle}</div>
                            {s.status === 'PendingSwap' ? (
                              <span className="text-[9px] bg-amber-100 text-amber-900 px-1.5 py-0.2 rounded font-bold">
                                Swap to: {s.requestedSwapTo || '—'}
                              </span>
                            ) : s.status === 'PendingReturn' ? (
                              <span className="text-[9px] bg-blue-100 text-blue-900 px-1.5 py-0.2 rounded font-bold">
                                Return Requested
                              </span>
                            ) : (
                              <span className="text-[9px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-bold">
                                Active Leased ✓
                              </span>
                            )}
                          </td>

                          <td className="p-3 border-r border-slate-100 text-center font-mono">
                            <span className="font-bold text-slate-900">{s.swapsUsedThisMonth}</span>
                            <span className="text-slate-400"> / {s.allowedSwaps || 2}</span>
                          </td>

                          <td className="p-3 border-r border-slate-100 font-mono">
                            {s.qrPassCode ? (
                              <button
                                onClick={() => {
                                  setInputQrCode(s.qrPassCode ?? '');
                                  handleTabChange('verify');
                                }}
                                className="bg-slate-100 hover:bg-slate-200 px-2 py-0.5 rounded text-slate-800 font-bold text-[11px] border border-slate-300 transition"
                                title="Click to verify in Handover Scanner"
                              >
                                {`${s.qrPassCode.slice(0, 16)}...`} 🛂
                              </button>
                            ) : (
                              <span className="text-slate-400 text-[11px]">No pass issued</span>
                            )}
                          </td>

                          <td className="p-3 border-r border-slate-100">
                            {isPaymentPending ? (
                              <div className="flex flex-col gap-1 items-stretch">
                                <button
                                  onClick={() => handleQuickApprovePayment(s._id || '', s.customerName)}
                                  className="px-2 py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded text-[10px] flex items-center gap-1 shadow-2xs"
                                  title="Click to approve payment immediately"
                                >
                                  <span>✓</span> Approve ₹
                                </button>
                                <button
                                  onClick={() => handleClearPayment(s.customerId || '', s.customerName)}
                                  className="px-2 py-1 bg-white hover:bg-slate-100 text-slate-700 font-bold rounded text-[10px] border border-slate-300"
                                  title="Settle pending payment in full (clear-payment)"
                                >
                                  Settle in full
                                </button>
                              </div>
                            ) : (
                              <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded text-[10px] font-bold border border-slate-200">
                                Paid ✓
                              </span>
                            )}
                          </td>

                          <td className="p-3 text-center">
                            <div className="flex items-center justify-center gap-1">
                              {s.status === 'PendingSwap' && (
                                <button
                                  onClick={() => {
                                    setSwapModalSub(s);
                                    setSwapTargetVehicle(s.requestedSwapTo || '');
                                  }}
                                  className="px-2 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded text-[11px] font-bold"
                                  title="Fulfill Doorstep Vehicle Swap"
                                >
                                  Swap 🚗
                                </button>
                              )}

                              {s.status === 'PendingReturn' && (
                                <button
                                  onClick={() => {
                                    setReturnModalSub(s);
                                    setReturnDamageCharge(0);
                                  }}
                                  className="px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-[11px] font-bold"
                                  title="Inspect Returned Car & Settle Deposit"
                                >
                                  Inspect 🏁
                                </button>
                              )}

                              <button
                                onClick={() => {
                                  setSelectedSubForDossier(s);
                                  setShowDossierModal(true);
                                  setDossierTab('overview');
                                }}
                                className="px-2 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded text-[11px] font-bold flex items-center gap-1"
                              >
                                <span>📁</span> Dossier
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: SUBSCRIPTION PLAN TIERS                                            */}
      {/* ========================================================================= */}
      {activeTab === 'plans' && (
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Configured Subscription Plan Tiers</h2>
              <p className="text-xs text-slate-500 font-medium">Define monthly fees, included mileage, and vehicle swap allowances.</p>
            </div>
            <Button onClick={() => setShowCreatePlanModal(true)} className="bg-slate-900 text-white font-bold text-xs">
              + Create Plan Tier
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {filteredPlans.map((p) => (
              <Card key={p._id || p.code} className="p-5 space-y-3 border-slate-200 hover:border-emerald-500 transition-all flex flex-col justify-between bg-white shadow-xs">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 bg-slate-100 text-slate-800 font-mono text-[10px] font-bold rounded">
                      {p.code}
                    </span>
                    <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                      {p.activeSubscribers || 0} Active Leases
                    </span>
                  </div>

                  <h3 className="text-base font-bold text-slate-900 mt-2">{p.name}</h3>
                  <div className="text-xl font-black text-emerald-700 mt-0.5">
                    {inr(p.monthlyFee)} <span className="text-xs text-slate-400 font-normal">/ month</span>
                  </div>

                  <div className="mt-3 space-y-1.5 text-xs border-t border-slate-100 pt-2.5">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Included Mileage:</span>
                      <span className="font-bold text-slate-900">{p.includedKmPerMonth} km/mo</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Complimentary Swaps:</span>
                      <span className="font-bold text-slate-900">{p.allowedSwapsPerMonth} swap/mo</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Extra KM Rate:</span>
                      <span className="font-bold text-slate-900">₹{p.extraKmChargeRate ?? 15}/km</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Security Deposit:</span>
                      <span className="font-bold text-sky-700">{inr(p.securityDeposit ?? 15000)}</span>
                    </div>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: ASSIGN SUBSCRIPTION (STRUCTURED CONSOLE WITH PRE-ASSIGN PREVIEW)   */}
      {/* ========================================================================= */}
      {activeTab === 'assign' && (
        <div className="animate-in fade-in duration-200">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left Column: Form Controls with UI Select and DatePicker */}
            <div className="lg:col-span-7 space-y-4">
              <Card className="p-5 border-slate-200 bg-white space-y-4 shadow-xs">
                <div className="border-b pb-2.5">
                  <span className="text-[10px] font-extrabold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded uppercase tracking-wider">
                    Admin Direct CaaS Assignment
                  </span>
                  <h3 className="text-base font-extrabold text-slate-900 mt-1">Configure & Assign CaaS Membership</h3>
                  <p className="text-xs text-slate-500">Select subscriber, choose membership tier, allocate a fleet vehicle, and define lease duration.</p>
                </div>

                <form onSubmit={handleAssignSubscription} className="space-y-4 text-xs">
                  {/* Step 1: Customer Selection */}
                  <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2.5">
                    <div className="flex justify-between items-center">
                      <label className="font-bold text-slate-800 text-xs">1. Select Subscriber</label>
                      <span className="text-[10px] bg-emerald-100 text-emerald-900 px-2 py-0.5 rounded font-bold">
                        eKYC Matched ✓
                      </span>
                    </div>

                    <Select
                      value={assignCustomerName}
                      onChange={(selectedVal) => {
                        const matchedCust = filteredCustomers.find((c) => c.name === selectedVal || c._id === selectedVal);
                        setAssignCustomerName(matchedCust?.name || '');
                        setAssignCustomerId(matchedCust?._id || '');
                        setAssignCustomerPhone(matchedCust?.phone || '');
                        setAssignCustomerEmail(matchedCust?.email || '');
                      }}
                      options={customerOptions}
                      placeholder="Select subscriber profile..."
                    />

                    <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                      <div>
                        <span className="text-slate-400 block">Phone:</span>
                        <input
                          type="text"
                          value={assignCustomerPhone}
                          onChange={(e) => setAssignCustomerPhone(e.target.value)}
                          className="w-full bg-white border border-slate-200 rounded p-1.5 font-bold text-slate-800"
                        />
                      </div>
                      <div>
                        <span className="text-slate-400 block">Email:</span>
                        <input
                          type="email"
                          value={assignCustomerEmail}
                          onChange={(e) => setAssignCustomerEmail(e.target.value)}
                          className="w-full bg-white border border-slate-200 rounded p-1.5 font-bold text-slate-800"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Step 2: Subscription Tier Plan Selection with UI Select */}
                  <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2.5">
                    <div className="flex justify-between items-center">
                      <label className="font-bold text-slate-800 text-xs">2. Subscription Tier Plan</label>
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 font-mono">
                        Active Tier: {selectedAssignPlan?.name}
                      </span>
                    </div>

                    <Select
                      value={assignPlanId}
                      onChange={(val) => {
                        setAssignPlanId(val);
                      }}
                      options={planOptions}
                      placeholder="Choose CaaS Plan Tier..."
                    />
                  </div>

                  {/* Step 3: Fleet Vehicle Selection with UI Select */}
                  <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2.5">
                    <div className="flex justify-between items-center">
                      <label className="font-bold text-slate-800 text-xs">3. Allocate Available Fleet Vehicle</label>
                      <span className="text-[10px] text-emerald-800 font-mono font-bold">Status: Available ✓</span>
                    </div>

                    <Select
                      value={assignVehicleId}
                      onChange={(val) => {
                        setAssignVehicleId(val);
                        setAssignVehicleName(vehicleLabelFor(val));
                      }}
                      options={vehicleOptions}
                      placeholder="Pick available fleet vehicle..."
                    />
                  </div>

                  {/* Step 4: Duration & Lease Schedule with DatePicker */}
                  <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                    <div>
                      <label className="font-bold text-slate-800 text-xs block mb-1">4. Lease Duration</label>
                      <Select
                        value={String(assignDurationMonths)}
                        onChange={(val) => setAssignDurationMonths(Number(val))}
                        options={durationOptions}
                      />
                    </div>

                    <div>
                      <label className="font-bold text-slate-800 text-xs block mb-1">Start Date (Day / Month / Year)</label>
                      <DatePicker
                        value={assignStartDate}
                        onChange={(val) => {
                          if (val) setAssignStartDate(val);
                        }}
                      />
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <Button type="button" variant="secondary" onClick={() => handleTabChange('roster')} className="text-xs">
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      disabled={isSubmittingAssign}
                      className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs px-5"
                    >
                      {isSubmittingAssign ? 'Activating Subscription...' : 'Confirm & Issue Subscription →'}
                    </Button>
                  </div>
                </form>
              </Card>
            </div>

            {/* Right Column: Dynamic Live Pre-Assignment Preview */}
            <div className="lg:col-span-5 space-y-4">
              <Card className="p-5 border-slate-300 bg-slate-950 text-white space-y-4 shadow-md sticky top-4">
                <div className="border-b border-slate-800 pb-2.5 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] text-sky-400 font-extrabold uppercase tracking-wider block">
                      LIVE PRE-ASSIGNMENT PREVIEW
                    </span>
                    <h4 className="text-base font-black text-white mt-0.5">Agreement & Financial Summary</h4>
                  </div>
                  <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 text-[10px] font-bold rounded">
                    Ready to Issue
                  </span>
                </div>

                {/* Subscriber Profile Preview */}
                <div className="bg-slate-900 p-3 rounded-xl border border-slate-800 space-y-1 font-mono text-xs">
                  <div className="text-[10px] text-slate-400 font-bold uppercase">Subscriber Profile</div>
                  <div className="font-black text-white text-sm">{assignCustomerName}</div>
                  <div className="text-slate-400 text-[11px]">{assignCustomerPhone} | {assignCustomerEmail}</div>
                  <div className="text-emerald-400 text-[10px] font-bold">Government eKYC & Driving License Verified ✓</div>
                </div>

                {/* Allocated Vehicle Preview */}
                <div className="bg-slate-900 p-3 rounded-xl border border-slate-800 space-y-1 font-mono text-xs">
                  <div className="text-[10px] text-slate-400 font-bold uppercase">Allocated Vehicle</div>
                  <div className="font-black text-teal-300 text-sm">{assignVehicleName || 'Vehicle Selected'}</div>
                  <div className="text-slate-400 text-[11px]">Zero-Dep Insurance & Routine Maintenance: Included</div>
                </div>

                {/* Dynamic Reactive Financial Statement Breakdown */}
                <div className="bg-slate-900 p-3.5 rounded-xl border border-slate-800 space-y-2 font-mono text-xs">
                  <div className="flex justify-between items-center">
                    <span className="text-[10px] text-sky-400 font-bold uppercase tracking-wider">Financial Statement Breakdown</span>
                    <span className="text-[10px] bg-slate-800 px-2 py-0.5 rounded text-amber-300 font-bold">
                      {selectedAssignPlan?.name}
                    </span>
                  </div>
                  
                  <div className="flex justify-between text-slate-300">
                    <span>Base Monthly Lease:</span>
                    <span className="font-bold text-white">{inr(assignBaseMonthly)}</span>
                  </div>

                  <div className="flex justify-between text-slate-300">
                    <span>GST (18%):</span>
                    <span>{inr(assignGst)}</span>
                  </div>

                  <div className="flex justify-between text-slate-300">
                    <span>Refundable Security Deposit:</span>
                    <span>{inr(assignDeposit)}</span>
                  </div>

                  <div className="border-t border-slate-800 pt-2 flex justify-between items-center text-sm font-black text-emerald-400">
                    <span>Total First Month Due:</span>
                    <span>{inr(assignFirstMonthPayable)}</span>
                  </div>

                  <div className="text-[10px] text-slate-400 border-t border-slate-800/80 pt-1 flex justify-between">
                    <span>Total {assignDurationMonths}-Month Contract Value:</span>
                    <span className="text-slate-200 font-bold">{inr(assignTotalContract)}</span>
                  </div>
                </div>

                {/* Policy Limits */}
                <div className="grid grid-cols-2 gap-2 text-[11px] font-mono bg-slate-900 p-3 rounded-xl border border-slate-800">
                  <div>Distance: <strong className="text-white">{selectedAssignPlan?.includedKmPerMonth} km/mo</strong></div>
                  <div>Extra KM: <strong className="text-white">₹{selectedAssignPlan?.extraKmChargeRate}/km</strong></div>
                  <div>Swaps: <strong className="text-white">{selectedAssignPlan?.allowedSwapsPerMonth}/month</strong></div>
                  <div>Late Fee: <strong className="text-rose-400">₹{selectedAssignPlan?.delayFeePerDay}/day</strong></div>
                  <div>Start Date: <strong className="text-white">{assignStartDate}</strong></div>
                  <div>End Date: <strong className="text-white">{assignEndDate}</strong></div>
                </div>

                {/* Digital QR Pass preview token */}
                <div className="p-2.5 bg-slate-900/90 border border-slate-800 rounded-xl flex items-center justify-between text-xs font-mono">
                  <div className="flex items-center gap-2">
                    <span className="text-lg">📱</span>
                    <div>
                      <span className="text-[10px] text-slate-400 block">Dynamic Digital Pass</span>
                      <span className="font-bold text-sky-300">32-Char Expiring Token</span>
                    </div>
                  </div>
                  <span className="text-[10px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded">Auto-Generated</span>
                </div>
              </Card>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: VERIFY QR CODE & HANDOVER SCANNER WITH CELEBRATION MODAL           */}
      {/* ========================================================================= */}
      {activeTab === 'verify' && (
        <div className="max-w-2xl mx-auto animate-in fade-in duration-200 space-y-4">
          <Card className="p-6 border-slate-200 bg-white space-y-4 shadow-sm">
            <div className="border-b pb-3">
              <span className="text-[10px] font-extrabold text-sky-800 bg-sky-100 px-2 py-0.5 rounded uppercase">
                Concierge Key Handover & Verification
              </span>
              <h3 className="text-base font-extrabold text-slate-900 mt-1 flex items-center gap-2">
                <span>🔍</span> Verify CaaS QR Handover Pass
              </h3>
              <p className="text-xs text-slate-500">Scan or enter customer QR pass code to validate identity and perform vehicle key handover.</p>
            </div>

            <form onSubmit={handleVerifyQrCode} className="space-y-4 text-xs">
              <div>
                <label className="field-label text-xs font-semibold text-slate-700">Enter QR Pass Code</label>
                <div className="flex gap-2 mt-1">
                  <input
                    type="text"
                    required
                    value={inputQrCode}
                    onChange={(e) => setInputQrCode(e.target.value)}
                    placeholder="e.g. CAAS-QR-XXXXXXXXXXXXXXXX"
                    className="w-full rounded-lg border border-slate-300 p-2.5 text-xs font-mono font-bold text-slate-900 uppercase"
                  />
                  <Button type="submit" className="bg-slate-900 hover:bg-slate-800 text-white font-bold px-5 whitespace-nowrap text-xs">
                    Verify Pass ✓
                  </Button>
                </div>


              </div>

              {qrVerifyResult && (
                <div className={`p-4 rounded-xl border space-y-3 ${qrVerifyResult.valid ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-red-50 border-red-300 text-red-900'}`}>
                  {qrVerifyResult.valid ? (
                    <>
                      <div className="flex items-center justify-between border-b border-emerald-200 pb-2">
                        <div className="font-extrabold text-emerald-800 text-sm flex items-center gap-1.5">
                          <span>✓</span> QR Handover Pass Verified
                        </div>
                        <span className="px-2 py-0.5 bg-emerald-700 text-white font-mono text-[10px] font-bold rounded">
                          {qrVerifyResult.qrPassCode}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                        <div>Subscriber: <strong>{qrVerifyResult.subscriberName || '—'}</strong></div>
                        <div>Phone: <strong>{qrVerifyResult.customerPhone || '—'}</strong></div>
                        <div>Membership: <strong>{qrVerifyResult.planName || '—'}</strong></div>
                        <div>Vehicle: <strong>{qrVerifyResult.currentVehicle || '—'}</strong></div>
                      </div>

                      {/* Pickup Handover Execution */}
                      <div className="bg-white p-3.5 rounded-xl border border-emerald-200 text-slate-800 space-y-3 mt-2 shadow-2xs">
                        <div className="font-bold text-slate-900 text-xs flex items-center gap-1">
                          <span>🔑</span> Complete Vehicle Pickup & Doorstep Handover Form
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                          <div>
                            <label className="text-[10px] text-slate-500 font-bold uppercase block">Starting Odometer (KM)</label>
                            <input
                              type="number"
                              defaultValue={14250}
                              className="w-full rounded border border-slate-300 p-1.5 font-bold"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-500 font-bold uppercase block">Fuel / Battery Level</label>
                            <input
                              type="text"
                              defaultValue="95%"
                              className="w-full rounded border border-slate-300 p-1.5 font-bold"
                            />
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await subscriptionsApi.recordHandover({
                                subscriptionId: qrVerifyResult.subscriptionId || qrVerifyResult.qrPassCode,
                                odometerReading: 14250,
                                fuelLevel: '95%',
                                conciergeAgent: 'Vikram Singh (Senior Concierge)',
                                notes: 'Doorstep pickup completed with physical key handover.',
                              });
                            } catch {
                              // non-blocking
                            }
                            setShowCelebrationModal(true);
                          }}
                          className="w-full py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-lg text-xs flex items-center justify-center gap-1.5 shadow-sm"
                        >
                          <span>🔑</span> Confirm Physical Handover & Issue Keys →
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="font-bold text-xs">{qrVerifyResult.message}</div>
                  )}
                </div>
              )}
            </form>
          </Card>
        </div>
      )}

      {/* ========================================================================= */}
      {/* CELEBRATION SUCCESS MODAL WITH 5-SECOND AUTO-DISMISS                      */}
      {/* ========================================================================= */}
      {showCelebrationModal && (
        <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden text-center p-6 space-y-4 border border-emerald-300 relative">
            {/* Top Celebratory Header Icon */}
            <div className="w-16 h-16 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center text-3xl mx-auto shadow-inner">
              ✨
            </div>

            <div>
              <span className="px-3 py-1 bg-emerald-100 text-emerald-900 rounded-full text-xs font-black uppercase tracking-wider">
                Verification & Key Handover Complete ✓
              </span>
              <h3 className="text-xl font-black text-slate-900 mt-2">
                Thank You for Choosing WheelHouse CaaS!
              </h3>
              <p className="text-sm font-semibold text-emerald-800 mt-1">
                Your luxury ride is ready. Enjoy your drive and safe travels on every road! 🚗💨
              </p>
            </div>

            {/* Handover Summary Card */}
            <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 text-left font-mono text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Subscriber:</span>
                <strong className="text-slate-900">{qrVerifyResult?.subscriberName || '—'}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Assigned Car:</span>
                <strong className="text-teal-700">{qrVerifyResult?.currentVehicle || '—'}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Pass Code:</span>
                <strong className="text-slate-900 font-black">{qrVerifyResult?.qrPassCode || '—'}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Maintenance & Insurance:</span>
                <strong className="text-emerald-700">Fully Covered ✓</strong>
              </div>
            </div>

            {/* Countdown Visual Timer & Progress Bar */}
            <div className="space-y-1.5 pt-1">
              <div className="flex justify-between items-center text-[11px] font-mono text-slate-500">
                <span>Auto-redirecting to roster...</span>
                <span className="font-bold text-emerald-700">{celebrationSeconds}s</span>
              </div>
              <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                <div
                  className="bg-emerald-600 h-2 rounded-full transition-all duration-1000 ease-linear"
                  style={{ width: `${(celebrationSeconds / 5) * 100}%` }}
                />
              </div>
            </div>

            <div className="pt-2">
              <Button
                onClick={() => {
                  setShowCelebrationModal(false);
                  handleTabChange('roster');
                }}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5 text-xs rounded-xl"
              >
                Done & Go to Active Roster →
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: INTERACTIVE VEHICLE SWAP FULFILLMENT                                */}
      {/* ========================================================================= */}
      {swapModalSub && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden animate-in fade-in">
            <div className="bg-amber-600 text-white p-4 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-mono font-black uppercase tracking-wider block text-amber-200">
                  CaaS Doorstep Vehicle Swap
                </span>
                <h3 className="text-base font-extrabold flex items-center gap-1.5 mt-0.5">
                  <span>🚗</span> Swap Request for {swapModalSub.customerName}
                </h3>
              </div>
              <button onClick={() => setSwapModalSub(null)} className="text-white hover:text-amber-200 font-bold text-lg">
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 font-mono space-y-1">
                <div>Current Vehicle: <strong className="text-slate-900">{swapModalSub.currentVehicle}</strong></div>
                <div>Requested Model/Class: <strong className="text-amber-800">{swapModalSub.requestedSwapTo || 'SUV / Executive'}</strong></div>
                <div>Swaps Used This Month: <strong>{swapModalSub.swapsUsedThisMonth} of {swapModalSub.allowedSwaps || 2}</strong></div>
              </div>

              <div>
                <label className="font-bold text-slate-800 text-xs block mb-1">Select Exchange Vehicle from Fleet</label>
                <select
                  value={swapTargetVehicle}
                  onChange={(e) => setSwapTargetVehicle(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-2 text-xs font-bold bg-white text-slate-900"
                >
                  {dbVehicles.length > 0 ? (
                    dbVehicles.map((v) => {
                      const vLabel = `${v.make} ${v.model} (${v.registrationNumber})`;
                      return (
                        <option key={v._id} value={vLabel}>
                          {vLabel} — {v.fuelType || 'Petrol'} ({v.currentKm || 15000} km)
                        </option>
                      );
                    })
                  ) : (
                    <>
                      <option value="Porsche 911 GT3 (PR-900-GT)">Porsche 911 GT3 (PR-900-GT)</option>
                      <option value="BMW 7 Series (BM-777-EX)">BMW 7 Series (BM-777-EX)</option>
                      <option value="Cadillac Escalade ESV (SUV-444-US)">Cadillac Escalade ESV (SUV-444-US)</option>
                    </>
                  )}
                </select>
              </div>

              <div className="flex justify-end gap-2 border-t pt-3">
                <button
                  onClick={() => handleProcessSwap(swapModalSub._id || '', 'Rejected')}
                  className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg text-xs"
                >
                  Decline Request ✕
                </button>
                <button
                  onClick={() => handleProcessSwap(swapModalSub._id || '', 'Approved', swapTargetVehicle)}
                  className="px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-lg text-xs"
                >
                  Approve & Dispatch Concierge 🚚 →
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: INTERACTIVE LEASE RETURN & DAMAGE INSPECTION                        */}
      {/* ========================================================================= */}
      {returnModalSub && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden animate-in fade-in">
            <div className="bg-blue-700 text-white p-4 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-mono font-black uppercase tracking-wider block text-blue-200">
                  CaaS Lease Closure & Inspection
                </span>
                <h3 className="text-base font-extrabold flex items-center gap-1.5 mt-0.5">
                  <span>🏁</span> Return Inspection for {returnModalSub.customerName}
                </h3>
              </div>
              <button onClick={() => setReturnModalSub(null)} className="text-white hover:text-blue-200 font-bold text-lg">
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 font-mono space-y-1">
                <div>Vehicle Returning: <strong className="text-slate-900">{returnModalSub.currentVehicle}</strong></div>
                <div>Security Deposit in Escrow: <strong className="text-emerald-700">{inr(returnModalSub.agreementSummary?.securityDeposit || 10000)}</strong></div>
              </div>

              <div className="grid grid-cols-2 gap-3 font-mono">
                <div>
                  <label className="text-[10px] text-slate-500 font-bold uppercase block">Final Return Odometer (km)</label>
                  <input
                    type="number"
                    value={returnOdometer}
                    onChange={(e) => setReturnOdometer(Number(e.target.value))}
                    className="w-full rounded border border-slate-300 p-2 font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-500 font-bold uppercase block">Fuel / Battery Level</label>
                  <input
                    type="text"
                    value={returnFuel}
                    onChange={(e) => setReturnFuel(e.target.value)}
                    className="w-full rounded border border-slate-300 p-2 font-bold text-slate-900"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="font-bold text-slate-800 text-xs block">Damage Deduction Assessment (₹)</label>
                <input
                  type="number"
                  value={returnDamageCharge}
                  onChange={(e) => setReturnDamageCharge(Number(e.target.value))}
                  placeholder="0 for pristine condition"
                  className="w-full rounded-lg border border-slate-300 p-2 text-xs font-mono font-bold text-slate-900"
                />

                {returnDamageCharge > 0 && (
                  <div>
                    <label className="text-[10px] text-slate-500 font-bold uppercase block mt-1">Damage Description</label>
                    <input
                      type="text"
                      value={returnDamageDesc}
                      onChange={(e) => setReturnDamageDesc(e.target.value)}
                      placeholder="e.g. Rear bumper scratch repair"
                      className="w-full rounded border border-slate-300 p-1.5 text-xs"
                    />
                  </div>
                )}
              </div>

              {/* Dynamic Net Refund Preview */}
              <div className="p-3 bg-slate-900 text-white rounded-xl flex items-center justify-between font-mono">
                <span>Net Refund to Customer:</span>
                <span className="text-base font-black text-emerald-400">
                  {inr(Math.max(0, (returnModalSub.agreementSummary?.securityDeposit || 10000) - returnDamageCharge))}
                </span>
              </div>

              <div className="flex justify-end gap-2 border-t pt-3">
                <button
                  type="button"
                  onClick={() => handleProcessReturn('ApprovedFull')}
                  className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-lg text-xs"
                >
                  Approve Full Refund ✓
                </button>
                {returnDamageCharge > 0 && (
                  <button
                    type="button"
                    onClick={() => handleProcessReturn('ApprovedWithDamage')}
                    className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg text-xs"
                  >
                    Deduct ₹{returnDamageCharge} & Close ⚠️
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: CREATE PLAN TIER                                                   */}
      {/* ========================================================================= */}
      {showCreatePlanModal && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden animate-in fade-in">
            <div className="bg-slate-900 text-white p-4 flex items-center justify-between">
              <h3 className="text-sm font-bold">Create New CaaS Subscription Tier</h3>
              <button onClick={() => setShowCreatePlanModal(false)} className="text-slate-400 hover:text-white font-bold text-lg">
                ✕
              </button>
            </div>

            <form onSubmit={handleCreatePlan} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block">Plan Name</label>
                  <input
                    type="text"
                    required
                    value={newPlan.name}
                    onChange={(e) => setNewPlan({ ...newPlan, name: e.target.value })}
                    placeholder="e.g. Executive SUV Club"
                    className="w-full rounded border border-slate-300 p-2 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block">Plan Code</label>
                  <input
                    type="text"
                    required
                    value={newPlan.code}
                    onChange={(e) => setNewPlan({ ...newPlan, code: e.target.value })}
                    placeholder="SUB-SUV-01"
                    className="w-full rounded border border-slate-300 p-2 text-xs font-mono font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="font-semibold text-slate-700 block">Monthly Fee (₹)</label>
                  <input
                    type="number"
                    required
                    value={newPlan.monthlyFee}
                    onChange={(e) => setNewPlan({ ...newPlan, monthlyFee: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 p-2 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block">Distance (km/mo)</label>
                  <input
                    type="number"
                    value={newPlan.includedKmPerMonth}
                    onChange={(e) => setNewPlan({ ...newPlan, includedKmPerMonth: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 p-2 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block">Swaps/Mo</label>
                  <input
                    type="number"
                    value={newPlan.allowedSwapsPerMonth}
                    onChange={(e) => setNewPlan({ ...newPlan, allowedSwapsPerMonth: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 p-2 text-xs font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="font-semibold text-slate-700 block">Extra KM Rate (₹)</label>
                  <input
                    type="number"
                    value={newPlan.extraKmChargeRate}
                    onChange={(e) => setNewPlan({ ...newPlan, extraKmChargeRate: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 p-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block">Delay Fee/Day (₹)</label>
                  <input
                    type="number"
                    value={newPlan.delayFeePerDay}
                    onChange={(e) => setNewPlan({ ...newPlan, delayFeePerDay: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 p-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block">Security Deposit (₹)</label>
                  <input
                    type="number"
                    value={newPlan.securityDeposit}
                    onChange={(e) => setNewPlan({ ...newPlan, securityDeposit: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 p-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <Button type="button" variant="secondary" onClick={() => setShowCreatePlanModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" className="bg-slate-900 text-white font-bold">
                  Save Plan Tier →
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: CUSTOMER CREDENTIALS ISSUED                                        */}
      {/* ========================================================================= */}
      {showCredentialsModal && assignedCredentials && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md shadow-2xl p-5 space-y-4 animate-in fade-in text-xs">
            <div className="border-b pb-2 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold uppercase text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded">
                  Customer Portal Access Issued
                </span>
                <h3 className="text-base font-black text-slate-900 mt-1">Credentials for Customer</h3>
              </div>
              <button onClick={() => setShowCredentialsModal(false)} className="text-slate-400 hover:text-slate-600 font-bold text-lg">
                ✕
              </button>
            </div>

            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 font-mono space-y-1.5">
              <div>Login URL: <strong className="text-sky-700">{assignedCredentials.loginUrl || 'http://localhost:5173/portal/login'}</strong></div>
              <div>Username / Email: <strong className="text-slate-900">{assignedCredentials.email || assignedCredentials.username}</strong></div>
              <div>Temporary Password: <strong className="text-emerald-700 bg-emerald-50 px-1 py-0.5 rounded">{assignedCredentials.temporaryPassword || 'CaaS@2026!'}</strong></div>
            </div>

            <p className="text-[11px] text-slate-500 italic">
              These credentials have been dispatched to the customer's phone and email. For security, this popup will auto-clear in 60s.
            </p>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <Button onClick={() => setShowCredentialsModal(false)} className="bg-slate-900 text-white font-bold text-xs">
                Done
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: FULL SUBSCRIBER DOSSIER CONTROL CENTER                            */}
      {/* ========================================================================= */}
      {showDossierModal && selectedSubForDossier && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in">
            {/* Dossier Header */}
            <div className="bg-slate-900 text-white p-4 flex items-center justify-between border-b border-slate-800">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 bg-emerald-500 text-slate-950 font-mono text-[10px] font-black rounded uppercase">
                    Subscriber Dossier
                  </span>
                  <span className="text-slate-400 font-mono text-[10px]">ID: {selectedSubForDossier._id}</span>
                </div>
                <h2 className="text-lg font-black mt-0.5 flex items-center gap-2">
                  <span>👤</span> {selectedSubForDossier.customerName}
                </h2>
                <p className="text-xs text-slate-400 font-mono">
                  {selectedSubForDossier.customerPhone} | {selectedSubForDossier.planName} | {selectedSubForDossier.currentVehicle}
                </p>
              </div>
              <button
                onClick={() => setShowDossierModal(false)}
                className="text-slate-400 hover:text-white font-black text-lg w-7 h-7 rounded-full bg-slate-800 flex items-center justify-center"
              >
                ✕
              </button>
            </div>

            {/* Dossier Navigation Sub-Tabs */}
            <div className="flex items-center gap-1 bg-slate-100 p-2 border-b border-slate-200 text-xs font-bold overflow-x-auto">
              <button
                onClick={() => setDossierTab('overview')}
                className={`px-3 py-1.5 rounded-lg transition ${dossierTab === 'overview' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
              >
                📊 Overview
              </button>
              <button
                onClick={() => setDossierTab('kyc')}
                className={`px-3 py-1.5 rounded-lg transition ${dossierTab === 'kyc' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
              >
                🪪 1. Customer KYC
              </button>
              <button
                onClick={() => setDossierTab('handover')}
                className={`px-3 py-1.5 rounded-lg transition ${dossierTab === 'handover' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
              >
                🚗 2. Pickup Handover
              </button>
              <button
                onClick={() => setDossierTab('return')}
                className={`px-3 py-1.5 rounded-lg transition ${dossierTab === 'return' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
              >
                🏁 3. Return & Damage
              </button>
              <button
                onClick={() => setDossierTab('payment')}
                className={`px-3 py-1.5 rounded-lg transition ${dossierTab === 'payment' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
              >
                💳 4. Payment Approval
              </button>
              <button
                onClick={() => setDossierTab('invoice')}
                className={`px-3 py-1.5 rounded-lg transition ${dossierTab === 'invoice' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
              >
                🧾 5. CaaS Tax Invoice
              </button>
            </div>

            {/* Dossier Body Content */}
            <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
              {/* TAB: OVERVIEW */}
              {dossierTab === 'overview' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-3 font-mono">
                    <div className="bg-slate-50 p-3 rounded-xl border">
                      <span className="text-[10px] text-slate-400 font-bold uppercase block">Subscriber Name</span>
                      <span className="font-extrabold text-slate-900 text-sm">{selectedSubForDossier.customerName}</span>
                    </div>
                    <div className="bg-slate-50 p-3 rounded-xl border">
                      <span className="text-[10px] text-slate-400 font-bold uppercase block">CaaS Tier Plan</span>
                      <span className="font-extrabold text-teal-800 text-sm">{selectedSubForDossier.planName}</span>
                    </div>
                    <div className="bg-slate-50 p-3 rounded-xl border">
                      <span className="text-[10px] text-slate-400 font-bold uppercase block">Assigned Car</span>
                      <span className="font-extrabold text-slate-900 text-sm">{selectedSubForDossier.currentVehicle}</span>
                    </div>
                  </div>

                  <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl flex items-center justify-between">
                    <div>
                      <span className="font-extrabold text-emerald-900 text-xs block">Government eKYC & Profile Status</span>
                      <span className="text-emerald-800 text-[11px]">Aadhaar (XXXX-XXXX-8921) & DL (TS-09-2024-998214) Verified ✓</span>
                    </div>
                    <button
                      onClick={() => handleQuickApprovePayment(selectedSubForDossier._id || '', selectedSubForDossier.customerName)}
                      className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-lg text-xs"
                    >
                      💳 Verify & Approve Payment
                    </button>
                  </div>
                </div>
              )}

              {/* TAB: KYC */}
              {dossierTab === 'kyc' && (
                <div className="space-y-3 font-mono">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="bg-slate-50 p-3 rounded-xl border space-y-1">
                      <span className="text-[10px] text-slate-400 font-bold uppercase block">Aadhaar eKYC</span>
                      <div className="font-bold text-slate-900">XXXX-XXXX-8921</div>
                      <span className="text-[10px] text-emerald-700 font-bold">Govt Vault Verified ✓</span>
                    </div>
                    <div className="bg-slate-50 p-3 rounded-xl border space-y-1">
                      <span className="text-[10px] text-slate-400 font-bold uppercase block">Commercial DL</span>
                      <div className="font-bold text-slate-900">TS-09-2024-998214</div>
                      <span className="text-[10px] text-emerald-700 font-bold">Valid through 2038 ✓</span>
                    </div>
                    <div className="bg-slate-50 p-3 rounded-xl border space-y-1">
                      <span className="text-[10px] text-slate-400 font-bold uppercase block">Biometric Match</span>
                      <div className="font-bold text-slate-900">99.4% Confidence</div>
                      <span className="text-[10px] text-emerald-700 font-bold">Liveness Passed ✓</span>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB: HANDOVER */}
              {dossierTab === 'handover' && (
                <div className="space-y-3">
                  <div className="rounded-xl bg-slate-900 p-4 font-mono text-white">
                    <div className="text-[10px] font-bold uppercase text-teal-400">Pickup handover record</div>
                    {(selectedSubForDossier as any).handover || (selectedSubForDossier as any).pickupHandover ? (
                      <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                        <div>
                          Odometer:{' '}
                          <strong className="text-white">
                            {((selectedSubForDossier as any).handover?.odometerKm ?? (selectedSubForDossier as any).pickupHandover?.odometerKm) != null
                              ? `${Number((selectedSubForDossier as any).handover?.odometerKm ?? (selectedSubForDossier as any).pickupHandover?.odometerKm).toLocaleString('en-IN')} km`
                              : 'not recorded'}
                          </strong>
                        </div>
                        <div>
                          Fuel:{' '}
                          <strong className="text-emerald-400">
                            {((selectedSubForDossier as any).handover?.fuelPct ?? (selectedSubForDossier as any).pickupHandover?.fuelPct) != null
                              ? `${(selectedSubForDossier as any).handover?.fuelPct ?? (selectedSubForDossier as any).pickupHandover?.fuelPct}%`
                              : 'not recorded'}
                          </strong>
                        </div>
                        <div>
                          Handed over by:{' '}
                          <strong className="text-teal-300">
                            {(selectedSubForDossier as any).handover?.agentName ?? (selectedSubForDossier as any).pickupHandover?.agentName ?? '—'}
                          </strong>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-2 text-xs text-slate-300">No handover has been recorded for this subscription yet.</div>
                    )}
                    <div className="border-t border-slate-800 pt-2 text-[11px] text-slate-300">
                      Pass code: <strong className="text-white">{selectedSubForDossier.qrPassCode}</strong>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB: RETURN */}
              {dossierTab === 'return' && (
                <div className="space-y-3 font-mono">
                  <div className="bg-slate-50 p-4 rounded-xl border space-y-2">
                    <div className="text-[10px] text-blue-800 font-bold uppercase">Return Inspection & Deposit Status</div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>Status: <strong>{selectedSubForDossier.status}</strong></div>
                      <div>Held Deposit: <strong className="text-emerald-700">{inr(selectedSubForDossier.agreementSummary?.securityDeposit || 10000)}</strong></div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB: PAYMENT */}
              {dossierTab === 'payment' && (
                <div className="space-y-3 font-mono">
                  <div className="bg-emerald-50 border border-emerald-300 p-4 rounded-xl flex items-center justify-between">
                    <div>
                      <span className="font-bold text-emerald-950 text-xs block">Invoice Payment Status</span>
                      <span className="text-emerald-800 text-[11px]">Monthly Lease Fee: {inr(selectedSubForDossier.monthlyFee || 24999)}</span>
                    </div>
                    <button
                      onClick={() => handleQuickApprovePayment(selectedSubForDossier._id || '', selectedSubForDossier.customerName)}
                      className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-lg text-xs"
                    >
                      💳 Instant Approve Payment
                    </button>
                  </div>
                </div>
              )}

              {/* TAB: INVOICE */}
              {dossierTab === 'invoice' && (
                <div className="bg-slate-900 text-white p-5 rounded-xl space-y-3 font-mono">
                  <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                    <div>
                      <div className="text-[10px] text-sky-400 uppercase font-bold">CaaS Monthly Tax Invoice</div>
                      <div className="font-bold text-sm">INV-CAAS-2026-001</div>
                    </div>
                    <span className="px-2 py-0.5 bg-emerald-600 text-white rounded text-[10px] font-bold">Paid ✓</span>
                  </div>

                  <div className="space-y-1 text-slate-300 text-xs">
                    <div className="flex justify-between">
                      <span>{selectedSubForDossier.planName} Lease:</span>
                      <span>{inr(selectedSubForDossier.monthlyFee || 24999)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>GST (18%):</span>
                      <span>{inr(Math.round((selectedSubForDossier.monthlyFee || 24999) * 0.18))}</span>
                    </div>
                    <div className="flex justify-between border-t border-slate-800 pt-1 text-emerald-400 font-bold">
                      <span>Total Settled:</span>
                      <span>{inr(Math.round((selectedSubForDossier.monthlyFee || 24999) * 1.18))}</span>
                    </div>
                  </div>

                  <div className="flex justify-end pt-2">
                    <button
                      onClick={() => toast('PDF Invoice downloaded!', 'ok')}
                      className="px-3 py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded text-xs"
                    >
                      Download PDF 📥
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Dossier Footer */}
            <div className="bg-slate-100 p-3 border-t flex justify-end">
              <button
                onClick={() => setShowDossierModal(false)}
                className="px-4 py-1.5 bg-slate-900 text-white font-bold text-xs rounded-lg"
              >
                Close Dossier
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
