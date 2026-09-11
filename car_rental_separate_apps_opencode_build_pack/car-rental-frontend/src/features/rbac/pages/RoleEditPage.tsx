import { useNavigate, useParams } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useRoles, useSaveRole } from '@/features/rbac/hooks/useRoles';
import { RoleForm } from '@/features/rbac/components/RoleForm';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card } from '@/shared/components/ui/Card';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { ErrorState } from '@/shared/components/feedback/ErrorState';

export function RoleEditPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const canManage = can('roles.manage');
  const navigate = useNavigate();
  const { data, isLoading, error, refetch } = useRoles();
  const { mutate, isPending } = useSaveRole(() => navigate('/admin/roles'));
  const role = data?.find((r) => r._id === id);

  if (!can('roles.view')) return <AccessDenied permission="roles.view" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!role) return <ErrorState error={new Error('Role not found')} />;

  return (
    <div className="space-y-5">
      <PageHeader title={role.name} description={role.description ?? 'Role details and permissions.'} />
      <Card>
        <RoleForm
          key={role._id}
          role={role}
          canEdit={canManage}
          saving={isPending}
          onSave={(input) => mutate({ id: role._id, input })}
        />
      </Card>
    </div>
  );
}
