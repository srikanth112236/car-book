import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useCreateCustomer, useUpdateCustomer } from '@/features/customers/hooks/useCustomers';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { PhoneInput } from '@/shared/components/ui/PhoneInput';
import { Textarea } from '@/shared/components/ui/Textarea';
import { phoneSchema, emailRegex } from '@/shared/utils/validation';
import { useBranchStore } from '@/app/branch-store';
import type { Customer } from '@/features/customers/types';

const schema = z.object({
  name: z.string().min(1, 'Name is required'),
  phone: phoneSchema,
  email: z
    .string()
    .optional()
    .refine((val) => !val || emailRegex.test(val), { message: 'Enter a valid email' }),
  address: z.string().optional(),
  notes: z.string().optional(),
});

interface CustomerFormProps {
  onDone: () => void;
  initialData?: Customer | null;
}

export function CustomerForm({ onDone, initialData }: CustomerFormProps) {
  const { activeBranchId, activeCity } = useBranchStore();
  const createMutation = useCreateCustomer(onDone);
  const updateMutation = useUpdateCustomer(initialData?._id ?? '', onDone);

  const isPending = createMutation.isPending || updateMutation.isPending;

  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, touchedFields },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: initialData?.name ?? '',
      phone: initialData?.phone ?? '+91 ',
      email: initialData?.email ?? '',
      address: initialData?.address ?? '',
      notes: initialData?.notes ?? '',
    },
  });

  useEffect(() => {
    if (initialData) {
      reset({
        name: initialData.name,
        phone: initialData.phone,
        email: initialData.email ?? '',
        address: initialData.address ?? '',
        notes: initialData.notes ?? '',
      });
    }
  }, [initialData, reset]);

  const onSubmit = (v: z.infer<typeof schema>) => {
    if (initialData?._id) {
      updateMutation.mutate({
        ...v,
        email: v.email || undefined,
      });
    } else {
      createMutation.mutate({
        ...v,
        email: v.email || undefined,
        branchId: activeBranchId === 'all' ? undefined : activeBranchId,
        city: activeCity,
      });
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="cu-name" className="field-label font-bold text-slate-700">
            Customer Name <span className="text-red-500">*</span>
          </label>
          <Input
            id="cu-name"
            placeholder="e.g. Rahul Sharma"
            error={errors.name?.message}
            success={touchedFields.name && !errors.name ? true : undefined}
            {...register('name')}
          />
        </div>
        <div>
          <label htmlFor="cu-phone" className="field-label font-bold text-slate-700">
            Phone (+91) <span className="text-red-500">*</span>
          </label>
          <Controller
            name="phone"
            control={control}
            render={({ field }) => (
              <PhoneInput
                id="cu-phone"
                value={field.value}
                onChange={field.onChange}
                error={errors.phone?.message}
                success={touchedFields.phone && !errors.phone ? true : undefined}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="cu-email" className="field-label font-bold text-slate-700">
            Email Address
          </label>
          <Input
            id="cu-email"
            type="email"
            placeholder="customer@gmail.com"
            error={errors.email?.message}
            success={touchedFields.email && !errors.email ? true : undefined}
            {...register('email')}
          />
        </div>
        <div>
          <label htmlFor="cu-address" className="field-label font-bold text-slate-700">
            Address / City
          </label>
          <Input id="cu-address" placeholder="Full street address" {...register('address')} />
        </div>
      </div>

      <div>
        <label htmlFor="cu-notes" className="field-label font-bold text-slate-700">
          Notes & Preferences
        </label>
        <Textarea id="cu-notes" placeholder="Special requirements, corporate account details, etc." {...register('notes')} />
      </div>

      <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
        <Button type="button" variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={isPending} className="bg-teal-600 hover:bg-teal-700 text-white font-bold">
          {initialData ? 'Update Customer' : 'Create Customer'}
        </Button>
      </div>
    </form>
  );
}
