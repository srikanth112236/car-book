import { useMemo } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@/lib/zod-resolver';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import type { RentalPackage } from '@/features/bookings/types';
import type { ServiceOffering } from '@/features/catalog/api/service-offerings.api';
import {
  assetClassOptionsForOffering,
  buildPackageCatalogueDefaults,
  changePackageRentalModel,
  packageTripTypeLabel,
  rentalModelSelectOptions,
  tripTypeOptionsForOffering,
  validatePackageCatalogue,
} from './package-catalogue';

const schema = z.object({
  name: z.string().min(1, 'Plan name is required'),
  vehicleCategory: z.string().min(1, 'Category is required'),
  assetClass: z.string().min(1, 'Vehicle type is required'),
  rentalModel: z.string().min(1, 'Rental model is required'),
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

const CATEGORIES = ['Hatchback', 'Sedan', 'SUV', 'Luxury', 'Tempo', 'Bus', 'Bike', 'Truck', 'Other'];

export function PackageForm({
  pkg,
  offerings,
  onSave,
  saving,
}: {
  pkg?: RentalPackage;
  offerings: readonly ServiceOffering[];
  onSave: (values: PackageFormValues) => void;
  saving: boolean;
}) {
  // Explicit catalogue fields saved on the package win; legacy packages get a
  // deterministic prefill (from their trip type where possible) plus a warning.
  const defaults = useMemo(() => buildPackageCatalogueDefaults(pkg, offerings), [pkg, offerings]);
  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    getValues,
    setError,
    clearErrors,
    formState: { errors },
  } = useForm<PackageFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: pkg?.name ?? '',
      vehicleCategory: pkg?.vehicleCategory ?? 'Sedan',
      assetClass: defaults.assetClass,
      rentalModel: defaults.rentalModel,
      tripType: defaults.tripType,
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

  const selectedModel = watch('rentalModel');
  const offering = offerings.find((entry) => entry.rentalModel === selectedModel);
  const tripOptions = useMemo(() => tripTypeOptionsForOffering(offering), [offering]);
  const classOptions = useMemo(() => assetClassOptionsForOffering(offering), [offering]);
  const rootError = (errors as any)?.root?.message as string | undefined;

  const submit = (values: PackageFormValues) => {
    const issue = validatePackageCatalogue(
      {
        rentalModel: values.rentalModel,
        assetClass: values.assetClass,
        tripType: values.tripType || '',
      },
      offerings,
    );
    if (issue) {
      setError('root', { type: 'manual', message: issue });
      return;
    }
    clearErrors('root');
    onSave({
      ...values,
      tripType: values.tripType ? packageTripTypeLabel(values.tripType, offerings) : '',
      driverAllowance: values.driverAllowance ?? 0,
    });
  };

  return (
    <form onSubmit={handleSubmit(submit)} className="space-y-4" noValidate>
      {defaults.warnings.length > 0 && (
        <div
          data-testid="pkg-catalogue-warnings"
          role="status"
          className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
        >
          {defaults.inferred && (
            <span className="inline-flex items-center rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-950">
              Legacy prefill — review
            </span>
          )}
          <ul className="list-disc space-y-0.5 pl-4">
            {defaults.warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="pk-name" className="field-label">Plan name *</label>
          <Input id="pk-name" placeholder="SUV 8H / 200KM" error={errors.name?.message} {...register('name')} />
        </div>

        <div>
          <label htmlFor="pk-model" className="field-label">Rental model *</label>
          <Controller
            name="rentalModel"
            control={control}
            render={({ field }) => (
              <Select
                id="pk-model"
                value={field.value ?? ''}
                onChange={(value) => {
                  const next = changePackageRentalModel(
                    {
                      rentalModel: field.value ?? '',
                      assetClass: getValues('assetClass'),
                      tripType: getValues('tripType') ?? '',
                    },
                    value,
                    offerings,
                  );
                  field.onChange(value);
                  setValue('assetClass', next.assetClass, { shouldValidate: false });
                  setValue('tripType', next.tripType, { shouldValidate: false });
                  clearErrors('root');
                }}
                options={rentalModelSelectOptions(offerings)}
                placeholder=""
                error={errors.rentalModel?.message}
              />
            )}
          />
        </div>

        <div>
          <label htmlFor="pk-class" className="field-label">Vehicle type *</label>
          <Controller
            name="assetClass"
            control={control}
            render={({ field }) => (
              <Select
                id="pk-class"
                value={field.value ?? ''}
                onChange={(value) => {
                  field.onChange(value);
                  clearErrors('root');
                }}
                options={classOptions}
                placeholder=""
                error={errors.assetClass?.message}
              />
            )}
          />
        </div>

        <div>
          <label htmlFor="pk-trip" className="field-label">Trip type</label>
          <Controller
            name="tripType"
            control={control}
            render={({ field }) => (
              <Select
                id="pk-trip"
                value={field.value ?? ''}
                onChange={(value) => {
                  field.onChange(value);
                  clearErrors('root');
                }}
                options={tripOptions}
                placeholder=""
                error={errors.tripType?.message}
              />
            )}
          />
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

        <p className="text-[11px] text-ink-mute sm:col-span-2">
          Rental model, vehicle type and trip type come from your catalogue in Settings → Services &amp; pricing.
          A plan can only be saved for a service and combination that is currently enabled there.
        </p>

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

      {rootError && (
        <p
          role="alert"
          data-testid="pkg-catalogue-error"
          className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800"
        >
          {rootError}
        </p>
      )}

      <p className="rounded-md bg-brand-50 p-3 text-xs text-brand-700">
        How it prices: base covers the included hours + KM. Anything beyond is billed at the extra
        rates, driver allowance plus per-day driver charges × trip days, then tax.
      </p>
      <div className="flex justify-end">
        <Button type="submit" loading={saving} disabled={offerings.length === 0}>
          {pkg ? 'Save plan' : 'Create plan'}
        </Button>
      </div>
    </form>
  );
}
