import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useBookingWizard } from '@/features/bookings/hooks/useBookingWizard';
import { useCreateBooking, useRecordPayment, useQuotes } from '@/features/bookings/hooks/useBookings';
import { leadsApi } from '@/features/leads/api/leads.api';
import { bookingsApi, pricingApi } from '@/features/bookings/api/bookings.api';
import { BookingWizard } from '@/features/bookings/components/BookingWizard';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { ConflictConfirmModal, type Conflict } from '@/shared/components/feedback/ConflictConfirmModal';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

export function BookingCreatePage() {
  const can = useCan();
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const quoteId = params.get('quoteId');
  const leadIdParam = params.get('leadId');
  const { data: quotes } = useQuotes();
  const preset = quotes?.find((q) => q._id === quoteId);

  const wizard = useBookingWizard(
    preset
      ? {
          customerId: preset.customerId ?? '',
          leadId: preset.leadId ?? '',
          vehicleCategory: preset.vehicleCategory,
          packageId: preset.packageId ?? '',
        }
      : undefined,
  );
  const { mutate: create, isPending: creating } = useCreateBooking();
  const { mutate: recordPayment } = useRecordPayment();
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null);

  // Lead → booking: prefill trip + customer from the lead
  useEffect(() => {
    if (!leadIdParam || !can('leads.view')) return;
    leadsApi
      .get(leadIdParam)
      .then((lead) =>
        wizard.patch({
          leadId: lead._id,
          customerId: lead.customerId ?? '',
          pickup: lead.pickup ?? '',
          drop: lead.drop ?? '',
          vehicleCategory: lead.vehicleCategory ?? wizard.state.vehicleCategory,
        }),
      )
      .catch(() => toast('Could not load lead details', 'danger'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadIdParam]);

  if (!can('bookings.create')) return <AccessDenied permission="bookings.create" />;

  const buildInput = (force: boolean) => {
    const s = wizard.state;
    return {
      bookingType: s.bookingType,
      trip: {
        pickup: s.pickup,
        drop: s.drop,
        ...(s.returnAt ? { returnAt: new Date(s.returnAt).toISOString() } : {}),
        ...(s.flightNumber ? { flightNumber: s.flightNumber } : {}),
      },
      customerId: s.customerId || undefined,
      leadId: s.leadId || undefined,
      quoteId: quoteId ?? wizard.quote?._id,
      packageId: s.packageId || undefined,
      vehicleId: s.vehicleId || undefined,
      withDriver: s.withDriver,
      force,
      estimatedKm: s.estimatedKm ? Number(s.estimatedKm) : undefined,
      estimatedHours: s.estimatedHours ? Number(s.estimatedHours) : undefined,
      discount: s.couponDiscount || undefined,
      scheduledAt: s.scheduledAt ? new Date(s.scheduledAt).toISOString() : undefined,
      notes: s.notes || undefined,
    };
  };

  const confirm = (force = false) => {
    const s = wizard.state;
    if (!wizard.quote && !quoteId) {
      toast('Calculate a price first', 'danger');
      return;
    }
    create(
      buildInput(force),
      {
        onError: async (err: unknown) => {
          // If the server blocked on availability, surface the structured
          // conflicts in the shared modal instead of a bare error.
          if (force || !s.vehicleId) return;
          const direct = err instanceof ApiError ? (err.conflicts ?? []) : [];
          if (direct.length > 0) {
            setConflicts(direct);
            return;
          }
          try {
            const r = await bookingsApi.checkAvailability({
              vehicleId: s.vehicleId || undefined,
              scheduledAt: s.scheduledAt ? new Date(s.scheduledAt).toISOString() : undefined,
            });
            if (!r.available) setConflicts(r.conflicts);
          } catch {
            /* toast from the mutation already explains */
          }
        },
        onSuccess: async (booking) => {
          wizard.setBooking(booking);
          // redeem AFTER creation so points link to the booking (server re-validates)
          if (s.rewardPoints && Number(s.rewardPoints) > 0 && s.customerId && can('rewards.manage')) {
            try {
              const r = await pricingApi.redeem({
                customerId: s.customerId,
                points: Number(s.rewardPoints),
                bookingTotal: booking.pricingSnapshot.total,
                bookingId: booking._id,
              });
              wizard.patch({ rewardValue: r.value });
            } catch {
              toast('Reward redemption failed — booking kept without it', 'danger');
            }
          }
          if (s.payAmount && Number(s.payAmount) > 0) {
            recordPayment({
              bookingId: booking._id,
              amount: Number(s.payAmount),
              method: s.payMethod,
              // Phase 3: UUID idempotency per payment attempt.
              idempotencyKey: crypto.randomUUID(),
            });
          }
          toast(`Booking ${booking.bookingNumber} created`, 'ok');
          navigate(`/admin/bookings/${booking._id}`);
        },
      },
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="New booking"
        description={preset ? `From quote ${preset.quoteNumber} — server totals carry over.` : 'Every total is calculated by the server before you confirm.'}
      />
      <BookingWizard wizard={wizard} onConfirm={() => confirm(false)} confirming={creating} />
      <ConflictConfirmModal
        open={conflicts !== null}
        onClose={() => setConflicts(null)}
        conflicts={conflicts ?? []}
        confirming={creating}
        actionLabel="Create anyway"
        context="This trip clashes with the bookings below. Create anyway only after checking with the team — your name is recorded on the override."
        onConfirm={() => {
          setConflicts(null);
          confirm(true);
        }}
      />
    </div>
  );
}
