import { Card, CardTitle } from '@/shared/components/ui/Card';
import type { Vehicle } from '@/features/fleet/types';

export function VehicleSpecs({ vehicle }: { vehicle: Vehicle }) {
  const attrs = vehicle.attrs ?? {};
  const rows: [string, string][] = [
    ['Asset class', vehicle.assetClass ?? 'car'],
    ['Meter', vehicle.meterType ?? 'km'],
    [vehicle.meterType === 'hours' ? 'Engine hours' : 'Odometer', vehicle.meterType === 'hours' ? String(vehicle.engineHours ?? 0) : `${vehicle.currentKm ?? 0} km`],
    ['Fuel', vehicle.fuelType ?? '—'],
    ['Transmission', vehicle.transmission ?? '—'],
    ['Seats', vehicle.seats ? String(vehicle.seats) : '—'],
    ['Luggage', vehicle.luggageCapacity ? `${vehicle.luggageCapacity} bags` : '—'],
    ['Variant', vehicle.variant ?? '—'],
    ['Project site', vehicle.projectSiteId ?? 'Unassigned'],
    ['Branch', vehicle.branchId ?? 'All branches'],
    ...Object.entries(attrs)
      .filter(([key]) => !['seats', 'fuelType', 'transmission'].includes(key))
      .map(([key, value]) => [key, Array.isArray(value) ? value.join(', ') : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value ?? '—')] as [string, string]),
  ];
  return (
    <Card>
      <CardTitle>Specifications</CardTitle>
      <dl className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 rounded-md bg-[#f7f9f8] p-3 text-sm">
            <dt className="text-ink-mute">{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
