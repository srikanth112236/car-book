import { useState } from 'react';
import { useAssignBooking, useCheckAvailability } from '@/features/bookings/hooks/useBookings';
import { EligibleDriversList } from './EligibleDriversList';
import { Drawer } from '@/shared/components/ui/Drawer';
import { ConflictConfirmModal, hasBookingClash, type Conflict } from '@/shared/components/feedback/ConflictConfirmModal';
import type { DispatchItem } from '@/features/operations/types';
import type { Driver } from '@/features/drivers/types';

export function DriverAssignDrawer({
  item,
  branchId,
  onClose,
}: {
  item: DispatchItem | null;
  branchId?: string;
  onClose: () => void;
}) {
  const { mutate, isPending } = useAssignBooking();
  const { mutate: check, isPending: checking } = useCheckAvailability();
  const [pending, setPending] = useState<{ driver: Driver; conflicts: Conflict[] } | null>(null);

  const close = () => {
    setPending(null);
    onClose();
  };

  const save = (driverId: string, force: boolean) => {
    if (!item) return;
    mutate(
      { id: item._id, patch: { driverId, force } },
      { onSuccess: close },
    );
  };

  const pick = (driver: Driver) => {
    if (!item) return;
    // Probe first so clashes show with details instead of a bare error
    check(
      { driverId: driver._id, scheduledAt: item.scheduledAt },
      {
        onSuccess: (r) => {
          if (r.available) save(driver._id, false);
          else setPending({ driver, conflicts: r.conflicts });
        },
      },
    );
  };

  return (
    <>
      <Drawer open={item !== null} onClose={close} title={item ? `Assign driver — ${item.bookingNumber}` : 'Assign driver'}>
        <p className="mb-3 text-sm text-ink-mute">
          Only available, branch-matching drivers are listed. Every pick is re-checked against
          {item?.scheduledAt ? ` ${new Date(item.scheduledAt).toLocaleString()}` : ' the trip time'} before saving.
        </p>
        <EligibleDriversList branchId={branchId} onPick={pick} picking={isPending || checking} />
      </Drawer>
      <ConflictConfirmModal
        open={pending !== null}
        onClose={() => setPending(null)}
        conflicts={pending?.conflicts ?? []}
        confirming={isPending}
        context={
          item && pending
            ? hasBookingClash(pending.conflicts)
              ? `Assigning to ${item.bookingNumber} anyway will double-book the trips below. Confirm only after checking with the team — your name is recorded on the override.`
              : `Assigning to ${item.bookingNumber} will override the restrictions below. Confirm only after checking with the team — your name is recorded on the override.`
            : undefined
        }
        onConfirm={() => pending && save(pending.driver._id, true)}
      />
    </>
  );
}
