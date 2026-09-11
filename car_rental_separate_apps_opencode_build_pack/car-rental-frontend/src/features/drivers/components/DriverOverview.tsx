import { useCan } from '@/app/permissions';
import { useDriverStatus } from '@/features/drivers/hooks/useDrivers';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Select } from '@/shared/components/ui/Select';
import { Button } from '@/shared/components/ui/Button';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { DRIVER_STATUSES, type Driver } from '@/features/drivers/types';
import { useState } from 'react';

export function DriverOverview({ driver }: { driver: Driver }) {
  const can = useCan();
  const { mutate, isPending } = useDriverStatus();
  const [status, setStatus] = useState(driver.status);

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>
          {driver.name} <StatusBadge status={driver.status} />
        </CardTitle>
        <dl className="mt-4 space-y-2.5 text-sm">
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Phone</dt><dd className="font-medium">{driver.phone}</dd></div>
          {driver.email && <div className="flex justify-between gap-4"><dt className="text-ink-mute">Email</dt><dd className="font-medium">{driver.email}</dd></div>}
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Licence</dt><dd className="font-medium">{driver.licenseNumber ?? '—'}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Licence expiry</dt><dd className="font-medium">{driver.licenseExpiry ? new Date(driver.licenseExpiry).toLocaleDateString() : '—'}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Rating</dt><dd className="font-medium">★ {Number(driver.rating ?? 0).toFixed(1)}</dd></div>
        </dl>
      </Card>
      {can('drivers.manage') && (
        <Card>
          <CardTitle>Change status</CardTitle>
          <div className="mt-3 flex gap-2">
            <Select
              id="dr-change-status"
              value={status}
              onChange={setStatus}
              options={DRIVER_STATUSES.map((s) => ({ value: s, label: s }))}
            />
            <Button
              variant="secondary"
              disabled={status === driver.status || isPending}
              onClick={() => mutate({ id: driver._id, status })}
            >
              Save
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
