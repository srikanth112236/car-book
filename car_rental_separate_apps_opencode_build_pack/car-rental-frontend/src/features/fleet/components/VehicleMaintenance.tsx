import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useCan } from '@/app/permissions';
import { useVehicleMutation } from '@/features/fleet/hooks/useFleet';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { DatePicker } from '@/shared/components/ui/DatePicker';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import type { Vehicle } from '@/features/fleet/types';

const schema = z.object({
  type: z.string().min(1, 'Type is required'),
  km: z.coerce.number().optional(),
  vendor: z.string().optional(),
  cost: z.coerce.number().optional(),
  notes: z.string().optional(),
  nextServiceDate: z.string().optional(),
  setMaintenanceStatus: z.boolean().default(false),
});

const TYPES = ['Service', 'Repair', 'Tyres', 'Cleaning', 'Inspection', 'Other'];

export function VehicleMaintenance({ vehicle }: { vehicle: Vehicle }) {
  const can = useCan();
  const { mutateMaintenance } = useVehicleMutation();
  const { register, control, handleSubmit, reset } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { type: 'Service', setMaintenanceStatus: false },
  });

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>History ({vehicle.maintenance.length})</CardTitle>
        <ul className="mt-3 space-y-2">
          {vehicle.maintenance.map((m, i) => (
            <li key={i} className="rounded-md border border-line p-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-semibold">{m.type}</span>
                <span className="text-ink-mute">{m.date ? new Date(m.date).toLocaleDateString() : '—'}</span>
              </div>
              <p className="mt-1 text-ink-soft">
                {[m.km ? `${m.km} km` : null, m.vendor, m.cost ? `₹${m.cost}` : null, m.notes].filter(Boolean).join(' · ') || '—'}
              </p>
              {m.nextServiceDate && (
                <p className="mt-1 text-xs font-medium text-warn">
                  Next service {new Date(m.nextServiceDate).toLocaleDateString()}
                  {m.nextServiceKm ? ` / ${m.nextServiceKm} km` : ''}
                </p>
              )}
            </li>
          ))}
          {vehicle.maintenance.length === 0 && <li className="text-sm text-ink-mute">No maintenance records.</li>}
        </ul>
      </Card>
      {can('vehicles.manage') && (
        <Card>
          <CardTitle>Record maintenance</CardTitle>
          <form
            className="mt-3 space-y-3"
            onSubmit={handleSubmit((v) =>
              mutateMaintenance.mutate(
                {
                  id: vehicle._id,
                  entry: {
                    ...v,
                    km: v.km || undefined,
                    cost: v.cost || undefined,
                    vendor: v.vendor || undefined,
                    notes: v.notes || undefined,
                    nextServiceDate: v.nextServiceDate || undefined,
                  },
                },
                { onSuccess: () => reset() },
              ),
            )}
          >
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="vm-type" className="field-label">Type</label>
                <Controller
                  name="type"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="vm-type"
                      value={field.value ?? ''}
                      onChange={field.onChange}
                      options={TYPES.map((t) => ({ value: t, label: t }))}
                    />
                  )}
                />
              </div>
              <div>
                <label htmlFor="vm-km" className="field-label">KM</label>
                <Input id="vm-km" type="number" min={0} {...register('km')} />
              </div>
              <div>
                <label htmlFor="vm-vendor" className="field-label">Vendor</label>
                <Input id="vm-vendor" {...register('vendor')} />
              </div>
              <div>
                <label htmlFor="vm-cost" className="field-label">Cost (₹)</label>
                <Input id="vm-cost" type="number" min={0} {...register('cost')} />
              </div>
            </div>
            <div>
              <label htmlFor="vm-next" className="field-label">Next service date</label>
              <Controller
                name="nextServiceDate"
                control={control}
                render={({ field }) => (
                  <DatePicker id="vm-next" value={field.value ?? ''} onChange={field.onChange} />
                )}
              />
            </div>
            <Controller
              name="setMaintenanceStatus"
              control={control}
              render={({ field }) => (
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ink-soft">
                  <Checkbox checked={field.value} onChange={(e) => field.onChange(e.target.checked)} />
                  Move vehicle to Maintenance now
                </label>
              )}
            />
            <div className="flex justify-end">
              <Button type="submit" loading={mutateMaintenance.isPending}>Save record</Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
