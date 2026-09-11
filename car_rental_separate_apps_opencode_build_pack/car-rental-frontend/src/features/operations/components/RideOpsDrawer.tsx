import { useState, useEffect } from 'react';
import { useRideOps, useRideByBooking } from '@/features/drivers/hooks/useDrivers';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Badge } from '@/shared/components/ui/Badge';
import type { DispatchItem } from '@/features/operations/types';
import type { Ride } from '@/features/drivers/api/drivers.api';

/**
 * Ride execution drawer: create the ride, then walk it through
 * Accept → Arrived → Start (OTP) → Complete. Presentational steps,
 * all state changes go through the backend.
 */
export function RideOpsDrawer({ item, onClose }: { item: DispatchItem | null; onClose: () => void }) {
  const { create, act } = useRideOps();
  const { data: fetchedRide, isLoading: loadingRide } = useRideByBooking(item?._id);

  const [ride, setRide] = useState<Ride | null>(null);
  const [otp, setOtp] = useState('');
  const [startKm, setStartKm] = useState('');
  const [endKm, setEndKm] = useState('');
  const [toll, setToll] = useState('');
  const [parking, setParking] = useState('');
  const [notes, setNotes] = useState('');

  // Sync ride when item changes or fetchedRide resolves
  useEffect(() => {
    if (item?.ride) {
      setRide(item.ride as any);
    } else if (fetchedRide) {
      setRide(fetchedRide);
    } else {
      setRide(null);
    }
  }, [item, fetchedRide]);

  const close = () => {
    setRide(null);
    setOtp('');
    setStartKm('');
    setEndKm('');
    setToll('');
    setParking('');
    setNotes('');
    onClose();
  };

  const doAct = (action: string, extra: Record<string, unknown> = {}) =>
    ride && act.mutate({ id: ride._id, input: { action, ...extra } }, {
      onSuccess: (r) => setRide(r),
    });

  return (
    <Drawer open={item !== null} onClose={close} title={item ? `Ride ops — ${item.bookingNumber}` : 'Ride ops'}>
      {loadingRide ? (
        <p className="text-sm text-ink-mute">Checking existing ride telemetry...</p>
      ) : !ride ? (
        <div className="space-y-3">
          <p className="text-sm text-ink-soft">
            Creates a ride linked to this booking. Driver and vehicle carry over from the assignment.
          </p>
          <Button
            loading={create.isPending}
            onClick={() => item && create.mutate({ bookingId: item._id }, { onSuccess: setRide })}
          >
            Create ride
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-bold">{ride.rideNumber}</span>
            <StatusBadge status={ride.status} />
            {ride.otp && (
              <Badge tone="brand">Start OTP: {ride.otp}</Badge>
            )}
          </div>

          {ride.status === 'Scheduled' && (
            <div className="flex gap-2">
              <Button variant="secondary" disabled={act.isPending} onClick={() => doAct('Accept')}>
                Accept
              </Button>
              <Button variant="ghost" disabled={act.isPending} onClick={() => doAct('Reject', { reason: 'Declined by driver' })}>
                Reject
              </Button>
            </div>
          )}

          {ride.status === 'Accepted' && (
            <Button variant="secondary" disabled={act.isPending} onClick={() => doAct('Arrived')}>
              Mark arrived
            </Button>
          )}

          {ride.status === 'Arrived' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ride-otp" className="field-label">Ride OTP</label>
                  <Input id="ride-otp" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="4-digit" />
                </div>
                <div>
                  <label htmlFor="ride-start-km" className="field-label">Start KM</label>
                  <Input id="ride-start-km" type="number" value={startKm} onChange={(e) => setStartKm(e.target.value)} />
                </div>
              </div>
              <Button
                disabled={act.isPending}
                onClick={() => doAct('Start', { otp: otp || undefined, startKm: startKm ? Number(startKm) : undefined })}
              >
                Start ride
              </Button>
            </div>
          )}

          {ride.status === 'Started' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ride-end-km" className="field-label">End KM</label>
                  <Input id="ride-end-km" type="number" value={endKm} onChange={(e) => setEndKm(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="ride-toll" className="field-label">Toll (₹)</label>
                  <Input id="ride-toll" type="number" value={toll} onChange={(e) => setToll(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="ride-park" className="field-label">Parking (₹)</label>
                  <Input id="ride-park" type="number" value={parking} onChange={(e) => setParking(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="ride-notes" className="field-label">Notes</label>
                  <Input id="ride-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
                </div>
              </div>
              <Button
                disabled={act.isPending}
                onClick={() =>
                  doAct('Complete', {
                    endKm: endKm ? Number(endKm) : undefined,
                    toll: toll ? Number(toll) : undefined,
                    parking: parking ? Number(parking) : undefined,
                    notes: notes || undefined,
                  })
                }
              >
                Complete ride
              </Button>
            </div>
          )}

          {ride.status === 'Completed' && (
            <p role="status" className="rounded-md bg-ok/10 p-3 text-sm font-medium text-ok">
              Ride completed — booking moved to Completed.
            </p>
          )}
        </div>
      )}
    </Drawer>
  );
}
