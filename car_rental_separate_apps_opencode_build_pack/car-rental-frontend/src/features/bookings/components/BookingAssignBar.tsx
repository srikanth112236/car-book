import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { useAssignBooking, useCheckAvailability } from '@/features/bookings/hooks/useBookings';
import { Combobox } from '@/shared/components/ui/Combobox';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { ConflictConfirmModal, hasBookingClash, type Conflict } from '@/shared/components/feedback/ConflictConfirmModal';
import type { Booking } from '@/features/bookings/types';

export function BookingAssignBar({ booking }: { booking: Booking }) {
  const can = useCan();
  const [vehicleId, setVehicleId] = useState(booking.vehicleId ?? '');
  const [driverId, setDriverId] = useState(booking.driverId ?? '');
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null);
  const { mutate: assign, isPending: saving } = useAssignBooking();
  const { mutate: check, data: avail, isPending: checking, reset } = useCheckAvailability();

  const { data: vehicles } = useQuery({
    queryKey: ['lookup', 'vehicles'],
    queryFn: () =>
      api<{ success: boolean; data: { _id: string; registrationNumber: string }[] }>('/vehicles?page=1&limit=100').then(
        (r) => r.data,
      ),
    enabled: can('vehicles.view'),
  });
  const { data: drivers } = useQuery({
    queryKey: ['lookup', 'drivers'],
    queryFn: () => api<{ _id: string; name: string }[]>('/drivers'),
    enabled: can('drivers.view'),
  });

  if (booking.withDriver === false) {
    return (
      <Card>
        <CardTitle>Self-drive</CardTitle>
        <p className="mt-2 text-sm text-ink-soft">No driver needed — renter will drive. Assign a vehicle above.</p>
      </Card>
    );
  }
  if (!can('drivers.assign')) return null;

  const patch = {
    vehicleId: vehicleId || undefined,
    driverId: driverId || undefined,
  };

  const save = (force = false) =>
    assign(
      { id: booking._id, patch: { ...patch, force } },
      { onSuccess: () => setConflicts(null) },
    );

  /** Save, but surface conflicts in the shared modal instead of a bare error. */
  const saveWithCheck = () =>
    check(
      { ...patch, scheduledAt: booking.scheduledAt },
      {
        onSuccess: (r) => {
          if (r.available) save(false);
          else setConflicts(r.conflicts);
        },
      },
    );

  return (
    <Card>
      <CardTitle>Vehicle & driver</CardTitle>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <span className="field-label">Vehicle</span>
          <Combobox
            label="Vehicle"
            value={vehicleId}
            onChange={(v) => {
              setVehicleId(v);
              reset();
            }}
            placeholder="Search vehicles…"
            options={(vehicles ?? []).map((v) => ({ value: v._id, label: v.registrationNumber }))}
          />
        </div>
        <div>
          <span className="field-label">Driver</span>
          <Combobox
            label="Driver"
            value={driverId}
            onChange={(v) => {
              setDriverId(v);
              reset();
            }}
            placeholder="Search drivers…"
            options={(drivers ?? []).map((d) => ({ value: d._id, label: d.name }))}
          />
        </div>
      </div>
      {avail && (
        <p role="status" className="mt-2">
          {avail.available ? (
            <Badge tone="ok">No conflicts in window</Badge>
          ) : (
            <Badge tone="danger">{avail.conflicts.map((c) => c.message).join('; ')}</Badge>
          )}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          disabled={checking || (!vehicleId && !driverId)}
          onClick={() => check({ ...patch, scheduledAt: booking.scheduledAt })}
        >
          {checking ? 'Checking…' : 'Check availability'}
        </Button>
        <Button disabled={saving || (!vehicleId && !driverId)} onClick={() => saveWithCheck()}>
          {saving ? 'Saving…' : 'Save assignment'}
        </Button>
      </div>
      <ConflictConfirmModal
        open={conflicts !== null}
        onClose={() => setConflicts(null)}
        conflicts={conflicts ?? []}
        confirming={saving}
        context={
          hasBookingClash(conflicts ?? [])
            ? `Assigning to booking ${booking.bookingNumber} anyway will double-book the trips below. Confirm only after checking with the team — your name is recorded on the override.`
            : `Assigning to booking ${booking.bookingNumber} will override the availability restrictions below. Confirm only after checking with the team — your name is recorded on the override.`
        }
        onConfirm={() => save(true)}
      />
    </Card>
  );
}
