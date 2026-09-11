import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRoles } from '@/features/rbac/hooks/useRoles';
import { useSaveStaff } from '@/features/rbac/hooks/useStaff';
import { useBranches } from '@/features/settings/hooks/useSettings';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { PhoneInput } from '@/shared/components/ui/PhoneInput';
import { Select } from '@/shared/components/ui/Select';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import { phoneSchema, emailSchema } from '@/shared/utils/validation';
import type { StaffMember } from '@/features/rbac/types';

const schema = z.object({
  name: z.string().min(1, 'Name is required'),
  email: emailSchema,
  phone: phoneSchema,
  password: z.string().optional(),
  status: z.enum(['active', 'inactive', 'suspended']),
  roleId: z.string().optional(),
  allBranches: z.boolean(),
});

type FormValues = z.infer<typeof schema>;

export function StaffForm({ member, onDone }: { member?: StaffMember; onDone: (data?: any) => void }) {
  const { data: roles } = useRoles();
  const { data: branches } = useBranches();
  const { mutate, isPending } = useSaveStaff(onDone);

  const initialBranchId = member?.branchIds?.[0] || member?.branchId || branches?.[0]?._id || '';
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);

  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, touchedFields },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: member?.name ?? '',
      email: member?.email ?? '',
      phone: member?.phone ?? '+91 ',
      status: member?.status ?? 'active',
      roleId: member?.roleIds?.[0] ?? '',
      allBranches: member?.allBranches ?? true,
    },
  });

  const allBranches = watch('allBranches');

  const submit = (v: FormValues) => {
    const branchToSave = selectedBranchId || branches?.[0]?._id || '';
    mutate({
      id: member?._id,
      input: {
        name: v.name,
        email: v.email,
        phone: v.phone,
        password: v.password || undefined,
        status: v.status,
        roleIds: v.roleId ? [v.roleId] : [],
        allBranches: v.allBranches,
        branchIds: v.allBranches ? [] : [branchToSave],
        branchId: v.allBranches ? undefined : branchToSave,
      },
    });
  };

  return (
    <form onSubmit={handleSubmit(submit)} className="space-y-4" noValidate>
      <div>
        <label htmlFor="st-name" className="field-label">Name *</label>
        <Input
          id="st-name"
          error={errors.name?.message}
          success={touchedFields.name && !errors.name ? true : undefined}
          {...register('name')}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="st-email" className="field-label">Email *</label>
          <Input
            id="st-email"
            type="email"
            error={errors.email?.message}
            success={touchedFields.email && !errors.email ? true : undefined}
            {...register('email')}
          />
        </div>
        <div>
          <label htmlFor="st-phone" className="field-label">Phone (+91) *</label>
          <Controller
            name="phone"
            control={control}
            render={({ field }) => (
              <PhoneInput
                id="st-phone"
                value={field.value}
                onChange={field.onChange}
                error={errors.phone?.message}
                success={touchedFields.phone && !errors.phone ? true : undefined}
              />
            )}
          />
        </div>
      </div>
      {!member && (
        <div>
          <label htmlFor="st-pass" className="field-label">Password</label>
          <Input
            id="st-pass"
            type="password"
            autoComplete="new-password"
            placeholder="Minimum 8 characters"
            {...register('password')}
          />
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="st-status" className="field-label">Status</label>
          <Controller
            name="status"
            control={control}
            render={({ field }) => (
              <Select
                id="st-status"
                value={field.value}
                onChange={field.onChange}
                options={[
                  { value: 'active', label: 'Active' },
                  { value: 'inactive', label: 'Inactive' },
                  { value: 'suspended', label: 'Suspended' },
                ]}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="st-role" className="field-label">Role</label>
          <Controller
            name="roleId"
            control={control}
            render={({ field }) => (
              <Select
                id="st-role"
                placeholder="No role"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={(roles ?? []).map((r) => ({ value: r._id, label: r.name }))}
              />
            )}
          />
        </div>
      </div>

      <div className="space-y-2 pt-2 border-t border-slate-200">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold text-slate-800">
          <Checkbox checked={allBranches} onChange={(e) => setValue('allBranches', e.target.checked)} />
          Access to all operating branches (Global Admin Access)
        </label>

        {!allBranches && (
          <div className="space-y-1.5 bg-amber-50 p-4 rounded-xl border border-amber-200 text-xs">
            <label htmlFor="st-assigned-branch" className="field-label text-amber-900 font-bold block">
              Assign Specific Operating Location Hub *
            </label>
            <Select
              id="st-assigned-branch"
              value={selectedBranchId}
              onChange={(val) => setSelectedBranchId(val)}
              options={(branches ?? []).map((b) => ({
                value: b._id,
                label: `📍 ${b.name} ${b.code ? `(${b.code})` : ''}`,
              }))}
            />
            <p className="text-[11px] text-amber-800">
              ⚡ Staff member will be restricted to accessing and performing activities ONLY for this assigned location.
            </p>
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={isPending}>
          {member ? 'Save changes' : 'Create member'}
        </Button>
      </div>
    </form>
  );
}
