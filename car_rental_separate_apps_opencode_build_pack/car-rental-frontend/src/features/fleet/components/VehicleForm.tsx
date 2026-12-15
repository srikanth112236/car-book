import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@/lib/zod-resolver';
import { useCreateVehicle, useUpdateVehicle } from '@/features/fleet/hooks/useFleet';
import { readSession, api } from '@/lib/api-client';
import { DynamicAssetFields } from './DynamicAssetFields';
import { VEHICLE_FEATURES, type Vehicle } from '@/features/fleet/types';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import { Textarea } from '@/shared/components/ui/Textarea';
import { optionalNumber } from '@/shared/utils/validation';

const PRESET_CAR_IMAGES = [
  { name: 'SUV / Crysta', url: 'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?auto=format&fit=crop&w=800&q=80' },
  { name: 'Luxury Sedan', url: 'https://images.unsplash.com/photo-1552519507-da3b142c6e3d?auto=format&fit=crop&w=800&q=80' },
  { name: 'Executive White', url: 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=800&q=80' },
  { name: 'Black Sports', url: 'https://images.unsplash.com/photo-1617814076367-b759c7d7e738?auto=format&fit=crop&w=800&q=80' },
  { name: 'Compact Hatchback', url: 'https://images.unsplash.com/photo-1541899481282-d53bffe3c35d?auto=format&fit=crop&w=800&q=80' },
];

const schema = z.object({
  registrationNumber: z.string().min(1, 'Registration is required'),
  assetClass: z.string().optional(),
  ownership: z.string().optional(),
  meterType: z.string().optional(),
  engineHours: optionalNumber(z.coerce.number().min(0, 'Engine hours cannot be negative')),
  projectSiteId: z.string().optional(),
  make: z.string().optional(),
  model: z.string().optional(),
  variant: z.string().optional(),
  year: optionalNumber(z.coerce.number().min(2000, 'Year must be ≥ 2000').max(2030, 'Year must be ≤ 2030')),
  color: z.string().optional(),
  fuelType: z.string().optional(),
  transmission: z.string().optional(),
  seats: optionalNumber(z.coerce.number().min(1, 'Seats must be ≥ 1').max(60, 'Seats must be ≤ 60')),
  categoryId: z.string().optional(),
  currentKm: optionalNumber(z.coerce.number().min(0, 'KM cannot be negative')),
  pricePerDay: optionalNumber(z.coerce.number().min(0, 'Price cannot be negative')),
  status: z.string().optional(),
  notes: z.string().optional(),
  mainImage: z.string().optional(),
  featureIds: z.array(z.string()).default([]),
});

type FormValues = z.infer<typeof schema>;

const ASSET_CLASSES = [
  { value: 'car', label: 'Car / SUV / Sedan' },
  { value: 'bike', label: 'Bike / Scooter' },
  { value: 'threeWheeler', label: 'Auto / Three-wheeler' },
  { value: 'tempo', label: 'Tempo / Traveller' },
  { value: 'bus', label: 'Bus / Coach' },
  { value: 'truck', label: 'Truck / Lorry' },
  { value: 'trailer', label: 'Trailer / Container' },
  { value: 'jcb', label: 'JCB / Excavator' },
  { value: 'crane', label: 'Crane' },
  { value: 'equipment', label: 'Other equipment' },
];

interface VehicleFormProps {
  vehicle?: Vehicle;
  onDone: () => void;
}

export function VehicleForm({ vehicle, onDone }: VehicleFormProps) {
  const isEditing = Boolean(vehicle);
  const createMutation = useCreateVehicle(onDone);
  const updateMutation = useUpdateVehicle(onDone);
  const isPending = createMutation.isPending || updateMutation.isPending;

  const [subImages, setSubImages] = useState<string[]>(vehicle?.images || []);
  const [newSubImageUrl, setNewSubImageUrl] = useState('');

  const {
    register,
    control,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: vehicle
      ? {
          registrationNumber: vehicle.registrationNumber,
          assetClass: (vehicle as any).assetClass || 'car',
          ownership: (vehicle as any).ownership || 'owned',
          meterType: (vehicle as any).meterType || 'km',
          engineHours: (vehicle as any).engineHours || undefined,
          projectSiteId: (vehicle as any).projectSiteId || '',
          make: vehicle.make || '',
          model: vehicle.model || '',
          variant: vehicle.variant || '',
          year: vehicle.year || undefined,
          color: vehicle.color || '',
          fuelType: vehicle.fuelType || '',
          transmission: vehicle.transmission || '',
          seats: vehicle.seats || undefined,
          categoryId: vehicle.categoryId || '',
          currentKm: vehicle.currentKm || undefined,
          pricePerDay: vehicle.pricePerDay || undefined,
          status: vehicle.status || 'Available',
          notes: vehicle.notes || '',
          mainImage: vehicle.mainImage || '',
          featureIds: vehicle.featureIds || [],
        }
      : {
          featureIds: [],
          status: 'Available',
          assetClass: 'car',
          ownership: 'owned',
          meterType: 'km',
        },
  });

  const currentMainImage = watch('mainImage');
  const assetClass = watch('assetClass') || 'car';
  const [attrs, setAttrs] = useState<Record<string, any>>(() => ({
    ...((vehicle as any)?.attrs ?? {}),
  }));
  const [classDefs, setClassDefs] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [projectSites, setProjectSites] = useState<any[]>([]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      api<any[]>('/asset-classes').catch(() => []),
      api<any[]>('/vehicle-categories').catch(() => []),
      api<any[]>('/project-sites').catch(() => []),
    ]).then(([classes, cats, sites]) => {
      if (!cancelled) {
        setClassDefs(classes ?? []);
        setCategories(cats ?? []);
        setProjectSites(sites ?? []);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedClass = classDefs.find((c) => c.code === assetClass);
  const classOptions = classDefs.length
    ? classDefs.map((c) => ({ value: c.code, label: c.label }))
    : ASSET_CLASSES;
  if (assetClass && !classOptions.some((option) => option.value === assetClass)) {
    const fallback = ASSET_CLASSES.find((option) => option.value === assetClass);
    if (fallback) classOptions.push(fallback);
  }
  const categoryOptions = categories
    .filter((cat) => !cat.assetClass || cat.assetClass === assetClass)
    .map((cat) => ({ value: cat._id, label: cat.name }));

  useEffect(() => {
    if (selectedClass?.meterType) {
      setValue('meterType', selectedClass.meterType);
    }
  }, [selectedClass?.meterType, setValue]);

  const addSubImage = () => {
    if (!newSubImageUrl.trim()) return;
    setSubImages((prev) => [...prev, newSubImageUrl.trim()]);
    setNewSubImageUrl('');
  };

  const removeSubImage = (index: number) => {
    setSubImages((prev) => prev.filter((_, i) => i !== index));
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>, isMain: boolean) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const base = (import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api/v1').replace(/\/$/, '');
    const token = readSession()?.accessToken;
    const form = new FormData();
    form.append('file', file);
    try {
      const res = await fetch(`${base}/uploads/public-image`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: form,
      });
      if (!res.ok) throw new Error('upload failed');
      const data = (await res.json()) as { url: string };
      const origin = base.replace('/api/v1', '');
      const absolute = `${origin}${data.url}`;
      if (isMain) {
        setValue('mainImage', absolute);
      } else {
        setSubImages((prev) => [...prev, absolute]);
      }
    } catch {
      // Keep the previous image when upload fails; the API rejects oversized files.
    } finally {
      e.target.value = '';
    }
  };

  const onSubmit = (values: FormValues) => {
    const payload = {
      registrationNumber: values.registrationNumber.toUpperCase(),
      assetClass: values.assetClass || 'car',
      ownership: values.ownership || 'owned',
      meterType: values.meterType || 'km',
      engineHours: values.engineHours || undefined,
      projectSiteId: values.projectSiteId || undefined,
      attrs,
      make: values.make || undefined,
      model: values.model || undefined,
      variant: values.variant || undefined,
      year: values.year || undefined,
      color: values.color || undefined,
      fuelType: values.fuelType || undefined,
      transmission: values.transmission || undefined,
      seats: values.seats || undefined,
      categoryId: values.categoryId || undefined,
      currentKm: values.currentKm ?? undefined,
      pricePerDay: values.pricePerDay ?? undefined,
      // CreateVehicleDto has no status field; the backend assigns Available on
      // creation. Only updates may carry the existing status.
      ...(isEditing ? { status: values.status || 'Available' } : {}),
      notes: values.notes || undefined,
      mainImage: values.mainImage || undefined,
      images: subImages,
      featureIds: values.featureIds,
    };

    if (isEditing && vehicle) {
      updateMutation.mutate({ id: vehicle._id, input: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
      {/* Basic vehicle info */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="vh-reg" className="field-label">Registration *</label>
          <Input id="vh-reg" placeholder="TS09AB1234" error={errors.registrationNumber?.message} {...register('registrationNumber')} />
        </div>
        <div>
          <label htmlFor="vh-class" className="field-label">Asset class *</label>
          <Controller
            name="assetClass"
            control={control}
            render={({ field }) => (
              <Select
                id="vh-class"
                value={field.value ?? 'car'}
                onChange={field.onChange}
                options={classOptions}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="vh-ownership" className="field-label">Ownership</label>
          <Controller
            name="ownership"
            control={control}
            render={({ field }) => (
              <Select
                id="vh-ownership"
                value={field.value ?? 'owned'}
                onChange={field.onChange}
                options={[
                  { value: 'owned', label: 'Owned' },
                  { value: 'leased', label: 'Leased' },
                  { value: 'vendor', label: 'Vendor / Attached' },
                ]}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="vh-meter" className="field-label">Meter</label>
          <Controller
            name="meterType"
            control={control}
            render={({ field }) => (
              <Select
                id="vh-meter"
                value={field.value ?? 'km'}
                onChange={field.onChange}
                options={[
                  { value: 'km', label: 'Kilometres' },
                  { value: 'hours', label: 'Engine hours' },
                ]}
              />
            )}
          />
        </div>
        {assetClass !== 'car' && assetClass !== 'bike' && (
          <div>
            <label htmlFor="vh-hours" className="field-label">Engine hours</label>
            <Input id="vh-hours" type="number" step="0.1" placeholder="0" {...register('engineHours')} />
          </div>
        )}
        <div>
          <label htmlFor="vh-site" className="field-label">Project site</label>
          <Controller
            name="projectSiteId"
            control={control}
            render={({ field }) => (
              <Select
                id="vh-site"
                placeholder="No project site"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={projectSites.map((site: any) => ({ value: site._id, label: site.name }))}
              />
            )}
          />
        </div>
        <div className="sm:col-span-2">
          <DynamicAssetFields
            schema={selectedClass?.attrSchema ?? null}
            values={attrs}
            onChange={(key, value) => setAttrs((prev) => ({ ...prev, [key]: value }))}
          />
        </div>
        <div>
          <label htmlFor="vh-cat" className="field-label">Category</label>
          <Controller
            name="categoryId"
            control={control}
            render={({ field }) => (
              <Select
                id="vh-cat"
                placeholder="Select category"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={categoryOptions}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="vh-make" className="field-label">Make</label>
          <Input id="vh-make" placeholder="Toyota" {...register('make')} />
        </div>
        <div>
          <label htmlFor="vh-model" className="field-label">Model</label>
          <Input id="vh-model" placeholder="Innova Crysta" {...register('model')} />
        </div>
        <div>
          <label htmlFor="vh-variant" className="field-label">Variant</label>
          <Input id="vh-variant" placeholder="2.4 VX 7 STR" {...register('variant')} />
        </div>
        <div>
          <label htmlFor="vh-year" className="field-label">Year</label>
          <Input id="vh-year" type="number" placeholder="2024" error={errors.year?.message} {...register('year')} />
        </div>
        <div>
          <label htmlFor="vh-color" className="field-label">Color</label>
          <Input id="vh-color" placeholder="White / Black" {...register('color')} />
        </div>
        <div>
          <label htmlFor="vh-fuel" className="field-label">Fuel</label>
          <Controller
            name="fuelType"
            control={control}
            render={({ field }) => (
              <Select
                id="vh-fuel"
                placeholder="Select fuel"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid'].map((f) => ({ value: f, label: f }))}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="vh-trans" className="field-label">Transmission</label>
          <Controller
            name="transmission"
            control={control}
            render={({ field }) => (
              <Select
                id="vh-trans"
                placeholder="Select"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={['Manual', 'Automatic'].map((t) => ({ value: t, label: t }))}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="vh-seats" className="field-label">Seats</label>
          <Input id="vh-seats" type="number" min={1} max={60} {...register('seats')} />
        </div>
        <div>
          <label htmlFor="vh-km" className="field-label">Current KM</label>
          <Input id="vh-km" type="number" min={0} {...register('currentKm')} />
        </div>
        <div>
          <label htmlFor="vh-price" className="field-label">Daily Rental Rate (₹/day)</label>
          <Input id="vh-price" type="number" min={0} placeholder="e.g. 3500" {...register('pricePerDay')} />
        </div>
      </div>

      {/* Main Image Section */}
      <div className="p-4 border border-line rounded-xl bg-slate-50/50 space-y-3">
        <label className="text-sm font-bold text-ink-strong block">Main Vehicle Image</label>
        
        <div className="flex gap-2">
          <Input
            placeholder="Paste main image URL (https://...)"
            value={currentMainImage || ''}
            onChange={(e) => setValue('mainImage', e.target.value)}
            className="flex-1"
          />
          <label className="cursor-pointer px-3 py-2 bg-white border border-line hover:bg-slate-100 rounded-lg text-xs font-semibold flex items-center gap-1 shadow-xs shrink-0">
            <span>📷 Upload</span>
            <input type="file" accept="image/*" className="hidden" onChange={(e) => handleFileUpload(e, true)} />
          </label>
        </div>

        {/* Preset Quick Select */}
        <div>
          <span className="text-[11px] text-slate-500 font-semibold block mb-1.5">Or choose a high-res sample car image preset:</span>
          <div className="flex flex-wrap gap-2">
            {PRESET_CAR_IMAGES.map((preset) => (
              <button
                key={preset.name}
                type="button"
                onClick={() => setValue('mainImage', preset.url)}
                className={`text-xs px-2.5 py-1 rounded-full border font-medium transition-all ${
                  currentMainImage === preset.url
                    ? 'bg-brand-600 text-white border-brand-600 font-bold'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-brand-500'
                }`}
              >
                {preset.name}
              </button>
            ))}
          </div>
        </div>

        {/* Main Image Preview */}
        {currentMainImage && (
          <div className="relative mt-2 rounded-lg border border-slate-200 overflow-hidden bg-slate-900/5 max-h-48 flex justify-center items-center">
            <img src={currentMainImage} alt="Main vehicle preview" className="h-44 object-contain rounded-lg" />
            <button
              type="button"
              onClick={() => setValue('mainImage', '')}
              className="absolute top-2 right-2 bg-red-600 text-white text-xs px-2 py-1 rounded-md font-bold hover:bg-red-700 shadow-md"
            >
              Remove
            </button>
          </div>
        )}
      </div>

      {/* Sub Images / Gallery Section */}
      <div className="p-4 border border-line rounded-xl bg-slate-50/50 space-y-3">
        <div className="flex items-center justify-between">
          <label className="text-sm font-bold text-ink-strong block">Gallery / Sub Images ({subImages.length})</label>
          <label className="cursor-pointer text-xs font-bold text-brand-600 hover:underline">
            + Upload sub-image file
            <input type="file" accept="image/*" className="hidden" onChange={(e) => handleFileUpload(e, false)} />
          </label>
        </div>

        <div className="flex gap-2">
          <Input
            placeholder="Sub-image URL (interior, side view, trunk...)"
            value={newSubImageUrl}
            onChange={(e) => setNewSubImageUrl(e.target.value)}
            className="flex-1"
          />
          <Button type="button" variant="secondary" onClick={addSubImage} className="shrink-0 text-xs">
            Add Image
          </Button>
        </div>

        {/* Preset Sub-Image Quick Add */}
        <div className="flex flex-wrap gap-1.5">
          <span className="text-[10px] text-slate-500 font-semibold block w-full">Quick add gallery preset:</span>
          {PRESET_CAR_IMAGES.map((preset) => (
            <button
              key={`sub-${preset.name}`}
              type="button"
              onClick={() => setSubImages((prev) => [...prev, preset.url])}
              className="text-[11px] px-2 py-0.5 bg-white border border-slate-200 hover:bg-slate-100 rounded text-slate-600"
            >
              + {preset.name}
            </button>
          ))}
        </div>

        {/* Sub-Images Grid Preview */}
        {subImages.length > 0 && (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 pt-2">
            {subImages.map((imgUrl, idx) => (
              <div key={idx} className="relative group border border-slate-200 rounded-lg overflow-hidden h-20 bg-slate-100">
                <img src={imgUrl} alt={`Gallery ${idx + 1}`} className="w-full h-full object-cover" />
                <button
                  type="button"
                  onClick={() => removeSubImage(idx)}
                  className="absolute top-1 right-1 bg-red-600 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs font-bold shadow-md opacity-80 group-hover:opacity-100"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Features Checklist */}
      <fieldset>
        <legend className="field-label">Features</legend>
        <Controller
          name="featureIds"
          control={control}
          render={({ field }) => (
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
              {VEHICLE_FEATURES.map((f) => (
                <label key={f} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm text-ink-soft hover:bg-brand-50">
                  <Checkbox
                    checked={(field.value ?? []).includes(f)}
                    onChange={(e) => {
                      const cur = field.value ?? [];
                      field.onChange(e.target.checked ? [...cur, f] : cur.filter((x) => x !== f));
                    }}
                  />
                  {f}
                </label>
              ))}
            </div>
          )}
        />
      </fieldset>

      {/* Notes */}
      <div>
        <label htmlFor="vh-notes" className="field-label">Notes / Instructions</label>
        <Textarea id="vh-notes" placeholder="Condition, special maintenance notes, branch allocation notes..." {...register('notes')} />
      </div>

      {/* Form Action Buttons */}
      <div className="flex justify-end gap-2 pt-2 border-t border-line">
        <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
        <Button type="submit" loading={isPending}>
          {isEditing ? 'Save changes' : 'Add vehicle'}
        </Button>
      </div>
    </form>
  );
}
