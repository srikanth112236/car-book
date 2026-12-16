import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@/lib/zod-resolver';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import type { RentalPackage } from '@/features/bookings/types';
import { legacyTripTypeLabel } from '@/features/catalog/taxonomy';

const schema = z.object({
  name: z.string().min(1, 'Plan name is required'),
  vehicleCategory: z.string().min(1, 'Category is required'),
  tripType: z.string().optional(),
  hours: z.coerce.number().min(0, 'Base hours required'),
  km: z.coerce.number().min(0, 'Base KM required'),
  basePrice: z.coerce.number().min(0, 'Base price required'),
  extraKmRate: z.coerce.number().min(0, 'Extra KM rate required'),
  extraHourRate: z.coerce.number().min(0, 'Extra hour rate required'),
  driverAllowance: z.coerce.number().optional(),
  driverPerDay: z.coerce.number().min(0, 'Driver per-day rate required'),
  active: z.boolean().default(true),
});

export type PackageFormValues = z.infer<typeof schema>;

const CATEGORIES = ['Hatchback', 'Sedan', 'SUV', 'Luxury', 'Tempo', 'Bus'];

// Values are the exact legacy wire labels stored on packages; labels are UI copy.
const TRIP_TYPES = [
  { value: '', label: 'All Trip Types (Default)' },
  { value: legacyTripTypeLabel('outstation-oneway') ?? 'Outstation One Way', label: '🚕 One Way' },
  { value: legacyTripTypeLabel('outstation-roundtrip') ?? 'Outstation Roundtrip', label: '🔄 Round Trip' },
  { value: legacyTripTypeLabel('local-hourly') ?? 'Local Rental (Hourly)', label: '⏱️ Local Hourly' },
  { value: legacyTripTypeLabel('airport-transfer') ?? 'Airport Transfer', label: '✈️ Airport Transfer' },
];

export function PackageForm({
  pkg,
  onSave,
  saving,
}: {
  pkg?: RentalPackage;
  onSave: (values: PackageFormValues) => void;
  saving: boolean;
}) {
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<PackageFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: pkg?.name ?? '',
      vehicleCategory: pkg?.vehicleCategory ?? 'Sedan',
      tripType: pkg?.tripType ?? '',
      hours: pkg?.hours ?? 8,
      km: pkg?.km ?? 200,
      basePrice: pkg?.basePrice ?? 0,
      extraKmRate: pkg?.extraKmRate ?? 0,
      extraHourRate: pkg?.extraHourRate ?? 0,
      driverAllowance: pkg?.driverAllowance ?? 0,
      driverPerDay: pkg?.driverPerDay ?? 0,
      active: pkg?.active ?? true,
    },
  });

  return (
    <form onSubmit={handleSubmit((v) => onSave(v))} className="space-y-4" noValidate>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="pk-name" className="field-label">Plan name *</label>
          <Input id="pk-name" placeholder="SUV 8H / 200KM" error={errors.name?.message} {...register('name')} />
        </div>
        <div>
          <label htmlFor="pk-cat" className="field-label">Vehicle category *</label>
          <Controller
            name="vehicleCategory"
            control={control}
            render={({ field }) => (
              <Select
                id="pk-cat"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={CATEGORIES.map((c) => ({ value: c, label: c }))}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="pk-trip" className="field-label">Trip category / Service type</label>
          <Controller
            name="tripType"
            control={control}
            render={({ field }) => (
              <Select
                id="pk-trip"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={TRIP_TYPES}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="pk-base" className="field-label">Base price (₹) *</label>
          <Input id="pk-base" type="number" min={0} error={errors.basePrice?.message} {...register('basePrice')} />
        </div>
        <div>
          <label htmlFor="pk-hours" className="field-label">Base hours included *</label>
          <Input id="pk-hours" type="number" min={0} error={errors.hours?.message} {...register('hours')} />
        </div>
        <div>
          <label htmlFor="pk-km" className="field-label">Base KM included *</label>
          <Input id="pk-km" type="number" min={0} error={errors.km?.message} {...register('km')} />
        </div>
        <div>
          <label htmlFor="pk-xkm" className="field-label">Extra KM rate (₹/km) *</label>
          <Input id="pk-xkm" type="number" min={0} error={errors.extraKmRate?.message} {...register('extraKmRate')} />
        </div>
        <div>
          <label htmlFor="pk-xhr" className="field-label">Extra hour rate (₹/hr) *</label>
          <Input id="pk-xhr" type="number" min={0} error={errors.extraHourRate?.message} {...register('extraHourRate')} />
        </div>
        <div>
          <label htmlFor="pk-driver" className="field-label">Driver allowance (₹ flat)</label>
          <Input id="pk-driver" type="number" min={0} {...register('driverAllowance')} />
        </div>
        <div>
          <label htmlFor="pk-driver-day" className="field-label">Driver charges per day (₹)</label>
          <Input id="pk-driver-day" type="number" min={0} error={errors.driverPerDay?.message} {...register('driverPerDay')} />
        </div>
        <div className="sm:col-span-2">
          <Controller
            name="active"
            control={control}
            render={({ field }) => (
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ink-soft">
                <Checkbox checked={field.value} onChange={(e) => field.onChange(e.target.checked)} />
                Active — visible in the booking wizard
              </label>
            )}
          />
        </div>
      </div>
      <p className="rounded-md bg-brand-50 p-3 text-xs text-brand-700">
        How it prices: base covers the included hours + KM. Anything beyond is billed at the extra
        rates, driver allowance plus per-day driver charges × trip days, then tax.
      </p>
      <div className="flex justify-end">
        <Button type="submit" loading={saving}>
          {pkg ? 'Save plan' : 'Create plan'}
        </Button>
      </div>
    </form>
  );
}
