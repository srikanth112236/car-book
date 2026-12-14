import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useCan } from '@/app/permissions';
import { useBranches, useSaveBranch } from '@/features/settings/hooks/useSettings';
import { useStaffList } from '@/features/rbac/hooks/useStaff';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { PhoneInput } from '@/shared/components/ui/PhoneInput';
import { Switch } from '@/shared/components/ui/Switch';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import type { Branch } from '@/features/settings/api/settings.api';
import { useBranchStore } from '@/app/branch-store';
import { BranchConfigDrawer } from '@/features/settings/components/BranchConfigDrawer';
import { api } from '@/lib/api-client';
import { readPersistedSession } from '@/app/store';

const schema = z.object({
  name: z.string().min(1, 'Name is required'),
  code: z.string().optional(),
  address: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email('Enter a valid email').optional().or(z.literal('')),
  active: z.boolean().default(true),
  allowSettingsAccess: z.boolean().default(true),
  timezone: z.string().optional(),
  parentBranchId: z.string().optional(),
  invoicePrefix: z.string().optional(),
});

export function BranchesPage() {
  const can = useCan();
  const navigate = useNavigate();
  const [editing, setEditing] = useState<Branch | 'new' | null>(null);
  const [configBranch, setConfigBranch] = useState<Branch | null>(null);
  const [transferFrom, setTransferFrom] = useState<any | null>(null);
  const [transferTarget, setTransferTarget] = useState('');
  const [transferEntities, setTransferEntities] = useState<string[]>(['bookings', 'customers', 'vehicles', 'drivers', 'invoices', 'payments', 'quotes', 'subscriptions']);
  const [transferStaff, setTransferStaff] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferRequests, setTransferRequests] = useState<any[]>([]);
  const [transferDecisionBusy, setTransferDecisionBusy] = useState<string | null>(null);
  const { activeBranchName, activeBranchId, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = useBranches();
  const { data: staffListRes } = useStaffList(1);
  const [subData, setSubData] = useState<any>(null);

  const staffMembers = staffListRes?.data ?? [];
  const canManage = can('settings.manage') || can('users.manage');

  const loadTransferRequests = async () => {
    const session = readPersistedSession();
    if (!session?.accessToken) return;
    try {
      const rows = await api<any[]>('/branch-transfers?status=Pending', { token: session.accessToken });
      setTransferRequests(Array.isArray(rows) ? rows : []);
    } catch {
      setTransferRequests([]);
    }
  };

  useEffect(() => {
    const session = readPersistedSession();
    if (session?.accessToken) {
      api<any>('/saas/my-subscription', { token: session.accessToken })
        .then(setSubData)
        .catch(() => {});
      void loadTransferRequests();
    }
  }, []);

  if (!can('settings.manage') && !can('vehicles.view') && !can('bookings.view')) {
    return <AccessDenied permission="settings.manage" />;
  }

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  const allBranchesList = data ?? [];

  // Filter branches based on selected hub in top navigation
  const filteredBranches = allBranchesList.filter((b: any) => {
    if (activeBranchId === 'all') return true;
    const bId = String(b._id || b.id || '').toLowerCase();
    const targetId = String(activeBranchId).toLowerCase();
    if (bId === targetId) return true;

    const bCity = (b.city || b.name || '').toLowerCase();
    const targetCity = activeCity.toLowerCase();
    if (bCity && targetCity && (bCity.includes(targetCity) || targetCity.includes(bCity))) {
      return true;
    }
    return false;
  });

  const quota = subData?.quotaUsage;
  const isSingleLocation = subData?.tenant?.locationAccessMode === 'single' || quota?.branchLimit === 1;
  const currentBranchCount = allBranchesList.length;
  const maxLimit = quota?.branchLimit ?? (isSingleLocation ? 1 : 5);
  const isLimitReached = currentBranchCount >= maxLimit;

  const handleNewBranch = () => {
    if (!canManage) return;
    if (isLimitReached) {
      if (confirm(`🔒 Location Access Quota Limit Reached (${currentBranchCount}/${maxLimit} Branches allowed on current plan).\n\nWould you like to upgrade your SaaS subscription to Pro, Gold, or Enterprise for additional branch locations?`)) {
        navigate('/admin/saas-billing');
      }
      return;
    }
    setEditing('new');
  };

  const handleDeleteBranch = async (branch: any) => {
    if (!canManage) return;
    if (branch.isDefault) {
      alert('⭐ Primary Default Location Hub cannot be deleted.');
      return;
    }
    if (!confirm(`Are you sure you want to delete branch "${branch.name}"?`)) return;

    try {
      const session = readPersistedSession();
      await api(`/branches/${branch._id}`, { method: 'DELETE', token: session?.accessToken });
      alert('Branch deleted successfully');
      useBranchStore.getState().fetchBranches();
      refetch();
    } catch (err: any) {
      alert(err?.message || 'Failed to delete branch');
    }
  };

  const openTransfer = (branch: any) => {
    setTransferFrom(branch);
    setTransferTarget('');
    setTransferStaff(false);
    setTransferEntities(['bookings', 'customers', 'vehicles', 'drivers', 'invoices', 'payments', 'quotes', 'subscriptions']);
  };

  const handleTransfer = async () => {
    if (!transferFrom || !transferTarget) return;
    if (!confirm(`Submit a transfer request from "${transferFrom.name}" to the target branch? A tenant admin must approve it before any records move.`)) return;
    setTransferBusy(true);
    try {
      const session = readPersistedSession();
      const result: any = await api(`/branches/${transferFrom._id}/transfer`, {
        method: 'POST',
        token: session?.accessToken,
        body: { targetBranchId: transferTarget, entities: transferEntities, moveStaff: transferStaff },
      });
      alert(result?.message || 'Transfer request submitted for approval.');
      setTransferFrom(null);
      await loadTransferRequests();
    } catch (err: any) {
      alert(err?.message || 'Branch transfer request failed');
    } finally {
      setTransferBusy(false);
    }
  };

  const approveTransfer = async (request: any) => {
    if (!confirm(`Approve ${request.requestNumber} and move the listed records? This executes the transfer.`)) return;
    setTransferDecisionBusy(String(request._id));
    try {
      const session = readPersistedSession();
      await api(`/branch-transfers/${request._id}/approve`, {
        method: 'POST',
        token: session?.accessToken,
      });
      alert('Branch transfer completed');
      await loadTransferRequests();
      refetch();
      useBranchStore.getState().fetchBranches();
    } catch (err: any) {
      alert(err?.message || 'Could not approve transfer');
    } finally {
      setTransferDecisionBusy(null);
    }
  };

  const rejectTransfer = async (request: any) => {
    const reason = prompt(`Rejection reason for ${request.requestNumber}?`);
    if (reason === null) return;
    setTransferDecisionBusy(String(request._id));
    try {
      const session = readPersistedSession();
      await api(`/branch-transfers/${request._id}/reject`, {
        method: 'POST',
        token: session?.accessToken,
        body: { reason },
      });
      alert('Transfer request rejected');
      await loadTransferRequests();
    } catch (err: any) {
      alert(err?.message || 'Could not reject transfer');
    } finally {
      setTransferDecisionBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* SaaS Location Access Quota Banner */}
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-amber-900 shadow-xs">
        <div className="flex items-center gap-2">
          <span className="text-base">📍</span>
          <div>
            <p className="font-extrabold text-slate-900">
              SaaS Location Access Quota ({currentBranchCount} / {maxLimit === 999999 ? 'Unlimited' : maxLimit} Branches Used)
            </p>
            <p className="text-slate-600 mt-0.5">
              Primary Default Hub is non-deletable. Displaying {activeBranchId === 'all' ? 'All Company Hubs' : `Active Hub: ${activeBranchName}`}.
            </p>
          </div>
        </div>
        {canManage && (
          <Button
            size="sm"
            onClick={() => navigate('/admin/saas-billing')}
            className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shrink-0"
          >
            Upgrade SaaS Plan →
          </Button>
        )}
      </div>

      <PageHeader
        title="Branches Hub Manager"
        description={`Physical operating hubs & staff access — View: ${activeBranchId === 'all' ? 'All Branches' : activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Selected: {activeBranchName}
            </span>
            {canManage && (
              <Button onClick={handleNewBranch}>
                {isLimitReached ? `🔒 Limit Reached (${currentBranchCount}/${maxLimit})` : '+ New branch'}
              </Button>
            )}
          </div>
        }
      />

      {filteredBranches.length === 0 ? (
        <EmptyState
          title={activeBranchId === 'all' ? 'No branches found' : `No data for ${activeBranchName}`}
          description={
            activeBranchId === 'all'
              ? 'Add branches to operate across multiple city locations.'
              : 'Select "All Cities & Multi-Branch View" or pick a different hub from the top selector.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredBranches.map((b: any) => {
            const assignedCount = (b.assignedStaffIds || []).length;
            return (
              <Card key={b._id}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="flex items-center gap-2 flex-wrap">
                      {b.name}
                      {b.isDefault && (
                        <span className="px-2 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 font-black text-[10px] uppercase rounded-full shadow-2xs">
                          ⭐ Primary Default Hub
                        </span>
                      )}
                    </CardTitle>
                  </div>
                  <Badge tone={b.active ? 'ok' : 'neutral'}>{b.active ? 'Active' : 'Off'}</Badge>
                </div>
                {[b.code && `Code: ${b.code}`, b.phone, b.address].filter(Boolean).map((line) => (
                  <p key={line} className="mt-1 text-sm text-ink-soft">{line}</p>
                ))}

                {/* Assigned Staff & Settings Access Badges */}
                <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1 text-slate-600 font-medium bg-slate-100 px-2 py-1 rounded-md">
                    👥 <strong>{assignedCount}</strong> Staff Assigned
                  </span>
                  {b.allowSettingsAccess !== false ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md font-bold text-[11px]">
                      ⚙️ Settings Enabled
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md font-bold text-[11px]">
                      🔒 Settings Disabled
                    </span>
                  )}
                </div>

                {canManage && (
                  <div className="mt-3 border-t border-line pt-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Button variant="secondary" size="sm" onClick={() => setEditing(b)}>
                        Edit
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => setConfigBranch(b)}>
                        Config
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => openTransfer(b)}>
                        Transfer
                      </Button>
                    </div>
                    {b.isDefault ? (
                      <span className="text-[11px] text-slate-400 font-semibold italic">🔒 Non-deletable default</span>
                    ) : (
                      <Button variant="secondary" size="sm" className="text-rose-600 hover:bg-rose-50" onClick={() => handleDeleteBranch(b)}>
                        Delete
                      </Button>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
      {canManage && transferRequests.length > 0 && (
        <Card>
          <CardTitle>Pending branch transfers</CardTitle>
          <div className="mt-3 space-y-2">
            {transferRequests.map((request) => (
              <div key={request._id} className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-ink">{request.requestNumber}</div>
                    <div className="text-xs text-ink-soft">
                      {request.sourceBranch?.name ?? request.sourceBranchId} →{' '}
                      {request.targetBranch?.name ?? request.targetBranchId}
                    </div>
                  </div>
                  <Badge tone="warn">Pending approval</Badge>
                </div>
                <div className="mt-2 text-xs text-ink-soft">
                  Records: {Object.entries(request.counts ?? {}).map(([key, count]) => `${key} ${count}`).join(' · ') || 'none'}
                </div>
                <div className="mt-1 text-xs text-ink-mute">
                  Requested by {request.requestedByName || request.requestedBy} on{' '}
                  {request.requestedAt ? new Date(request.requestedAt).toLocaleString() : '—'}
                </div>
                <div className="mt-2 flex gap-2">
                  <Button
                    size="sm"
                    loading={transferDecisionBusy === String(request._id)}
                    onClick={() => void approveTransfer(request)}
                  >
                    Approve &amp; execute
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={transferDecisionBusy === String(request._id)}
                    onClick={() => void rejectTransfer(request)}
                  >
                    Reject
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
      {canManage && (
        <Drawer open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'New branch' : 'Edit branch'}>
          {editing && (
            <BranchForm
              branch={editing === 'new' ? undefined : editing}
              staffMembers={staffMembers}
              branches={allBranchesList}
              onDone={() => {
                setEditing(null);
                useBranchStore.getState().fetchBranches();
                refetch();
              }}
            />
          )}
        </Drawer>
      )}

      <Drawer open={Boolean(configBranch)} onClose={() => setConfigBranch(null)} title={`Branch configuration — ${configBranch?.name ?? ''}`}>
        {configBranch && (
          <BranchConfigDrawer
            branch={configBranch}
            branches={allBranchesList}
            onClose={() => {
              setConfigBranch(null);
              refetch();
            }}
          />
        )}
      </Drawer>

      <Drawer open={Boolean(transferFrom)} onClose={() => setTransferFrom(null)} title="Transfer branch records">
        {transferFrom && (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Source: <strong>{transferFrom.name}</strong>. The target must be another active branch in this company.
          This creates an approval request; no records move until an authorized approver executes it.
            </div>
            <div>
              <label className="field-label">Target branch</label>
              <select
                value={transferTarget}
                onChange={(e) => setTransferTarget(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Select target branch</option>
                {allBranchesList
                  .filter((b: any) => String(b._id) !== String(transferFrom._id))
                  .map((b: any) => <option key={b._id} value={b._id}>{b.name}</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <span className="field-label">Records to transfer</span>
              {['bookings', 'customers', 'vehicles', 'drivers', 'invoices', 'payments', 'quotes', 'subscriptions'].map((entity) => (
                <label key={entity} className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={transferEntities.includes(entity)}
                    onChange={(e) => setTransferEntities((prev) =>
                      e.target.checked ? [...prev, entity] : prev.filter((x) => x !== entity),
                    )}
                  />
                  <span className="capitalize">{entity}</span>
                </label>
              ))}
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input type="checkbox" checked={transferStaff} onChange={(e) => setTransferStaff(e.target.checked)} />
                Move staff branch assignment
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setTransferFrom(null)}>Cancel</Button>
              <Button onClick={handleTransfer} loading={transferBusy} disabled={!transferTarget || (!transferEntities.length && !transferStaff)}>
                Submit for approval
              </Button>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}

function BranchForm({
  branch,
  staffMembers,
  branches,
  onDone,
}: {
  branch?: Branch;
  staffMembers: any[];
  branches: any[];
  onDone: () => void;
}) {
  const { mutate, isPending } = useSaveBranch(onDone);
  const [selectedStaffIds, setSelectedStaffIds] = useState<string[]>(branch?.assignedStaffIds || []);

  const { register, control, handleSubmit, watch, setValue, formState: { errors } } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: branch?.name ?? '',
      code: branch?.code ?? '',
      address: branch?.address ?? '',
      phone: branch?.phone ?? '',
      email: branch?.email ?? '',
      active: branch?.active ?? true,
      allowSettingsAccess: branch?.allowSettingsAccess ?? true,
      timezone: (branch as any)?.timezone ?? 'Asia/Kolkata',
      parentBranchId: (branch as any)?.parentBranchId ?? '',
      invoicePrefix: (branch as any)?.invoicePrefix ?? '',
    },
  });

  const allowSettings = watch('allowSettingsAccess');

  const toggleStaff = (id: string) => {
    setSelectedStaffIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <form
      onSubmit={handleSubmit((v) =>
        mutate({
          id: branch?._id,
          input: {
            ...v,
            email: v.email || undefined,
            assignedStaffIds: selectedStaffIds,
            allowSettingsAccess: v.allowSettingsAccess,
          },
        }),
      )}
      className="space-y-4"
      noValidate
    >
      <div>
        <label htmlFor="br-name" className="field-label">Name *</label>
        <Input id="br-name" error={errors.name?.message} {...register('name')} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="br-code" className="field-label">Code</label>
          <Input id="br-code" placeholder="e.g. HYD-01" {...register('code')} />
        </div>
        <div>
          <label htmlFor="br-phone" className="field-label">Phone (+91)</label>
          <Controller
            name="phone"
            control={control}
            render={({ field }) => (
              <PhoneInput
                id="br-phone"
                value={field.value}
                onChange={field.onChange}
                error={errors.phone?.message}
              />
            )}
          />
        </div>
      </div>
      <div>
        <label htmlFor="br-email" className="field-label">Email</label>
        <Input id="br-email" type="email" error={errors.email?.message} {...register('email')} />
      </div>
      <div>
        <label htmlFor="br-addr" className="field-label">Address</label>
        <Input id="br-addr" placeholder="Main operational hub address" {...register('address')} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="br-timezone" className="field-label">Timezone (IANA)</label>
          <Input id="br-timezone" placeholder="Asia/Kolkata" {...register('timezone')} />
        </div>
        <div>
          <label htmlFor="br-invoice-prefix" className="field-label">Invoice prefix</label>
          <Input id="br-invoice-prefix" placeholder="e.g. HSR-INV" {...register('invoicePrefix')} />
        </div>
      </div>
      <div>
        <label htmlFor="br-parent" className="field-label">Parent branch (optional)</label>
        <select id="br-parent" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" {...register('parentBranchId')}>
          <option value="">No parent (top-level hub)</option>
          {branches.filter((item: any) => String(item._id) !== String(branch?._id || '')).map((item: any) => (
            <option key={item._id} value={item._id}>{item.name}</option>
          ))}
        </select>
      </div>

      {/* Settings Access Enabled Toggle */}
      <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-slate-900 block">Allow Settings Access for Branch Staff</span>
            <p className="text-[11px] text-slate-500">
              When enabled, staff assigned to this branch can access Settings (if role permissions permit).
            </p>
          </div>
          <Switch
            checked={allowSettings}
            onCheckedChange={(checked: boolean) => setValue('allowSettingsAccess', checked)}
          />
        </div>
      </div>

      {/* Assign Available Staff Members */}
      <div className="space-y-2 pt-2 border-t border-slate-200">
        <label className="text-xs font-bold text-slate-900 block">
          Assign Staff Members to this Branch ({selectedStaffIds.length} Selected)
        </label>

        {staffMembers.length === 0 ? (
          <p className="text-xs text-slate-500 italic bg-slate-50 p-3 rounded-lg border border-slate-200">
            No staff members created yet. You can create staff under Team & Roles.
          </p>
        ) : (
          <div className="max-h-48 overflow-y-auto space-y-1.5 p-2 bg-slate-50 border border-slate-200 rounded-xl">
            {staffMembers.map((staff: any) => {
              const checked = selectedStaffIds.includes(staff._id);
              return (
                <div
                  key={staff._id}
                  onClick={() => toggleStaff(staff._id)}
                  className={`flex items-center justify-between p-2 rounded-lg cursor-pointer text-xs transition ${
                    checked ? 'bg-amber-100/70 border border-amber-300 font-bold text-amber-950' : 'bg-white border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-base">👤</span>
                    <div>
                      <span className="font-semibold block">{staff.name}</span>
                      <span className="text-[10px] text-slate-500 font-mono">{staff.email}</span>
                    </div>
                  </div>
                  <Switch checked={checked} onCheckedChange={() => toggleStaff(staff._id)} />
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
        <Button type="submit" loading={isPending}>Save branch</Button>
      </div>
    </form>
  );
}
