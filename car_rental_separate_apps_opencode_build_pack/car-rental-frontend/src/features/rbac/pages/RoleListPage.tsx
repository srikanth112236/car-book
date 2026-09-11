import { useState } from 'react';
import { useCan } from '@/app/permissions';
import { useSaveRole } from '@/features/rbac/hooks/useRoles';
import { RoleTable } from '@/features/rbac/components/RoleTable';
import { RoleForm } from '@/features/rbac/components/RoleForm';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Modal } from '@/shared/components/ui/Modal';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';

import { useBranchStore } from '@/app/branch-store';

export function RoleListPage() {
  const can = useCan();
  const canManage = can('roles.manage');
  const [creating, setCreating] = useState(false);
  const { activeBranchName } = useBranchStore();
  const { mutate, isPending } = useSaveRole(() => setCreating(false));

  if (!can('roles.view')) return <AccessDenied permission="roles.view" />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Roles & Access Control Matrix"
        description={`Bundle permissions into reusable roles — Active Hub: ${activeBranchName}`}
        actions={
          <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
            📍 Hub: {activeBranchName}
          </span>
        }
      />
      <RoleTable onCreate={() => setCreating(true)} />
      <Modal open={creating} onClose={() => setCreating(false)} title="New role" wide>
        <RoleForm onSave={(input) => mutate({ input })} saving={isPending} canEdit={canManage} />
      </Modal>
    </div>
  );
}
