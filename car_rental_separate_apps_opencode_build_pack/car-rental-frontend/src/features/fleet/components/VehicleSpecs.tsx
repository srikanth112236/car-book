import { Card, CardTitle } from '@/shared/components/ui/Card';
import type { Vehicle } from '@/features/fleet/types';

export function VehicleSpecs({ vehicle }: { vehicle: Vehicle }) {
  const rows: [string, string][] = [
    ['Fuel', vehicle.fuelType ?? '—'],
    ['Transmission', vehicle.transmission ?? '—'],
    ['Seats', vehicle.seats ? String(vehicle.seats) : '—'],
    ['Luggage', vehicle.luggageCapacity ? `${vehicle.luggageCapacity} bags` : '—'],
    ['Variant', vehicle.variant ?? '—'],
    ['Branch', vehicle.branchId ?? 'All branches'],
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
