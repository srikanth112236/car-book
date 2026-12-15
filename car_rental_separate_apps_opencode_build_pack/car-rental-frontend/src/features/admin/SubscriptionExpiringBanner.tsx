import React from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import {
  AlertTriangle,
  Lock,
  Snowflake,
  ArrowRight,
  Database,
  Calendar,
  Sparkles,
  ShieldAlert,
} from 'lucide-react';

interface MySubscriptionResponse {
  tenant?: {
    id?: string;
    name: string;
    companyId: string;
    adminEmail: string;
    status: string;
    locationAccessMode: string;
    locationLimit: number;
    trialFeePaid: boolean;
    onboardingCompleted: boolean;
    trialExpiresAt?: string;
    gracePeriodStartedAt?: string;
    subscriptionExpiresAt?: string;
  };
  quotaUsage?: {
    branchesUsed: number;
    branchLimit: number;
    vehiclesUsed: number;
    bookingsUsed: number;
    trialBookingLimit: number;
  };
  currentPlan?: { id?: string; name?: string } | null;
  trialTimer?: {
    trialActive: boolean;
    daysLeft: number;
    hoursLeft: number;
    msLeft: number;
    expired: boolean;
    gracePeriodActive: boolean;
    graceDays: number;
    dataWiped: boolean;
  };
  isFrozen?: boolean;
  isLockedOut?: boolean;
  graceDays?: number;
  warningDays?: number;
}

export function SubscriptionExpiringBanner() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuthStore();

  // Platform staff (SuperAdmin, Support, Partner, Billing) are not tenant
  // subscribers, so the tenant billing/lock banner must never apply to them.
  const enabled = Boolean(
    user &&
      !user.isPlatformSuperAdmin &&
      user.companyId &&
      user.companyId !== 'platform_global',
  );

  // Fetch subscription info
  const { data: subData, isLoading } = useQuery<MySubscriptionResponse>({
    queryKey: ['my-subscription-status'],
    queryFn: async () => {
      const res = await api.get<MySubscriptionResponse>('/saas/my-subscription');
      return res.data;
    },
    staleTime: 60 * 1000,
    enabled,
  });

  if (!enabled) return null;

  if (isLoading || !subData) return null;

  const {
    tenant,
    quotaUsage,
    trialTimer,
    isFrozen,
    isLockedOut,
    graceDays = 3,
  } = subData;

  const status = tenant?.status || '';
  const subscriptionExpiresAt = tenant?.subscriptionExpiresAt;
  const trialEndsAt = tenant?.trialExpiresAt;
  const bookingsUsed = quotaUsage?.bookingsUsed ?? 0;
  const trialBookingLimit = quotaUsage?.trialBookingLimit ?? 10;

  // Real remaining time from the backend trial/subscription timer (msLeft → days).
  const msLeft = trialTimer?.msLeft ?? 0;
  const daysRemaining = msLeft > 0 ? Math.floor(msLeft / (24 * 3600 * 1000)) : 0;

  const expiryDateStr = subscriptionExpiresAt || trialEndsAt;
  const formattedExpiry = expiryDateStr
    ? new Date(expiryDateStr).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '';

  const isTrial = status === 'trial_active';
  const isTrialLimitReached = isTrial && bookingsUsed >= trialBookingLimit;
  const isTrialLimitClose = isTrial && !isTrialLimitReached && bookingsUsed >= trialBookingLimit - 2;

  // 1. HARD LOCKOUT (> 3 days past expiry)
  if (isLockedOut) {
    return (
      <div className="bg-gradient-to-r from-red-950 via-rose-900 to-red-900 text-white px-4 py-3 border-b-2 border-red-500 shadow-xl">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="p-2.5 bg-red-600/30 rounded-xl border border-red-400/30 shrink-0">
              <Lock className="w-5 h-5 text-red-300 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm tracking-wide text-red-100 uppercase">Account Locked — Grace Period Elapsed</span>
                <span className="text-[11px] bg-red-800/80 text-red-200 px-2 py-0.5 rounded-full border border-red-600/60 font-semibold">
                  Data 100% Safe & Preserved
                </span>
              </div>
              <p className="text-xs text-red-200/90 mt-0.5 leading-relaxed">
                Your subscription expired and the grace period has ended. Operational actions are locked. Your database is completely safe and no records have been removed. Upgrade now to instantly reactivate operations, or export your data backup.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0 w-full md:w-auto">
            <button
              onClick={() => navigate('/admin/data-export')}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-red-900/60 hover:bg-red-800 text-red-100 border border-red-700/60 transition flex items-center gap-1.5"
            >
              <Database className="w-3.5 h-3.5" />
              Export Backup
            </button>
            <button
              onClick={() => navigate('/admin/saas-billing')}
              className="px-4 py-1.5 rounded-lg text-xs font-bold bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 shadow-md transition flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5 fill-slate-950" />
              Upgrade Plan Now
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 2. FREEZE MODE (Days 0 to 3 post-expiry)
  if (isFrozen) {
    return (
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-4 py-3 border-b-2 border-indigo-500 shadow-xl">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="p-2.5 bg-indigo-600/30 rounded-xl border border-indigo-400/30 shrink-0">
              <Snowflake className="w-5 h-5 text-indigo-300 animate-spin-slow" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm tracking-wide text-indigo-100 uppercase">Account in Freeze Mode (Read-Only)</span>
                <span className="text-[11px] bg-indigo-800/80 text-indigo-200 px-2 py-0.5 rounded-full border border-indigo-600/60 font-medium">
                  {graceDays} Days Grace Remaining
                </span>
              </div>
              <p className="text-xs text-indigo-200/90 mt-0.5 leading-relaxed">
                Your subscription expired on {formattedExpiry}. Your existing data is 100% preserved. The account is currently restricted to read-only browsing. Upgrade now to restore full operational booking and fleet creation permissions!
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0 w-full md:w-auto">
            <button
              onClick={() => navigate('/admin/data-export')}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-indigo-200 border border-indigo-700/50 transition flex items-center gap-1.5"
            >
              <Database className="w-3.5 h-3.5" />
              Export Backup
            </button>
            <button
              onClick={() => navigate('/admin/saas-billing')}
              className="px-4 py-1.5 rounded-lg text-xs font-bold bg-indigo-500 hover:bg-indigo-400 text-white shadow-md transition flex items-center gap-1.5"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              Upgrade & Unfreeze
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3. TRIAL BOOKING LIMIT REACHED (Capped at 10 bookings)
  if (isTrialLimitReached) {
    return (
      <div className="bg-gradient-to-r from-amber-950 via-orange-900 to-amber-900 text-white px-4 py-2.5 border-b border-amber-500/50 shadow-md">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-600/30 rounded-lg shrink-0">
              <ShieldAlert className="w-4 h-4 text-amber-300" />
            </div>
            <div>
              <span className="font-semibold text-xs text-amber-100">
                Free Trial Booking Quota Reached ({bookingsUsed} / {trialBookingLimit} Bookings Used)
              </span>
              <p className="text-[11px] text-amber-200/90">
                You have utilized all {trialBookingLimit} free trial bookings. To create additional bookings and unlock unlimited trips, please upgrade to an active SaaS plan.
              </p>
            </div>
          </div>
          <button
            onClick={() => navigate('/admin/saas-billing')}
            className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 shadow transition flex items-center gap-1 shrink-0"
          >
            Upgrade Plan <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  }

  // 4. PRE-EXPIRY WARNING COUNTDOWN (7 Days Prior to Expiry)
  if (daysRemaining <= 7 && daysRemaining > 0) {
    return (
      <div className="bg-gradient-to-r from-amber-900 via-amber-800 to-yellow-900 text-white px-4 py-2.5 border-b border-amber-600 shadow-md">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-500/30 rounded-lg shrink-0">
              <Calendar className="w-4 h-4 text-amber-200" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-xs text-amber-100">
                  {isTrial ? 'Free Trial' : 'Subscription'} Expiring in {daysRemaining} Day{daysRemaining === 1 ? '' : 's'}
                </span>
                <span className="text-[10px] bg-amber-950/80 text-amber-300 px-2 py-0.2 rounded font-mono border border-amber-700/50">
                  Expires {formattedExpiry}
                </span>
              </div>
              <p className="text-[11px] text-amber-200/90 mt-0.5">
                Renew before expiry to ensure uninterrupted operations and prevent your account from entering read-only Freeze Mode.
              </p>
            </div>
          </div>
          <button
            onClick={() => navigate('/admin/saas-billing')}
            className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-amber-400 hover:bg-amber-300 text-slate-950 shadow transition flex items-center gap-1 shrink-0"
          >
            Renew Now <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  }

  // 5. TRIAL ACTIVE NEAR LIMIT (e.g. 8 or 9 out of 10)
  if (isTrialLimitClose) {
    return (
      <div className="bg-slate-900 text-slate-200 px-4 py-2 border-b border-slate-800 text-xs">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
            <span>
              Free Trial: <strong>{bookingsUsed} of {trialBookingLimit}</strong> bookings used.
            </span>
          </div>
          <button
            onClick={() => navigate('/admin/saas-billing')}
            className="text-amber-400 hover:text-amber-300 underline font-medium text-xs flex items-center gap-1"
          >
            Upgrade for Unlimited Bookings
          </button>
        </div>
      </div>
    );
  }

  return null;
}
