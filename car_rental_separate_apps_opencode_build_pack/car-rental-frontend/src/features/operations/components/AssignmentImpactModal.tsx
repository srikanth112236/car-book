import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Select } from '@/shared/components/ui/Select';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr } from '@/lib/format';

interface AssignmentOptions {
  current: { vehicleId: string | null; driverId: string | null };
  vehicles: Array<{ _id: string; make?: string; model?: string; registrationNumber: string; pricePerDay?: number }>;
  drivers: Array<{ _id: string; name: string; rating?: number; hourlyRate?: number }>;
}

interface Impact {
  available: boolean;
  conflicts: any[];
  proposed: {
    vehicle: { name: string; registrationNumber: string; pricePerDay: number } | null;
    driver: { name: string; rating: number; hourlyRate: number } | null;
  };
  impact: {
    estimatedHours: number;
    driverBookedHoursNext7d: number;
    vehicleBookingsNext7d: number;
    estimatedDriverCost: number;
    estimatedVehicleCost: number;
    bookingTotal: number;
  };
}

export function AssignmentImpactModal({
  bookingId,
  open,
  onClose,
  onAssigned,
}: {
  bookingId: string | null;
  open: boolean;
  onClose: () => void;
  onAssigned?: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [vehicleId, setVehicleId] = useState('');
  const [driverId, setDriverId] = useState('');

  const options = useQuery({
    queryKey: ['booking', 'assignment-options', bookingId],
    queryFn: () => api<AssignmentOptions>(`/bookings/${bookingId}/assignment-options`),
    enabled: open && Boolean(bookingId),
  });

  useEffect(() => {
    if (!open) {
      setVehicleId('');
      setDriverId('');
    }
  }, [open]);

  const impact = useQuery({
    queryKey: ['booking', 'assignment-impact', bookingId, vehicleId, driverId],
    queryFn: () => {
      const parts = new URLSearchParams();
      if (vehicleId) parts.set('vehicleId', vehicleId);
      if (driverId) parts.set('driverId', driverId);
      return api<Impact>(`/bookings/${bookingId}/assignment-impact?${parts.toString()}`);
    },
    enabled: open && Boolean(bookingId) && Boolean(vehicleId || driverId),
  });

  const assign = useMutation({
    mutationFn: () =>
      api(`/bookings/${bookingId}/assign`, {
        method: 'PATCH',
        body: {
          ...(vehicleId ? { vehicleId } : {}),
          ...(driverId ? { driverId } : {}),
        },
      }),
    onSuccess: () => {
      toast('Assignment updated', 'ok');
      void qc.invalidateQueries({ queryKey: ['ops', 'command-center'] });
      void qc.invalidateQueries({ queryKey: ['booking'] });
      onAssigned?.();
      onClose();
    },
    onError: (err: any) => toast(err?.message || 'Could not assign', 'danger'),
  });

  const selectedVehicle = useMemo(
    () => options.data?.vehicles.find((v) => v._id === vehicleId),
    [options.data, vehicleId],
  );
  const selectedDriver = useMemo(
    () => options.data?.drivers.find((d) => d._id === driverId),
    [options.data, driverId],
  );
  const hasConflict = impact.data ? !impact.data.available : false;

  return (
    <Modal open={open} onClose={onClose} title="Reassignment impact preview" wide>
      <div className="space-y-4">
        <p className="text-sm text-ink-soft">
          Preview the cost and availability impact before changing the assignment. The server still enforces every conflict.
        </p>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="field-label">Vehicle</label>
            <Select
              value={vehicleId}
              onChange={setVehicleId}
              placeholder="Keep current / no change"
              options={(options.data?.vehicles ?? []).map((vehicle) => ({
                value: vehicle._id,
                label: `${vehicle.registrationNumber} · ${[vehicle.make, vehicle.model].filter(Boolean).join(' ')}${
                  vehicle.pricePerDay ? ` · ${inr(vehicle.pricePerDay)}/day` : ''
                }`,
              }))}
            />
          </div>
          <div className="space-y-1">
            <label className="field-label">Driver</label>
            <Select
              value={driverId}
              onChange={setDriverId}
              placeholder="Keep current / no change"
              options={(options.data?.drivers ?? []).map((driver) => ({
                value: driver._id,
                label: `${driver.name} · ★ ${driver.rating ?? '—'}`,
              }))}
            />
          </div>
        </div>

        {options.isLoading && <p className="text-sm text-ink-soft">Loading available assets…</p>}

        {impact.data && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={impact.data.available ? 'ok' : 'danger'}>
                {impact.data.available ? 'Available' : 'Conflict detected'}
              </Badge>
              {selectedVehicle && <Badge tone="brand">{selectedVehicle.registrationNumber}</Badge>}
              {selectedDriver && <Badge tone="brand">{selectedDriver.name}</Badge>}
            </div>

            {hasConflict && (
              <div className="rounded-xl border border-danger/30 bg-danger/5 p-3 text-xs text-danger">
                {impact.data.conflicts.map((conflict, index) => (
                  <p key={index}>
                    {String(conflict.resource || 'asset')} {String(conflict.resourceId || '')}:{' '}
                    {String(conflict.reason || conflict.message || 'already booked in this window')}
                  </p>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
              <ImpactTile label="Driver hours / 7d" value={`${impact.data.impact.driverBookedHoursNext7d}h`} />
              <ImpactTile label="Vehicle trips / 7d" value={String(impact.data.impact.vehicleBookingsNext7d)} />
              <ImpactTile label="Est. driver cost" value={inr(impact.data.impact.estimatedDriverCost)} />
              <ImpactTile label="Vehicle day rate" value={inr(impact.data.impact.estimatedVehicleCost)} />
              <ImpactTile label="Trip hours" value={`${impact.data.impact.estimatedHours}h`} />
              <ImpactTile label="Booking total" value={inr(impact.data.impact.bookingTotal)} />
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => assign.mutate()}
            disabled={assign.isPending || !(vehicleId || driverId) || hasConflict}
          >
            {assign.isPending ? 'Assigning…' : 'Assign'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function ImpactTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface-soft/60 p-2.5">
      <p className="text-[10px] font-bold uppercase tracking-wide text-ink-mute">{label}</p>
      <p className="mt-0.5 text-sm font-black text-ink">{value}</p>
    </div>
  );
}
