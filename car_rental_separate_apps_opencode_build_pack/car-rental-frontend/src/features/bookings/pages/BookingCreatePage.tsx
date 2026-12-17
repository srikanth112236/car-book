import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useBookingWizard } from '@/features/bookings/hooks/useBookingWizard';
import { buildTrip } from '@/features/bookings/hooks/useBookingWizard';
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
import { Card } from '@/shared/components/ui/Card';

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
  const [doorstep, setDoorstep] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [waiverTier, setWaiverTier] = useState<'' | 'basic' | 'plus' | 'premium'>('');
  const [waiverAccepted, setWaiverAccepted] = useState(false);
  const [complianceBlock, setComplianceBlock] = useState<{ vehicleId: string; message: string } | null>(null);

  const wizard = useBookingWizard(
    preset
      ? {
          customerId: preset.customerId ?? '',
          leadId: preset.leadId ?? '',
          vehicleCategory: preset.vehicleCategory,
          assetClass: preset.assetClass ?? 'car',
          packageId: preset.packageId ?? '',
          rateCardId: preset.rateCardId ?? '',
          vehicleId: '',
          projectSiteId: preset.projectSiteId ?? '',
          pickup: String(preset.trip?.pickup ?? ''),
          drop: String(preset.trip?.drop ?? ''),
          flightNumber: String(preset.trip?.flightNumber ?? ''),
          scheduledAt: (() => {
            const raw = preset.trip?.scheduledAt ?? preset.trip?.pickupDate;
            if (!raw) return '';
            const d = new Date(String(raw));
            if (!Number.isFinite(d.getTime())) return '';
            const p = (n: number) => String(n).padStart(2, '0');
            return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
          })(),
          returnAt: (() => {
            const raw = preset.trip?.returnAt;
            if (!raw) return '';
            const d = new Date(String(raw));
            if (!Number.isFinite(d.getTime())) return '';
            const p = (n: number) => String(n).padStart(2, '0');
            return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
          })(),
          passengers:
            preset.trip?.passengers !== undefined ? String(preset.trip.passengers) : '',
          manifestText: (() => {
            const manifest = Array.isArray(preset.trip?.manifest)
              ? preset.trip.manifest
              : Array.isArray(preset.manifest)
                ? preset.manifest
                : [];
            return manifest
              .map((m: any) =>
                m?.phone ? `${m.name ?? ''}, ${m.phone}` : String(m?.name ?? m ?? ''),
              )
              .filter(Boolean)
              .join('\n');
          })(),
          stopsText: (() => {
            const stops = Array.isArray(preset.trip?.stops)
              ? preset.trip.stops
              : Array.isArray(preset.stops)
                ? preset.stops
                : [];
            return stops
              .map((s: any) => (typeof s === 'string' ? s : String(s?.name ?? '')))
              .filter(Boolean)
              .join('\n');
          })(),
          consignor: String(preset.trip?.consignor ?? ''),
          consignee: String(preset.trip?.consignee ?? ''),
          loadType: String(preset.trip?.loadType ?? ''),
          tonnage:
            preset.trip?.tonnage !== undefined ? String(preset.trip.tonnage) : '',
          siteName: String(preset.trip?.site ?? preset.trip?.siteName ?? ''),
          siteAddress: String(preset.trip?.siteAddress ?? ''),
          containerNumber: String(preset.trip?.containerNumber ?? ''),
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
    const trip = buildTrip(s);
    return {
      bookingType: s.bookingType,
      rentalModel: s.rentalModel || undefined,
      tripType: s.tripType || undefined,
      // Stamp the active hub so hub-scoped staff see their bookings.
      branchId: activeBranchId && activeBranchId !== 'all' ? activeBranchId : undefined,
      trip,
      assetClass: s.assetClass,
      stops: Array.isArray(trip.stops) ? trip.stops : undefined,
      manifest: Array.isArray(trip.manifest) ? trip.manifest : undefined,
      projectSiteId: s.projectSiteId || undefined,
      customerId: s.customerId || undefined,
      leadId: s.leadId || undefined,
      quoteId: quoteId ?? wizard.quote?._id,
      packageId: s.packageId || undefined,
      rateCardId: s.rateCardId || undefined,
      rateUnit: s.rateUnit || undefined,
      units: s.units ? Number(s.units) : undefined,
      vehicleId: s.vehicleId || undefined,
      withDriver: s.withDriver,
      force,
      estimatedKm: s.estimatedKm ? Number(s.estimatedKm) : undefined,
      estimatedHours: s.estimatedHours ? Number(s.estimatedHours) : undefined,
      discountCode: s.couponDiscount > 0 && s.coupon.trim() ? s.coupon.trim() : undefined,
      scheduledAt: s.scheduledAt ? new Date(s.scheduledAt).toISOString() : undefined,
      notes: s.notes || undefined,
      handoverMode: doorstep ? ('doorstep' as const) : ('hub' as const),
      deliveryAddress: doorstep ? deliveryAddress.trim() || undefined : undefined,
      damageWaiverTier: waiverTier || undefined,
      damageWaiverAccepted: waiverTier ? waiverAccepted : undefined,
    };
  };

  const isDuplicateNumber = (err: unknown) =>
    err instanceof ApiError &&
    (err.code === 'DUPLICATE_ENTRY' ||
      (err.status === 409 && /bookingNumber|duplicate|BK-/i.test(err.message)));

  const confirm = (force = false) => {
    const s = wizard.state;
    setComplianceBlock(null);
    if (!wizard.quote && !quoteId) {
      toast('Calculate a price first', 'danger');
      return;
    }
    if (doorstep && !deliveryAddress.trim()) {
      toast('Enter the doorstep delivery address', 'danger');
      return;
    }
    if (waiverTier && !waiverAccepted) {
      toast('Accept the damage waiver terms before confirming', 'danger');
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
          if (
            err instanceof ApiError &&
            (err.code === 'COMPLIANCE_BLOCKED' || /blocked by compliance/i.test(err.message))
          ) {
            // Persistent inline alert with a deep link to the vehicle's papers.
            setComplianceBlock({ vehicleId: s.vehicleId, message: err.message });
            return;
          }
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
          setComplianceBlock(null);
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

      {complianceBlock && (
        <div
          role="alert"
          data-testid="compliance-block-alert"
          className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="font-bold">This vehicle can’t be booked until its papers are added</p>
            <p className="mt-0.5 text-xs leading-relaxed">{complianceBlock.message}</p>
          </div>
          <Link
            to={`/admin/vehicles/${complianceBlock.vehicleId}?tab=compliance`}
            className="inline-flex shrink-0 items-center justify-center rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-rose-700"
          >
            Add vehicle papers →
          </Link>
        </div>
      )}

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-ink">Handover & protection</h3>
            <p className="text-xs text-ink-soft">Doorstep and damage waiver are priced by the server when you confirm.</p>
          </div>
          <label className="flex items-center gap-2 text-xs font-bold text-ink">
            <input
              type="checkbox"
              checked={doorstep}
              onChange={(e) => setDoorstep(e.target.checked)}
              className="h-4 w-4 rounded border-line text-brand-600"
            />
            Doorstep delivery & collection
          </label>
        </div>
        {doorstep && (
          <div className="space-y-1">
            <label className="field-label">Delivery address</label>
            <input
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.target.value)}
              placeholder="Full address with landmark"
              className="h-11 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink"
            />
            <p className="text-[11px] text-ink-mute">
              Doorstep fee is priced by the server (default ₹499; ₹0 when the selected package already includes mobilisation).
            </p>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="space-y-1">
            <label className="field-label">Damage waiver</label>
            <select
              value={waiverTier}
              onChange={(e) => {
                setWaiverTier(e.target.value as any);
                setWaiverAccepted(false);
              }}
              className="h-11 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink"
            >
              <option value="">No waiver</option>
              <option value="basic">Basic · 5% · covers ₹15,000</option>
              <option value="plus">Plus · 9% · covers ₹35,000</option>
              <option value="premium">Premium · 14% · covers ₹60,000</option>
            </select>
          </div>
          {waiverTier && (
            <label className="flex max-w-sm items-start gap-2 rounded-lg border border-line bg-surface-soft/60 p-2 text-[11px] text-ink-soft">
              <input
                type="checkbox"
                checked={waiverAccepted}
                onChange={(e) => setWaiverAccepted(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-line text-brand-600"
              />
              I accept the waiver terms. The fee is charged now and covers approved damage up to the limit.
            </label>
          )}
        </div>
      </Card>

      <BookingWizard wizard={wizard} onConfirm={() => confirm(false)} confirming={creating} />
      {successOpen && wizard.booking && (
        <BookingSuccessOverlay
          booking={wizard.booking}
          customerName={(wizard.booking.customer as any)?.name}
          customerPhone={(wizard.booking.customer as any)?.phone}
          customerEmail={(wizard.booking.customer as any)?.email}
          payable={wizard.booking.pricingSnapshot.total}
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
