import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '@/lib/api-client';
import { readPersistedSession, clearAllSessions, useAuthStore } from '@/app/store';
import { permissionsFromToken } from '@/app/permissions';

interface TenantRecord {
  _id: string;
  name: string;
  slug: string;
  companyId: string;
  adminEmail: string;
  adminName?: string;
  adminPhone?: string;
  adminMobile?: string;
  status: string;
  locationAccessMode: 'single' | 'multi';
  locationLimit: number;
  trialFeePaid: boolean;
  trialExpiresAt?: string;
  subscriptionExpiresAt?: string;
  userCount?: number;
  // Phase 5 harden: plaintext temp passwords are never stored or listed.
  currentPlanName?: string;
  currentPlanId?: string;
  lastPayment?: any;
  createdAt: string;
  customTrialBookingLimit?: number;
  customTrialVehicleLimit?: number;
  customTrialDriverLimit?: number;
  customTrialBranchLimit?: number;
  customTrialStaffLimit?: number;
  isFrozenOverride?: boolean;
  isLockoutBypassed?: boolean;
}

const tenantMobileOf = (t: TenantRecord): string => t.adminPhone || t.adminMobile || '';

/**
 * shadcn-style DropdownMenu (base) for row actions.
 * Icon-only trigger; content rendered via portal + position:fixed so
 * opening never shifts/clips the table layout (works inside overflow-x-auto).
 * Docs: https://ui.shadcn.com/docs/components/base/dropdown-menu
 */
const TenantActionsMenu: React.FC<{
  tenant: TenantRecord;
  onImpersonate: () => void;
  onActivate: () => void;
  onEdit: () => void;
  onLocation: () => void;
  onTrialLimits: () => void;
  onToggleStatus: () => void;
  onDelete: () => void;
}> = ({ tenant, onImpersonate, onActivate, onEdit, onLocation, onTrialLimits, onToggleStatus, onDelete }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const MENU_W = 240;

  const openMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (open) {
      setOpen(false);
      return;
    }
    const r = btnRef.current?.getBoundingClientRect();
    if (r) {
      const top = Math.min(r.bottom + 6, window.innerHeight - 340);
      const left = Math.max(8, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - 8));
      setPos({ top: Math.max(8, top), left });
    }
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target as Node | null;
      if (menuRef.current?.contains(el)) return;
      if (btnRef.current?.contains(el)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onScroll = () => setOpen(false);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onScroll);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open ]);

  const itemCls =
    'w-full flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none cursor-pointer select-none transition-colors hover:bg-slate-100 focus:bg-slate-100 disabled:pointer-events-none disabled:opacity-50';

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={`Actions for ${tenant.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={openMenu}
        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 shadow-sm transition hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="12" cy="5" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="12" cy="19" r="1.8" />
        </svg>
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            onClick={(e) => e.stopPropagation()}
            style={{ top: pos.top, left: pos.left, width: MENU_W }}
            className="fixed z-[100] overflow-hidden rounded-md border border-slate-200 bg-white p-1 text-slate-800 shadow-md animate-in fade-in-0 zoom-in-95"
          >
            <div className="py-1">
              <button type="button" role="menuitem" onClick={() => { setOpen(false); onImpersonate(); }} className={`${itemCls} font-semibold text-purple-700`}>
                <span aria-hidden="true">🔑</span> Impersonate Admin
              </button>
              <button type="button" role="menuitem" onClick={() => { setOpen(false); onActivate(); }} className={`${itemCls} font-medium text-emerald-700`}>
                <span aria-hidden="true">⚡</span> Activate 30-Day Subscription
              </button>
              <button type="button" role="menuitem" onClick={() => { setOpen(false); onEdit(); }} className={`${itemCls} font-medium text-indigo-700`}>
                <span aria-hidden="true">✏️</span> Edit Tenant & Admin Details
              </button>
              <button type="button" role="menuitem" onClick={() => { setOpen(false); onLocation(); }} className={`${itemCls} font-medium text-amber-800`}>
                <span aria-hidden="true">📍</span> Location Access ({tenant.locationAccessMode})
              </button>
              <button type="button" role="menuitem" onClick={() => { setOpen(false); onTrialLimits(); }} className={`${itemCls} font-medium text-cyan-700`}>
                <span aria-hidden="true">⚙️</span> Custom Trial & Expiry Overrides
              </button>
            </div>
            <div className="border-t border-slate-100 py-1">
              <button
                type="button"
                role="menuitem"
                onClick={() => { setOpen(false); onToggleStatus(); }}
                className={`${itemCls} font-medium ${tenant.status === 'suspended' ? 'text-emerald-700' : 'text-amber-800'}`}
              >
                <span aria-hidden="true">{tenant.status === 'suspended' ? '▶️' : '⏸️'}</span>
                {tenant.status === 'suspended' ? 'Reactivate Tenant' : 'Suspend Tenant'}
              </button>
              <button type="button" role="menuitem" onClick={() => { setOpen(false); onDelete(); }} className={`${itemCls} font-semibold text-rose-700`}>
                <span aria-hidden="true">🗑️</span> Delete Tenant Account
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};

/**
 * Plan options are API-owned. This empty seed exists only so TypeScript has a
 * stable type; it must never contain prices or plan codes that can drift from
 * the database.
 */
export const SAAS_PLAN_OPTIONS: any[] = [];

export const SuperadminTenantsPage: React.FC = () => {
  const [tenants, setTenants] = useState<TenantRecord[]>([]);
  const [planOptions, setPlanOptions] = useState<typeof SAAS_PLAN_OPTIONS>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showLocationModal, setShowLocationModal] = useState<TenantRecord | null>(null);
  const [showEditModal, setShowEditModal] = useState<TenantRecord | null>(null);
  const [showTrialLimitsModal, setShowTrialLimitsModal] = useState<TenantRecord | null>(null);
  const [customTrialBookings, setCustomTrialBookings] = useState<number | ''>('');
  const [customTrialVehicles, setCustomTrialVehicles] = useState<number | ''>('');
  const [customTrialDrivers, setCustomTrialDrivers] = useState<number | ''>('');
  const [customTrialBranches, setCustomTrialBranches] = useState<number | ''>('');
  const [customTrialStaff, setCustomTrialStaff] = useState<number | ''>('');
  const [extendTrialDays, setExtendTrialDays] = useState<number | ''>('');
  const [isFrozenOverride, setIsFrozenOverride] = useState<boolean>(false);
  const [isLockoutBypassed, setIsLockoutBypassed] = useState<boolean>(false);
  const [savingTrialLimits, setSavingTrialLimits] = useState<boolean>(false);

  // Form State for New Admin Creation
  const [name, setName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminName, setAdminName] = useState('');
  const [adminPhone, setAdminPhone] = useState('');
  const [selectedPlanCode, setSelectedPlanCode] = useState('starter_single');
  const [locationAccessMode, setLocationAccessMode] = useState<'single' | 'multi'>('single');
  const [locationLimit, setLocationLimit] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [createSuccess, setCreateSuccess] = useState<{ email: string; tempPassword: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Edit Tenant State
  const [editName, setEditName] = useState('');
  const [editAdminEmail, setEditAdminEmail] = useState('');
  const [editAdminPhone, setEditAdminPhone] = useState('');
  const [editPlanCode, setEditPlanCode] = useState('starter_single');
  const [editMode, setEditMode] = useState<'single' | 'multi'>('single');
  const [editLimit, setEditLimit] = useState(1);

  const fetchTenants = async () => {
    try {
      const session = readPersistedSession();
      const data = await api<TenantRecord[]>('/superadmin/tenants', {
        token: session?.accessToken,
      });
      setTenants(data);
    } catch (err) {
      console.error('Failed to fetch tenants', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTenants();
    const session = readPersistedSession();
    void api<any[]>('/superadmin/saas-plans', { token: session?.accessToken })
      .then((rows) => {
        const mapped = (rows || []).map((plan) => ({
          code: plan.code,
          name: plan.name,
          mode: plan.locationAccessMode === 'multi' ? ('multi' as const) : ('single' as const),
          limit: Number(plan.maxLocations || 1),
          price: `₹${Number(plan.priceMonthlyINR || 0).toLocaleString()} / mo`,
          badge: plan.locationAccessMode === 'multi' ? `${plan.maxLocations} branches` : '1 branch',
          description: plan.description || '',
        }));
        if (mapped.length) setPlanOptions(mapped);
      })
      .catch(() => undefined);
  }, []);

  // Phase 5 harden: temp password shown once — auto-clear after 60s (copy only, never stored).
  useEffect(() => {
    if (!createSuccess) return;
    const t = setTimeout(() => setCreateSuccess(null), 60000);
    return () => clearTimeout(t);
  }, [createSuccess]);

  const handleManualActivateSubscription = async (tenant: TenantRecord) => {
    if (!confirm(`Manually grant 30 Days Active Subscription to '${tenant.name}'?`)) return;
    try {
      const session = readPersistedSession();
      await api(`/superadmin/tenants/${tenant._id}/activate-subscription`, {
        method: 'PATCH',
        token: session?.accessToken,
        body: { days: 30 },
      });
      alert(`🎉 Subscription manually activated for '${tenant.name}' (30 Days)!`);
      fetchTenants();
    } catch (err: any) {
      alert(err?.message || 'Failed to activate subscription');
    }
  };

  const handleImpersonateTenant = async (tenant: TenantRecord) => {
    const reason = window.prompt(`Reason for opening an audited tenant session for '${tenant.name}'`, 'Support ticket investigation');
    if (!reason || reason.trim().length < 5) return;
    const minutes = Number(window.prompt('Session length in minutes (5–60)', '10') || 10);
    try {
      const session = readPersistedSession();
      const res = await api<any>(`/superadmin/tenants/${tenant._id}/impersonate`, {
        method: 'POST',
        token: session?.accessToken,
        body: { reason: reason.trim(), minutes },
      });
      clearAllSessions();
      const perms = permissionsFromToken(res.accessToken);
      useAuthStore.getState().setSession({ accessToken: res.accessToken }, res.user, perms);
      alert(`🔑 Audited support session active for '${tenant.name}'.`);
      window.location.href = '/admin/dashboard';
    } catch (err: any) {
      alert(err?.message || 'Failed to start support impersonation session');
    }
  };

  const handleDeleteTenant = async (tenant: TenantRecord) => {
    if (!confirm(`⚠️ Are you sure you want to PERMANENTLY DELETE tenant '${tenant.name}' (${tenant.adminEmail})?\n\nThis will purge all users and data for this company!`)) return;

    try {
      const session = readPersistedSession();
      await api(`/superadmin/tenants/${tenant._id}`, {
        method: 'DELETE',
        token: session?.accessToken,
      });
      alert(`🗑️ Tenant '${tenant.name}' deleted successfully.`);
      fetchTenants();
    } catch (err: any) {
      alert(err?.message || 'Failed to delete tenant');
    }
  };

  const handleSaveEditTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showEditModal) return;
    try {
      const session = readPersistedSession();
      await api(`/superadmin/tenants/${showEditModal._id}`, {
        method: 'PATCH',
        token: session?.accessToken,
        body: {
          name: editName,
          adminEmail: editAdminEmail,
          adminPhone: editAdminPhone,
          planCode: editPlanCode,
          locationAccessMode: editMode,
          locationLimit: editMode === 'single' ? 1 : editLimit,
        },
      });
      alert(`✓ Details updated for '${editName}'!`);
      setShowEditModal(null);
      fetchTenants();
    } catch (err: any) {
      alert(err?.message || 'Failed to update tenant details');
    }
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const session = readPersistedSession();
      const res = await api<{ success: boolean; tempPassword: string }>('/superadmin/tenants', {
        method: 'POST',
        token: session?.accessToken,
        body: {
          name,
          adminEmail,
          adminName,
          adminPhone,
          planCode: selectedPlanCode,
          locationAccessMode,
          locationLimit: locationAccessMode === 'single' ? 1 : locationLimit,
        },
      });

      setCreateSuccess({ email: adminEmail, tempPassword: res.tempPassword });
      fetchTenants();
    } catch (err: any) {
      setError(err?.message || 'Failed to create Admin account');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateLocationAccess = async (tenantId: string) => {
    try {
      const session = readPersistedSession();
      await api(`/superadmin/tenants/${tenantId}/location-access`, {
        method: 'PATCH',
        token: session?.accessToken,
        body: {
          planCode: editPlanCode,
          locationAccessMode: editMode,
          locationLimit: editMode === 'single' ? 1 : editLimit,
        },
      });
      setShowLocationModal(null);
      fetchTenants();
    } catch (err: any) {
      alert(err?.message || 'Failed to update location access');
    }
  };

  const handleToggleStatus = async (tenant: TenantRecord) => {
    const nextStatus = tenant.status === 'suspended' ? 'active' : 'suspended';
    if (!confirm(`Are you sure you want to change status of ${tenant.name} to ${nextStatus}?`)) return;

    try {
      const session = readPersistedSession();
      await api(`/superadmin/tenants/${tenant._id}/status`, {
        method: 'PATCH',
        token: session?.accessToken,
        body: { status: nextStatus },
      });
      fetchTenants();
    } catch (err: any) {
      alert(err?.message || 'Failed to update tenant status');
    }
  };

  const planOptionsForUi = planOptions;

  const resolvePlanForTenant = (t: TenantRecord) =>
    planOptionsForUi.find((p) => p.mode === t.locationAccessMode && p.limit === t.locationLimit)
    || planOptionsForUi.find((p) => p.code === t.currentPlanId)
    || planOptionsForUi.find((p) => p.limit === t.locationLimit)
    || undefined;

  const openEditModal = (t: TenantRecord) => {
    setShowEditModal(t);
    setEditName(t.name);
    setEditAdminEmail(t.adminEmail);
    setEditAdminPhone(tenantMobileOf(t));
    const matchPlan = resolvePlanForTenant(t);
    setEditPlanCode(matchPlan?.code || t.currentPlanId || '');
    setEditMode(t.locationAccessMode);
    setEditLimit(t.locationLimit);
  };

  const openLocationModal = (t: TenantRecord) => {
    setShowLocationModal(t);
    const matchPlan = resolvePlanForTenant(t);
    setEditPlanCode(matchPlan?.code || t.currentPlanId || '');
    setEditMode(t.locationAccessMode);
    setEditLimit(t.locationLimit);
  };

  const openTrialLimitsModal = (tenant: TenantRecord) => {
    setShowTrialLimitsModal(tenant);
    setCustomTrialBookings(tenant.customTrialBookingLimit !== undefined ? tenant.customTrialBookingLimit : '');
    setCustomTrialVehicles(tenant.customTrialVehicleLimit !== undefined ? tenant.customTrialVehicleLimit : '');
    setCustomTrialDrivers(tenant.customTrialDriverLimit !== undefined ? tenant.customTrialDriverLimit : '');
    setCustomTrialBranches(tenant.customTrialBranchLimit !== undefined ? tenant.customTrialBranchLimit : '');
    setCustomTrialStaff(tenant.customTrialStaffLimit !== undefined ? tenant.customTrialStaffLimit : '');
    setExtendTrialDays('');
    setIsFrozenOverride(Boolean(tenant.isFrozenOverride));
    setIsLockoutBypassed(Boolean(tenant.isLockoutBypassed));
  };

  const handleSaveTrialLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showTrialLimitsModal) return;
    setSavingTrialLimits(true);
    try {
      const session = readPersistedSession();
      await api(`/superadmin/tenants/${showTrialLimitsModal._id}/trial-limits`, {
        method: 'PATCH',
        token: session?.accessToken,
        body: {
          customTrialBookingLimit: customTrialBookings === '' ? null : Number(customTrialBookings),
          customTrialVehicleLimit: customTrialVehicles === '' ? null : Number(customTrialVehicles),
          customTrialDriverLimit: customTrialDrivers === '' ? null : Number(customTrialDrivers),
          customTrialBranchLimit: customTrialBranches === '' ? null : Number(customTrialBranches),
          customTrialStaffLimit: customTrialStaff === '' ? null : Number(customTrialStaff),
          extendTrialDays: extendTrialDays === '' ? undefined : Number(extendTrialDays),
          unfreeze: !isFrozenOverride,
          bypassLockout: isLockoutBypassed,
        },
      });
      alert('Tenant custom trial & expiry rules saved successfully!');
      setShowTrialLimitsModal(null);
      fetchTenants();
    } catch (err: any) {
      alert(err?.message || 'Failed to update tenant trial limits');
    } finally {
      setSavingTrialLimits(false);
    }
  };

  const resetForm = () => {
    setName('');
    setAdminEmail('');
    setAdminName('');
    setAdminPhone('');
    setSelectedPlanCode('starter_single');
    setLocationAccessMode('single');
    setLocationLimit(1);
    setCreateSuccess(null);
    setError(null);
    setShowCreateModal(false);
  };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto bg-slate-50 min-h-screen text-slate-900">
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Registered Admins & Tenant Management</h1>
          <p className="text-xs text-slate-500 mt-1">
            Track all tenant Admins, grant Single/Multi location access, edit details, or purge accounts.
          </p>
        </div>
        <button
          onClick={() => {
            resetForm();
            setShowCreateModal(true);
          }}
          className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-5 py-2.5 rounded-xl shadow transition text-xs"
        >
          + Register New Admin Account
        </button>
      </div>

      {/* Tenants Table */}
      {loading ? (
        <div className="text-center py-12 text-xs text-slate-500">Loading registered admins...</div>
      ) : tenants.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
          No tenant admins registered yet. Click above to register the first Admin account.
        </div>
      ) : (
        <div className="space-y-4">
          {/* Desktop Table View */}
          <div className="hidden md:block bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-800">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-600 border-b border-slate-200 font-bold">
                  <tr>
                    <th className="px-6 py-4">Tenant Company</th>
                    <th className="px-6 py-4">Admin Email (Mandatory)</th>
                    <th className="px-6 py-4">Admin Contact</th>
                    <th className="px-6 py-4">Location Access</th>
                    <th className="px-6 py-4">SaaS Plan & Expiry</th>
                    <th className="px-6 py-4">Subscription Status</th>
                    <th className="px-6 py-4 text-center">Users</th>
                    <th className="px-6 py-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {tenants.map((t) => (
                    <tr key={t._id} className="hover:bg-slate-50/80 transition">
                      <td className="px-6 py-4 font-bold text-slate-900">
                        <div>{t.name}</div>
                        <div className="text-[11px] text-slate-400 font-mono">{t.companyId}</div>
                      </td>
                      <td className="px-6 py-4 text-slate-600 font-mono">
                        <div>{t.adminEmail}</div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="font-semibold text-slate-900">{t.adminName || '—'}</div>
                        <div className="text-slate-600 font-mono">{tenantMobileOf(t) || '—'}</div>
                      </td>
                      <td className="px-6 py-4">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                            t.locationAccessMode === 'multi'
                              ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {t.locationAccessMode === 'multi' ? `Multi-Location (${t.locationLimit} max)` : 'Single Location (1 max)'}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <div className="text-xs font-bold text-slate-900">{t.currentPlanName || 'Starter Single'}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {t.subscriptionExpiresAt
                            ? `Expires: ${new Date(t.subscriptionExpiresAt).toLocaleDateString()}`
                            : t.trialExpiresAt
                            ? `Trial Ends: ${new Date(t.trialExpiresAt).toLocaleDateString()}`
                            : 'Not Activated'}
                        </div>
                        {t.lastPayment && (
                          <div className="text-[10px] text-emerald-700 font-mono mt-0.5">
                            Paid ₹{t.lastPayment.amountINR} ({t.lastPayment.paymentType})
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                            t.status === 'active'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : t.status === 'trial_active'
                              ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              : t.status === 'suspended'
                              ? 'bg-rose-50 text-rose-800 border-rose-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {t.status === 'trial_pending_payment'
                            ? 'Pending ₹11 Trial'
                            : t.status === 'trial_active'
                            ? '7-Day Trial Active'
                            : t.status === 'trial_expired'
                            ? 'Trial Expired (Grace)'
                            : t.status === 'expired_wiped'
                            ? 'Expired & Wiped'
                            : t.status === 'active'
                            ? 'Active Paid'
                            : t.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-center font-bold text-slate-900">{t.userCount ?? 1}</td>
                      
                      {/* shadcn base DropdownMenu — icon-only trigger, portal content (no layout shift) */}
                      <td className="px-6 py-4 text-right">
                        <TenantActionsMenu
                          tenant={t}
                          onImpersonate={() => handleImpersonateTenant(t)}
                          onActivate={() => handleManualActivateSubscription(t)}
                          onEdit={() => openEditModal(t)}
                          onLocation={() => openLocationModal(t)}
                          onTrialLimits={() => openTrialLimitsModal(t)}
                          onToggleStatus={() => handleToggleStatus(t)}
                          onDelete={() => handleDeleteTenant(t)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card List View */}
          <div className="block md:hidden space-y-3">
            {tenants.map((t) => (
              <div key={t._id} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
                <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900">{t.name}</h3>
                    <p className="text-[11px] font-mono text-slate-500">{t.adminEmail}</p>
                    <p className="text-[11px] text-slate-600">
                      {t.adminName ? `${t.adminName} · ` : ''}{tenantMobileOf(t) || 'No mobile on file'}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      t.status === 'active'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : t.status === 'trial_active'
                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                        : t.status === 'suspended'
                        ? 'bg-rose-50 text-rose-800 border-rose-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {t.status === 'trial_active' ? 'Trial' : t.status === 'active' ? 'Active' : t.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Plan & Mode</span>
                    <span className="font-semibold text-slate-800">
                      {t.currentPlanName || 'Starter Single'} ({t.locationAccessMode})
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Expiry</span>
                    <span className="font-semibold text-slate-700">
                      {t.subscriptionExpiresAt
                        ? new Date(t.subscriptionExpiresAt).toLocaleDateString()
                        : t.trialExpiresAt
                        ? new Date(t.trialExpiresAt).toLocaleDateString()
                        : 'Not Activated'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Users</span>
                    <span className="font-semibold text-slate-700">{t.userCount ?? 1}</span>
                  </div>
                  {t.lastPayment && (
                    <div>
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Last Paid</span>
                      <span className="font-bold text-emerald-700">₹{t.lastPayment.amountINR}</span>
                    </div>
                  )}
                </div>

                {/* Mobile Action Buttons */}
                <div className="border-t border-slate-100 pt-2.5 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => window.location.assign(`/superadmin/tenants/${t._id}/360`)}
                    className="flex-1 py-1.5 px-2.5 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl font-bold text-xs hover:bg-indigo-100 transition text-center"
                  >
                    📊 360
                  </button>
                  <button
                    type="button"
                    onClick={() => handleImpersonateTenant(t)}
                    className="flex-1 py-1.5 px-2.5 bg-purple-50 text-purple-700 border border-purple-200 rounded-xl font-bold text-xs hover:bg-purple-100 transition text-center"
                  >
                    🔑 Impersonate
                  </button>
                  <button
                    type="button"
                    onClick={() => handleManualActivateSubscription(t)}
                    className="flex-1 py-1.5 px-2.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl font-bold text-xs hover:bg-emerald-100 transition text-center"
                  >
                    ⚡ Activate
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(t)}
                    className="py-1.5 px-2.5 bg-slate-100 text-slate-700 rounded-xl font-bold text-xs hover:bg-slate-200 transition"
                  >
                    ✏️ Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => openTrialLimitsModal(t)}
                    className="py-1.5 px-2.5 bg-cyan-50 text-cyan-700 border border-cyan-200 rounded-xl font-bold text-xs hover:bg-cyan-100 transition"
                  >
                    ⚙️ Limits
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteTenant(t)}
                    className="py-1.5 px-2 bg-rose-50 text-rose-700 rounded-xl font-bold text-xs hover:bg-rose-100 transition"
                  >
                    🗑️
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Create Admin Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4 text-slate-900 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold">Register New Admin Account</h2>
              <button onClick={resetForm} className="text-slate-400 hover:text-slate-600">
                ✕
              </button>
            </div>

            {error && (
              <div className="text-xs bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-xl font-medium">
                {error}
              </div>
            )}

            {createSuccess ? (
              <div className="space-y-4 bg-emerald-50 border border-emerald-200 p-5 rounded-2xl">
                <div className="text-emerald-900 font-bold text-base">✓ Admin Created & Email Dispatched!</div>
                <p className="text-xs text-slate-600">
                  Login credentials have been dispatched to <strong className="text-slate-900">{createSuccess.email}</strong>.
                </p>

                <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-2">
                  <div className="text-xs text-slate-500">Admin Email: <span className="font-mono text-slate-900 font-bold">{createSuccess.email}</span></div>
                  <div className="text-xs font-mono text-amber-900 flex items-center justify-between">
                    <span>Temp Password: <strong>{createSuccess.tempPassword}</strong></span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(`Email: ${createSuccess.email}\nTemp Password: ${createSuccess.tempPassword}`);
                        alert('Login details copied to clipboard!');
                      }}
                      className="text-xs bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 px-2.5 py-1 rounded transition"
                    >
                      📋 Copy Details
                    </button>
                  </div>
                </div>

                <p className="text-xs text-slate-500">
                  * Admin will be forced to change password upon first login, then must complete ₹11 trial payment to activate trial.
                </p>
                <button
                  onClick={resetForm}
                  className="w-full bg-slate-900 hover:bg-slate-800 text-white py-2.5 rounded-xl font-bold text-xs"
                >
                  Done
                </button>
              </div>
            ) : (
              <form onSubmit={handleCreateAdmin} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Company / Organization Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Metro Car Rentals"
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Email (Mandatory)</label>
                  <input
                    type="email"
                    required
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder="admin@company.com"
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900 font-mono"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Full Name</label>
                    <input
                      type="text"
                      required
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder="e.g. John Doe"
                      className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Phone</label>
                    <input
                      type="text"
                      required
                      value={adminPhone}
                      onChange={(e) => setAdminPhone(e.target.value)}
                      placeholder="e.g. 9876543210"
                      className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    SaaS Subscription Plan Tier (Max Locations Allowed)
                  </label>
                  <select
                    value={selectedPlanCode}
                    onChange={(e) => {
                      const code = e.target.value;
                      setSelectedPlanCode(code);
                      const plan = planOptionsForUi.find((p) => p.code === code);
                      if (plan) {
                        setLocationAccessMode(plan.mode);
                        setLocationLimit(plan.limit);
                      }
                    }}
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900 font-medium focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                  >
                    {planOptionsForUi.map((plan) => (
                      <option key={plan.code} value={plan.code}>
                        {plan.name} — {plan.price} ({plan.badge})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="pt-2 flex justify-end space-x-3">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow disabled:opacity-50"
                  >
                    {submitting ? 'Creating Admin...' : 'Create Admin & Dispatch Email'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Edit Location Access Modal */}
      {showLocationModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4 text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold">Update Location Access ({showLocationModal.name})</h2>
              <button onClick={() => setShowLocationModal(null)} className="text-slate-400 hover:text-slate-600">
                ✕
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                SaaS Subscription Plan Tier (Max Branch Quota)
              </label>
              <select
                value={editPlanCode}
                onChange={(e) => {
                  const code = e.target.value;
                  setEditPlanCode(code);
                  const plan = planOptionsForUi.find((p) => p.code === code);
                  if (plan) {
                    setEditMode(plan.mode);
                    setEditLimit(plan.limit);
                  }
                }}
                className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900 font-medium focus:ring-2 focus:ring-indigo-500 focus:outline-none"
              >
                {planOptionsForUi.map((plan) => (
                  <option key={plan.code} value={plan.code}>
                    {plan.name} — {plan.price} ({plan.badge})
                  </option>
                ))}
              </select>
            </div>

            <div className="pt-2 flex justify-end space-x-3">
              <button
                type="button"
                onClick={() => setShowLocationModal(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                onClick={() => handleUpdateLocationAccess(showLocationModal._id)}
                className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow"
              >
                Save Location Settings
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Tenant Details Modal */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4 text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold">Edit Tenant & Admin Details</h2>
              <button onClick={() => setShowEditModal(null)} className="text-slate-400 hover:text-slate-600">
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveEditTenant} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Company / Organization Name</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Email (Mandatory)</label>
                <input
                  type="email"
                  required
                  value={editAdminEmail}
                  onChange={(e) => setEditAdminEmail(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Mobile Number</label>
                <input
                  type="tel"
                  value={editAdminPhone}
                  onChange={(e) => setEditAdminPhone(e.target.value)}
                  placeholder="e.g. 9876543210"
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  SaaS Subscription Plan Tier (Max Locations Allowed)
                </label>
                <select
                  value={editPlanCode}
                  onChange={(e) => {
                    const code = e.target.value;
                    setEditPlanCode(code);
                    const plan = planOptionsForUi.find((p) => p.code === code);
                    if (plan) {
                      setEditMode(plan.mode);
                      setEditLimit(plan.limit);
                    }
                  }}
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900 font-medium focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                >
                  {planOptionsForUi.map((plan) => (
                    <option key={plan.code} value={plan.code}>
                      {plan.name} — {plan.price} ({plan.badge})
                    </option>
                  ))}
                </select>
              </div>

              <div className="pt-2 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setShowEditModal(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Custom Trial & Expiry Limits Modal */}
      {showTrialLimitsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4 text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold">Custom Trial & Expiry Overrides</h2>
                <p className="text-xs text-slate-500 font-mono mt-0.5">{showTrialLimitsModal.name} ({showTrialLimitsModal.companyId})</p>
              </div>
              <button onClick={() => setShowTrialLimitsModal(null)} className="text-slate-400 hover:text-slate-600">
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveTrialLimits} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Custom Trial Booking Limit
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={customTrialBookings}
                    onChange={(e) => setCustomTrialBookings(e.target.value === '' ? '' : Number(e.target.value))}
                    placeholder="Platform default (10)"
                    className="w-full bg-white border border-slate-300 rounded-xl px-4 py-2 text-xs text-slate-900 font-bold"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Leave blank to inherit global limit (10).
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Custom Trial Vehicle Limit
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={customTrialVehicles}
                    onChange={(e) => setCustomTrialVehicles(e.target.value === '' ? '' : Number(e.target.value))}
                    placeholder="Platform default (3)"
                    className="w-full bg-white border border-slate-300 rounded-xl px-4 py-2 text-xs text-slate-900 font-bold"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Leave blank to inherit global limit (3).
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Custom Trial Driver Limit
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={customTrialDrivers}
                    onChange={(e) => setCustomTrialDrivers(e.target.value === '' ? '' : Number(e.target.value))}
                    placeholder="Platform default (2)"
                    className="w-full bg-white border border-slate-300 rounded-xl px-4 py-2 text-xs text-slate-900 font-bold"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Leave blank to inherit global limit (2).
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Custom Trial Branch Limit
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={customTrialBranches}
                    onChange={(e) => setCustomTrialBranches(e.target.value === '' ? '' : Number(e.target.value))}
                    placeholder="Platform default (1)"
                    className="w-full bg-white border border-slate-300 rounded-xl px-4 py-2 text-xs text-slate-900 font-bold"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Leave blank to inherit global limit (1).
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Custom Trial Staff Limit
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={customTrialStaff}
                    onChange={(e) => setCustomTrialStaff(e.target.value === '' ? '' : Number(e.target.value))}
                    placeholder="Platform default (2)"
                    className="w-full bg-white border border-slate-300 rounded-xl px-4 py-2 text-xs text-slate-900 font-bold"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Leave blank to inherit global limit (2).
                  </p>
                </div>
              </div>

              <div className="p-3.5 bg-cyan-50 border border-cyan-200 rounded-xl space-y-1.5">
                <label className="block text-xs font-bold text-slate-700">
                  Extend Trial by N Days
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={extendTrialDays}
                  onChange={(e) => setExtendTrialDays(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="e.g. 7"
                  className="w-full bg-white border border-slate-300 rounded-xl px-4 py-2 text-xs text-slate-900 font-bold"
                />
                <p className="text-[10px] text-slate-500">
                  Pushes <strong>trialExpiresAt</strong> forward and revives an
                  expired/frozen trial immediately. Leave blank to keep the current expiry.
                </p>
              </div>

              <div className="space-y-3 pt-2">
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold text-slate-900">Manually Force Freeze Mode</div>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      Puts this tenant in read-only Freeze Mode immediately. Data remains intact.
                    </p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isFrozenOverride}
                      onChange={(e) => setIsFrozenOverride(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-cyan-600"></div>
                  </label>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold text-slate-900">Bypass Hard Lockout Exemption</div>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      Allows this tenant to continue write operations even after the grace period expires.
                    </p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isLockoutBypassed}
                      onChange={(e) => setIsLockoutBypassed(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-indigo-600"></div>
                  </label>
                </div>
              </div>

              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] text-emerald-800 flex items-center gap-2">
                <span>🛡️</span>
                <span>Tenant historical data is always 100% preserved. Upgrades will immediately restore standard quotas.</span>
              </div>

              <div className="pt-2 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setShowTrialLimitsModal(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTrialLimits}
                  className="px-5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-bold shadow disabled:opacity-50"
                >
                  {savingTrialLimits ? 'Saving...' : 'Save Tenant Overrides'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
