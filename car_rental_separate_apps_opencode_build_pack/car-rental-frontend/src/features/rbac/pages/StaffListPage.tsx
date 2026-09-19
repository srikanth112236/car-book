import { useState, useMemo, useEffect } from 'react';
import { useCan } from '@/app/permissions';
import { useStaffList } from '@/features/rbac/hooks/useStaff';
import { StaffTable } from '@/features/rbac/components/StaffTable';
import { StaffForm } from '@/features/rbac/components/StaffForm';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Drawer } from '@/shared/components/ui/Drawer';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import type { StaffMember } from '@/features/rbac/types';
import { useBranchStore } from '@/app/branch-store';

import { Modal } from '@/shared/components/ui/Modal';

export function StaffListPage() {
  const can = useCan();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<StaffMember | undefined>();
  const [creating, setCreating] = useState(false);
  const [createdCredentials, setCreatedCredentials] = useState<any | null>(null);

  const { activeBranchId, activeBranchName } = useBranchStore();
  const { data, isLoading, error, refetch } = useStaffList(page);

  // Phase 5 harden: credentials shown once — auto-clear after 60s (copy only, never stored).
  useEffect(() => {
    if (!createdCredentials) return;
    const t = setTimeout(() => setCreatedCredentials(null), 60000);
    return () => clearTimeout(t);
  }, [createdCredentials]);

  const filteredStaff = useMemo(() => {
    const list = data?.data ?? [];
    if (activeBranchId === 'all') return list;

    // Staff carry branchIds[] (legacy docs may only have branchId).
    return list.filter((member: any) => {
      const ids: string[] = Array.isArray(member.branchIds) && member.branchIds.length > 0
        ? member.branchIds
        : member.branchId
          ? [member.branchId]
          : [];
      // Global-access members appear under every hub; restricted ones only theirs.
      if (member.allBranches) return true;
      if (ids.length === 0) return false;
      return ids.some((id) => String(id).toLowerCase() === activeBranchId.toLowerCase());
    });
  }, [data, activeBranchId]);

  const handleDone = (result?: any) => {
    setCreating(false);
    setEditing(undefined);
    if (result && result.tempPassword) {
      setCreatedCredentials(result);
    }
  };

  const handleCopyCredentials = () => {
    if (!createdCredentials) return;
    const text = `Staff Account Credentials:\nEmail: ${createdCredentials.email}\nTemporary Password: ${createdCredentials.tempPassword}\nLogin Portal: ${window.location.origin}/login`;
    navigator.clipboard.writeText(text);
    alert('📋 Credentials copied to clipboard!');
  };

  if (!can('users.view')) return <AccessDenied permission="users.view" />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Team & Staff Accounts"
        description={`Manage operational staff accounts, assigned roles, and location access — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            {can('users.manage') ? <Button onClick={() => setCreating(true)}>Add member</Button> : undefined}
          </div>
        }
      />
      <StaffTable
        data={filteredStaff}
        meta={data?.meta}
        loading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        onEdit={setEditing}
        page={page}
        onPage={setPage}
      />
      <Drawer open={creating || Boolean(editing)} onClose={() => { setCreating(false); setEditing(undefined); }} title={editing ? 'Edit member' : 'Add member'}>
        <StaffForm member={editing} onDone={handleDone} />
      </Drawer>

      {/* Staff Account Created - Credentials Modal Popup */}
      <Modal
        open={Boolean(createdCredentials)}
        onClose={() => setCreatedCredentials(null)}
        title="🎉 Staff Member Added Successfully"
      >
        {createdCredentials && (
          <div className="space-y-4 text-slate-800">
            <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-2xl flex items-start gap-3">
              <span className="text-2xl">🔑</span>
              <div>
                <h4 className="font-extrabold text-emerald-950 text-sm">Temporary Access Credentials Issued</h4>
                <p className="text-xs text-emerald-800 mt-0.5">
                  Share these temporary credentials with <strong>{createdCredentials.name}</strong>. They will be required to set a new secure password upon their first login.
                  Copy now — this panel auto-clears in 60 seconds and credentials are never stored.
                </p>
              </div>
            </div>

            <div className="bg-slate-900 text-slate-100 p-4 rounded-2xl space-y-3 shadow-inner">
              <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                <span className="text-xs font-medium text-slate-400">Staff Name</span>
                <span className="text-sm font-bold text-white">{createdCredentials.name}</span>
              </div>
              <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                <span className="text-xs font-medium text-slate-400">Login Email</span>
                <span className="text-sm font-bold text-amber-400 font-mono">{createdCredentials.email}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-xs font-medium text-slate-400">Temporary Password</span>
                <span className="text-sm font-black text-emerald-400 font-mono tracking-wider bg-slate-950 px-3 py-1 rounded-lg border border-slate-800">
                  {createdCredentials.tempPassword}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={handleCopyCredentials}>
                📋 Copy Credentials
              </Button>
              <Button onClick={() => setCreatedCredentials(null)}>
                Done & Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
