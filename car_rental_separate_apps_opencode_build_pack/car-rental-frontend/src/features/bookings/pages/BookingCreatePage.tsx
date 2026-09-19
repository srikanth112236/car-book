import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useBookingWizard } from '@/features/bookings/hooks/useBookingWizard';
import { useCreateBooking, useRecordPayment, useQuotes } from '@/features/bookings/hooks/useBookings';
import { leadsApi } from '@/features/leads/api/leads.api';
import { useBranchStore } from '@/app/branch-store';
import { bookingsApi, pricingApi } from '@/features/bookings/api/bookings.api';
import { BookingWizard } from '@/features/bookings/components/BookingWizard';
import { BookingSuccessOverlay } from '@/features/bookings/components/BookingSuccessOverlay';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { ConflictConfirmModal, type Conflict } from '@/shared/components/feedback/ConflictConfirmModal';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';
import { BookingQuotaWidget } from '@/features/bookings/components/BookingQuotaWidget';
import { useBookingQuota } from '@/features/bookings/hooks/useBookingQuota';

export function BookingCreatePage() {
  const can = useCan();
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const quoteId = params.get('quoteId');
  const leadIdParam = params.get('leadId');
  const { data: quotes } = useQuotes();
  const quota = useBookingQuota();
  const quotaLocked = Boolean(quota.data?.isTrial && quota.data.reached);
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
  const { activeBranchId } = useBranchStore();
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null);
  const [successOpen, setSuccessOpen] = useState(false);
  const retryRef = useRef(0);
  const finderPrefillDone = useRef(false);

  // Lead → booking: prefill trip + customer from the lead with smart step landing
  useEffect(() => {
    if (!leadIdParam || !can('leads.view')) return;
    (async () => {
      try {
        const lead = await leadsApi.get(leadIdParam);
        let customerId = lead.customerId;
        // If lead is not yet converted to a customer, auto-convert it seamlessly
        if (!customerId && can('leads.edit')) {
          try {
            const conv = await leadsApi.convert(lead._id);
            customerId = (conv as any)?.customer?._id || conv._id;
          } catch (cErr) {
            console.warn('Auto-convert on deep link notice:', cErr);
          }
        }
        wizard.patchFromLead(lead, customerId);
        toast(`Imported from Lead ${lead.leadNumber} — proceed to vehicle selection`, 'ok');
      } catch {
        toast('Could not load lead details', 'danger');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadIdParam]);

  // "Find free" deep-link from Availability: prefill verified-free vehicle + time.
  useEffect(() => {
    if (finderPrefillDone.current) return;
    const fv = params.get('fv');
    if (!fv) return;
    finderPrefillDone.current = true;
    const fat = params.get('fat');
    const patch: Record<string, string | boolean> = { vehicleId: fv };
    const fcat = params.get('fcat');
    if (fcat) patch.vehicleCategory = fcat;
    if (fat) {
      const d = new Date(fat);
      if (Number.isFinite(d.getTime())) {
        const p = (n: number) => String(n).padStart(2, '0');
        patch.scheduledAt = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
      }
    }
    const fmode = params.get('fmode');
    if (fmode === 'self') patch.withDriver = false;
    const fhrs = params.get('fhrs');
    if (fhrs && Number(fhrs) > 0) patch.estimatedHours = fhrs;
    wizard.patch(patch as any);
    toast('Vehicle & time prefilled from Availability — pick a customer to continue', 'ok');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  if (!can('bookings.create')) return <AccessDenied permission="bookings.create" />;

  if (quotaLocked) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="New booking"
          description="Your free trial booking quota has been reached — upgrade to resume creating trips."
        />
        <BookingQuotaWidget />
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <div className="text-4xl mb-2">🔒</div>
          <h2 className="text-base font-black text-slate-900">Trial Booking Quota Reached</h2>
          <p className="text-xs text-slate-600 mt-1 max-w-md mx-auto">
            Your free trial allows {quota.data?.trialBookingLimit ?? 'a limited number of'} bookings.
            Upgrade to an active SaaS plan to unlock unlimited trips.
          </p>
        </div>
      </div>
    );
  }

  const buildInput = (force: boolean) => {
    const s = wizard.state;
    return {
      bookingType: s.bookingType,
      // Stamp the active hub so hub-scoped staff see their bookings.
      branchId: activeBranchId && activeBranchId !== 'all' ? activeBranchId : undefined,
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

  const isDuplicateNumber = (err: unknown) =>
    err instanceof ApiError &&
    (err.code === 'DUPLICATE_ENTRY' ||
      (err.status === 409 && /bookingNumber|duplicate|BK-/i.test(err.message)));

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
          // Server now self-heals + retries bookingNumbers, but if a stale
          // counter still 409s, retry once more client-side instead of failing.
          if (isDuplicateNumber(err) && retryRef.current < 2) {
            retryRef.current += 1;
            toast('Reference clashed — retrying with next reference…', 'ok');
            confirm(force);
            return;
          }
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
          retryRef.current = 0;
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
          // Show the 5s confirmation screen (PDF + share) before redirecting.
          setSuccessOpen(true);
        },
      },
    );
  };

  const goToBooking = () => {
    const b = wizard.booking;
    setSuccessOpen(false);
    navigate(b ? `/admin/bookings/${b._id}` : '/admin/bookings');
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="New booking"
        description={preset ? `From quote ${preset.quoteNumber} — server totals carry over.` : 'Every total is calculated by the server before you confirm.'}
      />
      <BookingWizard wizard={wizard} onConfirm={() => confirm(false)} confirming={creating} />
      {successOpen && wizard.booking && (
        <BookingSuccessOverlay
          booking={wizard.booking}
          customerName={(wizard.booking.customer as any)?.name}
          customerPhone={(wizard.booking.customer as any)?.phone}
          customerEmail={(wizard.booking.customer as any)?.email}
          payable={
            wizard.quote
              ? Math.max(0, wizard.quote.total - wizard.state.couponDiscount - wizard.state.rewardValue)
              : wizard.booking.pricingSnapshot.total
          }
          onDone={goToBooking}
        />
      )}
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
