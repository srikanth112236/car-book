import { useState } from 'react';
import { useCan } from '@/app/permissions';
import { useVehicleMutation } from '@/features/fleet/hooks/useFleet';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Select } from '@/shared/components/ui/Select';
import { Button } from '@/shared/components/ui/Button';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { VEHICLE_STATUSES, type Vehicle } from '@/features/fleet/types';

export function VehicleOverview({ vehicle }: { vehicle: Vehicle }) {
  const can = useCan();
  const { mutateStatus } = useVehicleMutation();
  const [status, setStatus] = useState(vehicle.status);

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>
          {vehicle.registrationNumber} <StatusBadge status={vehicle.status} />
        </CardTitle>
        <dl className="mt-4 space-y-2.5 text-sm">
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Make / model</dt><dd className="font-medium">{[vehicle.make, vehicle.model, vehicle.variant].filter(Boolean).join(' ') || '—'}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Category</dt><dd className="font-medium">{vehicle.categoryId ?? '—'}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Year</dt><dd className="font-medium">{vehicle.year ?? '—'}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Color</dt><dd className="font-medium">{vehicle.color ?? '—'}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Odometer</dt><dd className="font-medium">{Number(vehicle.currentKm ?? 0).toLocaleString()} km</dd></div>
        </dl>
        {vehicle.notes && <p className="mt-3 rounded-md bg-[#f7f9f8] p-3 text-sm text-ink-soft">{vehicle.notes}</p>}
        {/* Vehicle photo comes from a document with type "Photo" */}
        {(() => {
          const photo = vehicle.documents.find((d) => d.type === 'Photo' && d.fileRef);
          if (!photo?.fileRef) return null;
          const url = photo.fileRef.startsWith('/') ? `${(import.meta.env.VITE_API_URL ?? '').replace('/api/v1', '')}${photo.fileRef}` : photo.fileRef;
          return (
            <a href={url} target="_blank" rel="noreferrer" className="mt-3 block overflow-hidden rounded-lg border border-line">
              <img src={url} alt={`${vehicle.registrationNumber} photo`} className="max-h-64 w-full object-cover" />
            </a>
          );
        })()}
      </Card>
      {can('vehicles.manage') && (
        <Card>
          <CardTitle>Change status</CardTitle>
          <div className="mt-3 flex gap-2">
            <Select
              id="vh-change-status"
              value={status}
              onChange={setStatus}
              options={VEHICLE_STATUSES.map((s) => ({ value: s, label: s }))}
            />
            <Button
              variant="secondary"
              disabled={status === vehicle.status || mutateStatus.isPending}
              onClick={() => mutateStatus.mutate({ id: vehicle._id, status })}
            >
              Save
            </Button>
          </div>
          <p className="mt-2 text-xs text-ink-mute">Maintenance status blocks dispatch availability.</p>
        </Card>
      )}
    </div>
  );
}
