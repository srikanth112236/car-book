import { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Icon } from '@/shared/components/ui/Icon';
import { useAuthStore, readPersistedSession } from '@/app/store';
import { HelpMenu } from '@/features/tours/HelpMenu';
import { NotificationsPopover } from './NotificationsPopover';
import { useRealtimeSocket } from '@/shared/providers/RealtimeSocketProvider';
import { api } from '@/lib/api-client';
import { useBranchStore } from '@/app/branch-store';
import { usePartnerPromoCode } from '@/features/partner/usePartnerPromoCode';
import { LocaleCurrencyControls } from '@/shared/components/i18n/LocaleCurrencyControls';

export function Header({ onOpenMobile }: { onOpenMobile: () => void }) {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const switchWorkspace = useAuthStore((s) => s.switchWorkspace);
  const [switching, setSwitching] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { isConnected: isWsConnected } = useRealtimeSocket();
  const { branches, activeBranchId, activeBranchName, setBranch, fetchBranches } = useBranchStore();

  const [subData, setSubData] = useState<any>(null);
  const [trialTimer, setTrialTimer] = useState<any>(null);

  useEffect(() => {
    fetchBranches();
  }, []);

  // Determine current active section/role
  const roleUpper = (user?.role || '').toUpperCase();
  const isSuperAdmin = user?.isPlatformSuperAdmin || location.pathname.startsWith('/superadmin');
  const isDriver = roleUpper === 'DRIVER' || user?.isDriver || Boolean((user as any)?.driverId) || location.pathname.startsWith('/driver');
  const isPartner = roleUpper === 'SALES_PARTNER' || location.pathname.startsWith('/partner');
  const isSupport = roleUpper === 'SUPPORT_ENGINEER' || location.pathname.startsWith('/support');
  const isCustomer = roleUpper === 'CUSTOMER' || location.pathname.startsWith('/customer');
  const isSales = roleUpper === 'SALES_EXECUTIVE' || roleUpper === 'SALES_REP' || location.pathname.startsWith('/sales');

  useEffect(() => {
    const fetchSubscription = async () => {
      if (!user || user?.isPlatformSuperAdmin) return;
      if (user?.allBranches === false || isDriver || isSales) return; // Non-admin staff skip tenant billing checks
      try {
        const session = readPersistedSession();
        if (session?.accessToken) {
          const res = await api<any>('/saas/my-subscription', { token: session.accessToken });
          setSubData(res);
          if (res?.trialTimer) {
            setTrialTimer(res.trialTimer);
          }
        }
      } catch {
        /* ignore error */
      }
    };
    fetchSubscription();
  }, [user?._id, isDriver, isSales]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const handleSwitchWorkspace = async (companyId: string) => {
    if (!companyId || companyId === (user?.activeCompanyId || user?.companyId)) return;
    setSwitching(true);
    try {
      await switchWorkspace(companyId);
    } finally {
      setSwitching(false);
    }
  };

  const workspaces = (user?.workspaces ?? []).filter((w) => w.status !== 'suspended' && w.status !== 'expired_wiped');
  const showWorkspaceSwitcher = workspaces.length > 1 && !isSuperAdmin && !isPartner && !isSupport;

  // Phase 5 harden: promo code fetched from API, never hardcoded.
  const partnerPromo = usePartnerPromoCode(isPartner ? user?.email : undefined);

  const isSingleLocation = !isSuperAdmin && !isPartner && !isSupport && !isDriver && !isSales && (subData?.tenant?.locationAccessMode === 'single' || subData?.quotaUsage?.branchLimit === 1);
  const visibleBranches = isSingleLocation
    ? branches.filter((b) => b.id !== 'all')
    : branches;

  return (
    <header className="flex h-[var(--header-h)] items-center gap-3 border-b border-line/80 bg-surface px-4 md:px-6">
      <button
        type="button"
        onClick={onOpenMobile}
        aria-label="Open navigation"
        className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-soft hover:bg-brand-50 md:hidden"
      >
        <Icon name="menu" className="h-5 w-5" />
      </button>

      <div className="hidden min-w-0 flex-1 md:flex items-center gap-3">
        {/* SuperAdmin Header View */}
        {isSuperAdmin && (
          <div className="flex items-center gap-3">
            <span className="text-xs font-extrabold uppercase tracking-wider text-purple-400 bg-slate-900 px-3 py-1.5 rounded-full border border-purple-500/30 flex items-center gap-1.5 shadow-sm">
              <span>👑</span> Platform Master Control
            </span>
            <div className="relative w-72">
              <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="superadmin-search"
                type="search"
                placeholder="Search registered Admins & Tenants…"
                className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-purple-500 outline-none"
              />
            </div>
            <span className="bg-emerald-500/10 text-emerald-400 text-xs font-bold px-3 py-1.5 rounded-full border border-emerald-500/20 flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${isWsConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
              {isWsConnected ? 'Realtime WS Live' : 'Connecting WS…'}
            </span>
          </div>
        )}

        {/* Sales Partner Header View */}
        {!isSuperAdmin && isPartner && (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 bg-slate-900 text-white px-3.5 py-1.5 rounded-full border border-slate-800 text-xs shadow-xs">
              <span className="text-indigo-400 font-bold text-sm">🤝</span>
              <span className="font-extrabold text-slate-100">Sales Partner Desk</span>
              <span className="bg-indigo-500/20 text-indigo-300 text-[10px] font-extrabold px-2 py-0.5 rounded-md border border-indigo-500/30 whitespace-nowrap">
                10% Recurring Share
              </span>
            </div>

            <button
              type="button"
              onClick={() => navigate('/partner/referrals')}
              className="flex items-center gap-1.5 bg-amber-500/10 text-amber-400 px-3 py-1.5 rounded-full border border-amber-500/30 text-xs font-extrabold shadow-sm hover:bg-amber-500/20 transition-all"
            >
              <span>🎁</span> Ref Code: <span className="font-mono underline">{partnerPromo ?? '…'}</span>
            </button>

            <div className="relative max-w-xs">
              <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" />
              <input
                id="partner-search"
                type="search"
                placeholder="Search referrals & earnings…"
                className="h-9 w-full rounded-lg border border-line bg-surface-soft pl-9 pr-3 text-xs text-ink placeholder:text-ink-mute focus:border-brand-500"
              />
            </div>
          </div>
        )}

        {/* Support Engineer Header View */}
        {!isSuperAdmin && !isPartner && isSupport && (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 bg-slate-900 text-white px-3.5 py-1.5 rounded-full border border-slate-800 text-xs shadow-xs">
              <span className="text-amber-400 font-bold text-sm">🛠️</span>
              <span className="font-extrabold text-slate-100">Support Workbench</span>
              <span className="bg-amber-500/20 text-amber-300 text-[10px] font-extrabold px-2 py-0.5 rounded-md border border-amber-500/30 whitespace-nowrap">
                SLA: 6h / 72h
              </span>
            </div>

            <span className="flex items-center gap-1.5 bg-emerald-500/10 text-emerald-400 px-3 py-1.5 rounded-full border border-emerald-500/30 text-xs font-extrabold shadow-sm">
              <span>🟢</span> Workbench Active
            </span>

            <div className="relative max-w-xs">
              <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" />
              <input
                id="support-search"
                type="search"
                placeholder="Search tickets, logs & diagnostics…"
                className="h-9 w-full rounded-lg border border-line bg-surface-soft pl-9 pr-3 text-xs text-ink placeholder:text-ink-mute focus:border-brand-500"
              />
            </div>
          </div>
        )}

        {/* Customer Portal Header View */}
        {!isSuperAdmin && !isPartner && !isSupport && isCustomer && (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 bg-slate-900 text-white px-3.5 py-1.5 rounded-full border border-slate-800 text-xs shadow-xs">
              <span className="text-sky-400 font-bold text-sm">🚗</span>
              <span className="font-extrabold text-slate-100">Customer Self-Service</span>
            </div>

            <div className="relative max-w-xs">
              <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" />
              <input
                id="customer-search"
                type="search"
                placeholder="Search bookings & vehicles…"
                className="h-9 w-full rounded-lg border border-line bg-surface-soft pl-9 pr-3 text-xs text-ink placeholder:text-ink-mute focus:border-brand-500"
              />
            </div>
          </div>
        )}

        {/* Driver Header View */}
        {!isSuperAdmin && !isPartner && !isSupport && !isCustomer && isDriver && (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 bg-slate-900 text-white px-3.5 py-1.5 rounded-full border border-slate-800 text-xs shadow-xs">
              <span className="text-emerald-400 font-bold text-sm">🚖</span>
              <span className="font-extrabold text-slate-100">Driver Duty Console</span>
              <span className="bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold px-2 py-0.5 rounded-md border border-emerald-500/30 whitespace-nowrap">
                Live Console
              </span>
            </div>

            <div className="flex items-center gap-1.5 bg-slate-900 text-white px-3.5 py-1.5 rounded-full border border-slate-800 text-xs shadow-xs">
              <span className="text-amber-400 font-bold text-xs">📍</span>
              <span className="font-bold text-xs text-slate-200">{activeBranchName || 'Main Hub'}</span>
            </div>
          </div>
        )}

        {/* Sales Executive Header View */}
        {!isSuperAdmin && !isPartner && !isSupport && !isCustomer && !isDriver && isSales && (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 bg-slate-900 text-white px-3.5 py-1.5 rounded-full border border-slate-800 text-xs shadow-xs">
              <span className="text-purple-400 font-bold text-sm">💼</span>
              <span className="font-extrabold text-slate-100">Sales Executive Desk</span>
              <span className="bg-purple-500/20 text-purple-300 text-[10px] font-extrabold px-2 py-0.5 rounded-md border border-purple-500/30 whitespace-nowrap">
                My Pipeline
              </span>
            </div>

            <div className="flex items-center gap-1.5 bg-slate-900 text-white px-3.5 py-1.5 rounded-full border border-slate-800 text-xs shadow-xs">
              <span className="text-amber-400 font-bold text-xs">📍</span>
              <span className="font-bold text-xs text-slate-200">{activeBranchName || 'Main Hub'}</span>
            </div>
          </div>
        )}

        {/* Tenant Admin Default View (Location Switcher & Free Trial Timer) */}
        {!isSuperAdmin && !isPartner && !isSupport && !isCustomer && !isDriver && !isSales && (
          <>
            <div className="relative max-w-xs">
              <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" />
              <input
                id="global-search"
                type="search"
                placeholder="Search bookings, vehicles…"
                className="h-9 w-full rounded-lg border border-line bg-surface-soft pl-9 pr-3 text-xs text-ink placeholder:text-ink-mute focus:border-brand-500"
              />
            </div>

            {/* City & Branch Hub Switcher Toggle (Quota Aware) */}
            <div className="flex items-center gap-1.5 bg-slate-900 text-white px-3.5 py-1.5 rounded-full border border-slate-800 text-xs shadow-xs">
              <span className="text-amber-400 font-bold text-sm">📍</span>
              <span className="text-amber-400 font-bold text-xs">⭐</span>
              <select
                value={isSingleLocation && activeBranchId === 'all' ? 'hyderabad' : activeBranchId}
                onChange={(e) => {
                  if (e.target.value === 'UPGRADE_REQUIRED') {
                    navigate('/admin/saas-billing');
                    return;
                  }
                  setBranch(e.target.value);
                }}
                className="bg-transparent font-extrabold text-xs text-slate-100 outline-none cursor-pointer pr-1"
              >
                {visibleBranches.map((b) => (
                  <option key={b.id} value={b.id} className="bg-slate-900 text-white font-bold">
                    {b.name}
                  </option>
                ))}
                {isSingleLocation && (
                  <option value="UPGRADE_REQUIRED" className="bg-slate-900 text-amber-400 font-black">
                    🔒 Unlock Multi-City (Upgrade Plan) →
                  </option>
                )}
              </select>

              {isSingleLocation && (
                <span className="bg-amber-500/20 text-amber-300 text-[10px] font-extrabold px-2 py-0.5 rounded-md border border-amber-500/30 whitespace-nowrap hidden lg:inline-block">
                  Single Location Plan
                </span>
              )}
            </div>

            {/* Free Trial Countdown Badge */}
            {trialTimer?.trialActive && (
              <button
                type="button"
                onClick={() => navigate('/admin/saas-billing')}
                className="flex items-center gap-1.5 bg-amber-500/10 text-amber-400 px-3.5 py-1.5 rounded-full border border-amber-500/30 text-xs font-extrabold shadow-sm hover:bg-amber-500/20 transition-all"
              >
                <span>⏳</span> 7-Day Free Trial ({trialTimer.daysLeft}d {trialTimer.hoursLeft}h left)
              </button>
            )}

            {trialTimer?.gracePeriodActive && (
              <button
                type="button"
                onClick={() => navigate('/admin/saas-billing')}
                className="flex items-center gap-1.5 bg-rose-500/15 text-rose-400 px-3.5 py-1.5 rounded-full border border-rose-500/40 text-xs font-black animate-pulse shadow-sm"
              >
                <span>⚠️</span> Trial Expired (Upgrade to Avoid Data Wipe)
              </button>
            )}
          </>
        )}
      </div>

      <div className="ml-auto flex items-center gap-2">
        {showWorkspaceSwitcher && (
          <select
            aria-label="Switch business workspace"
            value={user?.activeCompanyId || user?.companyId}
            disabled={switching}
            onChange={(e) => void handleSwitchWorkspace(e.target.value)}
            className="hidden max-w-44 rounded-lg border border-line bg-surface px-2 py-1.5 text-xs font-semibold text-ink-soft sm:block"
          >
            {workspaces.map((w) => (
              <option key={w.companyId} value={w.companyId}>
                {w.name}
              </option>
            ))}
          </select>
        )}
        <LocaleCurrencyControls compact className="hidden sm:flex" />
        <HelpMenu />
        <NotificationsPopover />
        <div className="hidden text-right sm:block">
          <p className="max-w-48 truncate text-sm font-semibold text-ink flex items-center gap-1 justify-end">
            {isSuperAdmin && (
              <span className="bg-purple-600 text-white text-[10px] uppercase font-bold px-1.5 py-0.5 rounded">SuperAdmin</span>
            )}
            {!isSuperAdmin && isPartner && (
              <span className="bg-indigo-600 text-white text-[10px] uppercase font-bold px-1.5 py-0.5 rounded">Partner</span>
            )}
            {!isSuperAdmin && !isPartner && isSupport && (
              <span className="bg-amber-600 text-white text-[10px] uppercase font-bold px-1.5 py-0.5 rounded">Support</span>
            )}
            {!isSuperAdmin && !isPartner && !isSupport && isCustomer && (
              <span className="bg-emerald-600 text-white text-[10px] uppercase font-bold px-1.5 py-0.5 rounded">Customer</span>
            )}
            {!isSuperAdmin && !isPartner && !isSupport && !isCustomer && isDriver && (
              <span className="bg-emerald-600 text-white text-[10px] uppercase font-bold px-1.5 py-0.5 rounded">Driver</span>
            )}
            {!isSuperAdmin && !isPartner && !isSupport && !isCustomer && !isDriver && isSales && (
              <span className="bg-purple-600 text-white text-[10px] uppercase font-bold px-1.5 py-0.5 rounded">Sales</span>
            )}
            {user?.name ?? '—'}
          </p>
          <p className="max-w-48 truncate text-xs text-ink-mute">{user?.email ?? ''}</p>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          aria-label="Log out"
          className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-md px-2 text-sm font-medium text-ink-soft transition-colors hover:bg-brand-50 hover:text-danger"
        >
          <Icon name="logout" />
        </button>
      </div>
    </header>
  );
}

