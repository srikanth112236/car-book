import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { PermissionMatrix } from './PermissionMatrix';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import type { Role } from '@/features/rbac/types';

const schema = z.object({
  name: z.string().min(1, 'Name is required'),
  description: z.string().optional(),
});

export function RoleForm({
  role,
  onSave,
  saving,
  canEdit,
}: {
  role?: Role;
  onSave: (input: { name: string; description?: string; permissions: string[] }) => void;
  saving: boolean;
  canEdit: boolean;
}) {
  const [permissions, setPermissions] = useState<string[]>(role?.permissions ?? []);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { name: role?.name ?? '', description: role?.description ?? '' },
  });

  const toggle = (p: string) =>
    setPermissions((sel) => (sel.includes(p) ? sel.filter((x) => x !== p) : [...sel, p]));

  return (
    <form onSubmit={handleSubmit((v) => onSave({ ...v, permissions }))} className="space-y-5" noValidate>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="role-name" className="field-label">Role name</label>
          <Input id="role-name" disabled={!canEdit} error={errors.name?.message} {...register('name')} />
        </div>
        <div>
          <label htmlFor="role-desc" className="field-label">Description</label>
          <Textarea id="role-desc" disabled={!canEdit} {...register('description')} />
        </div>
      </div>
      <PermissionMatrix selected={permissions} onToggle={toggle} disabled={!canEdit} />
      {canEdit && (
        <div className="flex justify-end">
          <Button type="submit" loading={saving}>
            {role ? 'Save role' : 'Create role'}
          </Button>
        </div>
      )}
    </form>
  );
}
