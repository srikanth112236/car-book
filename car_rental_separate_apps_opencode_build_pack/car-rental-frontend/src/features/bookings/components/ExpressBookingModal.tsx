import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Combobox } from '@/shared/components/ui/Combobox';
import { Badge } from '@/shared/components/ui/Badge';
import { DateTimePicker } from '@/shared/components/ui/DateTimePicker';
import { useToast } from '@/shared/components/feedback/Toast';
import { useCreateBooking, useCreateQuote, usePackages } from '@/features/bookings/hooks/useBookings';
import { useVehicleAvailability, toIsoForServer } from '@/features/bookings/hooks/useVehicleAvailability';
import { driversApi } from '@/features/drivers/api/drivers.api';
import { leadsApi } from '@/features/leads/api/leads.api';
import { BookingSuccessOverlay } from '@/features/bookings/components/BookingSuccessOverlay';
import { matchPackageCategory } from '@/features/bookings/components/sections/VehiclePackageSections';
import type { Lead } from '@/features/leads/types';

interface ExpressBookingModalProps {
  open: boolean;
  onClose: () => void;
  lead: Lead;
  onSuccess?: (booking: any) => void;
}

const toLocalInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function Detail({ label, value }: { label: string; value?: string | number | null }) {
  if (value === undefined || value === null || value === '') return null;
  return (
    <div>
      <span className="text-xs text-ink-mute">{label}</span>
      <p className="font-medium text-ink">{String(value)}</p>
    </div>
  );
}

export function ExpressBookingModal({ open, onClose, lead, onSuccess }: ExpressBookingModalProps) {
  const navigate = useNavigate();
  const toast = useToast();
  const [step, setStep] = useState<0 | 1>(0);
  const [vehicleId, setVehicleId] = useState('');
  const [driverId, setDriverId] = useState('');
  const [withDriver, setWithDriver] = useState(true);
  const [autoConvertedCustId, setAutoConvertedCustId] = useState(lead.customerId || '');
  const [scheduledAt, setScheduledAt] = useState('');
  const [quoteSig, setQuoteSig] = useState<string | null>(null);
  const [createdBooking, setCreatedBooking] = useState<any>(null);
  const [showSuccess, setShowSuccess] = useState(false);
  const quotedRef = useRef<string | null>(null);

  const { mutate: createQuote, isPending: calculatingQuote, data: quote, reset: resetQuote } = useCreateQuote();
  const { mutate: createBooking, isPending: creatingBooking } = useCreateBooking();
  const { data: packages = [] } = usePackages();

  // Determine booking type from lead primitives (stable across renders)
  const isLocal = !lead.drop;
  const tripTypeLower = (lead.tripType || '').toLowerCase();
  const bookingType = tripTypeLower.includes('round')
    ? 'round-trip'
    : tripTypeLower.includes('hour')
      ? 'hourly'
      : tripTypeLower.includes('airport')
        ? 'airport transfer'
        : tripTypeLower.includes('outstation')
          ? 'outstation'
          : isLocal
            ? 'local package'
            : 'one-way';

  // Fresh state on every open (exactly once per open — no lead-object deps)
  const leadId = lead._id;
  useEffect(() => {
    if (!open) return;
    setStep(0);
    setVehicleId('');
    setDriverId('');
    setWithDriver(true);
    setCreatedBooking(null);
    setShowSuccess(false);
    setQuoteSig(null);
    quotedRef.current = null;
    resetQuote();
    setAutoConvertedCustId(lead.customerId || '');
    // Default schedule: lead travel date+time, else +2h (same rule as full wizard)
    let at = new Date(Date.now() + 2 * 60 * 60 * 1000);
    if (lead.travelDate) {
      try {
        const d = new Date(lead.travelDate);
        if (lead.pickupTime && /^\d{1,2}:\d{2}/.test(lead.pickupTime)) {
          const [hh, mm] = lead.pickupTime.split(':');
          d.setHours(parseInt(hh, 10), parseInt(mm, 10), 0, 0);
        }
        if (!isNaN(d.getTime())) {
          if (d.getTime() < Date.now()) d.setTime(Date.now() + 60 * 60 * 1000);
          at = d;
        }
      } catch {
        /* keep default */
      }
    }
    setScheduledAt(toLocalInput(at));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, leadId]);

  const [showAllVehicles, setShowAllVehicles] = useState(false);

  // Normalize category name
  const matchCategory = (catId?: string, target?: string) => {
    if (!target) return true;
    if (!catId) return false;
    const c1 = catId.toLowerCase().replace(/[^a-z0-9]/g, '');
    const c2 = target.toLowerCase().replace(/[^a-z0-9]/g, '');
    return c1.includes(c2) || c2.includes(c1);
  };

  // Load vehicles (backend returns paged {success, data} — handle both shapes)
  const { data: allVehicles = [], isLoading: loadingVehicles } = useQuery({
    queryKey: ['lookup', 'vehicles'],
    queryFn: () =>
      api<{ success: boolean; data: any[] } | any[]>('/vehicles?page=1&limit=200').then((r) =>
        Array.isArray(r) ? r : r.data || [],
      ),
    enabled: open,
  });

  const baseVehicles = useMemo(() => {
    const list = allVehicles as any[];
    const inCat = list.filter((v) => !lead.vehicleCategory || matchCategory(v.categoryId, lead.vehicleCategory));
    return inCat.length === 0 ? list : inCat;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allVehicles, lead.vehicleCategory]);

  const selectedVehicle = useMemo(
    () => (allVehicles as any[]).find((v) => v._id === vehicleId),
    [allVehicles, vehicleId],
  );

  // Same package rule as the full wizard: fuzzy-match the SELECTED vehicle's
  // family so express pricing uses the same plan + rates.
  const matchedPkg = useMemo(() => {
    const list = ((packages as any[]) ?? []).filter((p: any) => p.active !== false);
    const cat = selectedVehicle?.categoryId || lead.vehicleCategory;
    if (!cat) return list[0] ?? null;
    return list.find((p: any) => matchPackageCategory(p.vehicleCategory, cat)) ?? null;
  }, [packages, selectedVehicle, lead.vehicleCategory]);

  // FREE-for-this-time only: hide Reserved/Assigned/clashing vehicles, exactly
  // like the full booking page. Live /availability/check per candidate.
  const {
    availableIds,
    pending: checkingAvail,
    atIso,
  } = useVehicleAvailability(
    (baseVehicles as any[]).map((v) => v._id),
    scheduledAt,
    matchedPkg?.hours,
    open,
  );
  const availSig = useMemo(() => [...availableIds].sort().join(','), [availableIds]);

  const vehicles = showAllVehicles || !atIso
    ? baseVehicles
    : (baseVehicles as any[]).filter(
        (v) =>
          v._id === vehicleId ||
          ((v.status || '').toLowerCase() === 'available' &&
            (checkingAvail || availableIds.has(v._id))),
      );

  const freeShown = (vehicles as any[]).filter((v) => (v.status || '').toLowerCase() === 'available').length;

  const selectedBusy = Boolean(
    atIso && !checkingAvail && vehicleId && !showAllVehicles &&
    !((selectedVehicle?.status || '').toLowerCase() === 'available' && availableIds.has(vehicleId)),
  );

  // Auto-select the first FREE vehicle once live data resolves
  useEffect(() => {
    if (!open || vehicleId || (vehicles as any[]).length === 0) return;
    if (checkingAvail) return;
    const list = vehicles as any[];
    const pick = list.find((v) => availableIds.has(v._id))
      || list.find((v) => v.status === 'Available')
      || list[0];
    if (pick) setVehicleId(pick._id);
  }, [open, vehicles, vehicleId, checkingAvail, availSig, availableIds]);

  // Load drivers (backend returns a PLAIN ARRAY — not {success,data}).
  const { data: drivers = [], isLoading: loadingDrivers } = useQuery({
    queryKey: ['lookup', 'active-drivers'],
    queryFn: () =>
      driversApi.list().then((r) => {
        const list = (Array.isArray(r) ? r : []) as any[];
        return list
          .filter((d) => d.status !== 'Inactive')
          .sort((a, b) => (a.status === 'Available' ? -1 : 0) - (b.status === 'Available' ? -1 : 0));
      }),
    enabled: open,
  });

  // One server quote per (vehicle + package + customer + driver-mode) combo —
  // guarded so it never spams "Quote calculated" on every render.
  const quoteReqSig = `${vehicleId}|${matchedPkg?._id || 'adhoc'}|${autoConvertedCustId || ''}|${withDriver ? 'driver' : 'self'}`;
  useEffect(() => {
    if (!open || !vehicleId) return;
    if (quotedRef.current === quoteReqSig) return;
    quotedRef.current = quoteReqSig;
    createQuote(
      {
        customerId: autoConvertedCustId || undefined,
        leadId: lead._id,
        trip: {
          pickup: lead.pickup || 'Dispatch Hub',
          drop: lead.drop || (isLocal ? 'City Local' : 'Destination TBD'),
        },
        vehicleCategory: selectedVehicle?.categoryId || lead.vehicleCategory || 'Sedan',
        packageId: matchedPkg?._id || undefined,
        estimatedKm: matchedPkg?.km ?? 100,
        estimatedHours: matchedPkg?.hours ?? 4,
        withDriver,
        driverDays: withDriver ? 1 : 0,
        driverCharge: withDriver ? matchedPkg?.driverAllowance ?? undefined : undefined,
      },
      { onSuccess: () => setQuoteSig(quoteReqSig) },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, quoteReqSig]);

  const quoteFresh = Boolean(quote && quoteSig === quoteReqSig);
  const scheduledValid = Boolean(toIsoForServer(scheduledAt));
  const canConfirm = Boolean(
    vehicleId && quoteFresh && scheduledValid && !selectedBusy && !calculatingQuote && !creatingBooking,
  );

  const handleConfirmExpress = async () => {
    let customerId = autoConvertedCustId || lead.customerId;
    if (!customerId) {
      try {
        const conv = await leadsApi.convert(lead._id);
        const resolvedId = (conv as any)?.customer?._id || conv._id;
        if (resolvedId) {
          customerId = resolvedId;
          setAutoConvertedCustId(resolvedId);
        }
      } catch (err: any) {
        toast(err?.message || 'Failed to auto-convert lead to customer', 'danger');
        return;
      }
    }

    if (!vehicleId) {
      toast('Please select a vehicle for express booking', 'danger');
      return;
    }
    if (!scheduledValid) {
      toast('Pick a valid date & time first', 'danger');
      return;
    }
    if (selectedBusy) {
      toast('Selected vehicle is busy for this time — pick another', 'danger');
      return;
    }
    if (!quoteFresh) {
      toast('Calculating server price for this vehicle — press Confirm again in a moment…', 'danger');
      return;
    }

    createBooking(
      {
        bookingType,
        customerId,
        leadId: lead._id,
        quoteId: quote?._id,
        trip: {
          pickup: lead.pickup || 'Dispatch Hub',
          drop: lead.drop || (isLocal ? 'City Local' : 'Destination TBD'),
        },
        vehicleId,
        driverId: withDriver ? driverId || undefined : undefined,
        withDriver,
        scheduledAt: toIsoForServer(scheduledAt),
        notes: `Express Dispatch from CRM Lead ${lead.leadNumber}${lead.notes ? ` — ${lead.notes}` : ''}`,
      },
      {
        onSuccess: (newBk: any) => {
          // Same 5-sec confirmation + invoice PDF + share flow as full wizard.
          setCreatedBooking(newBk);
          setShowSuccess(true);
          if (onSuccess) onSuccess(newBk);
        },
        onError: (err: any) => {
          toast(err?.message || 'Express booking dispatch failed', 'danger');
        },
      },
    );
  };

  const handleSuccessDone = () => {
    const bk = createdBooking;
    setShowSuccess(false);
    onClose();
    navigate(bk ? `/admin/bookings/${bk._id}` : '/admin/bookings');
  };

  const handleOpenWizard = () => {
    onClose();
    navigate(`/admin/bookings/new?leadId=${lead._id}`);
  };

  const whenLabel = scheduledValid ? new Date(scheduledAt).toLocaleString() : 'Pick date & time';

  return (
    <>
      <Modal open={open} onClose={onClose} title="⚡ Express Booking Dispatch (<15 sec)">
        <div className="space-y-4">
          {/* Stepper */}
          <ol className="flex items-center gap-2 text-xs font-semibold" aria-label="Express steps">
            {['Trip & schedule', 'Vehicle & confirm'].map((label, i) => (
              <li key={label} className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={
                    step === i
                      ? 'flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-white'
                      : 'flex h-6 w-6 items-center justify-center rounded-full bg-ok text-white'
                  }
                >
                  {step === i ? i + 1 : '✓'}
                </span>
                <span className={step === i ? 'text-ink' : 'text-ink-mute'}>{label}</span>
                {i === 0 && <span className="mx-1 text-ink-mute">→</span>}
              </li>
            ))}
          </ol>

          {step === 0 && (
            <div className="space-y-4">
              {/* Complete lead details */}
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-line bg-surface p-3 text-sm">
                <Detail label="Lead" value={`${lead.leadNumber} · ${lead.name}`} />
                <Detail label="Phone" value={lead.phone} />
                <Detail label="Email" value={(lead as any).email} />
                <Detail label="Route" value={[lead.pickup, lead.drop].filter(Boolean).join(' → ') || 'Local / City package'} />
                <Detail label="Travel date" value={[lead.travelDate, lead.pickupTime].filter(Boolean).join(' ')} />
                <Detail label="Passengers" value={lead.passengers} />
                <Detail label="Vehicle category" value={lead.vehicleCategory || 'Sedan'} />
                <Detail label="Trip type" value={bookingType} />
              </div>
              {lead.notes && (
                <p className="rounded-lg border border-line bg-[#f7f9f8] p-3 text-xs text-ink-soft">{lead.notes}</p>
              )}

              {/* Date & time */}
              <div>
                <label htmlFor="ex-when" className="field-label">Date & time *</label>
                <DateTimePicker id="ex-when" value={scheduledAt} onChange={setScheduledAt} />
                {!scheduledValid && (
                  <p className="mt-1 text-xs text-danger">Pick a valid date & time to continue.</p>
                )}
              </div>

              {/* Driver mode — same as full wizard */}
              <div>
                <span className="field-label">Need a driver?</span>
                <div className="flex overflow-hidden rounded-md border border-line">
                  {[
                    { label: 'With driver', value: true },
                    { label: 'Self-drive', value: false },
                  ].map((o) => (
                    <button
                      key={String(o.value)}
                      type="button"
                      aria-pressed={withDriver === o.value}
                      onClick={() => {
                        setWithDriver(o.value);
                        if (!o.value) setDriverId('');
                      }}
                      className={
                        withDriver === o.value
                          ? 'flex-1 border-r border-brand-600 bg-brand-600 py-2.5 text-sm font-semibold text-white last:border-r-0'
                          : 'flex-1 border-r border-line bg-surface py-2.5 text-sm font-medium text-ink-soft last:border-r-0 hover:bg-brand-50'
                      }
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-xs text-ink-mute">
                  {withDriver
                    ? 'Driver: Assigned → Accepted → Arrived → Ride'
                    : 'Self-drive: Confirmed → Ride, no driver steps'}
                </p>
              </div>

              <div className="flex justify-between gap-2 pt-1">
                <Button variant="ghost" size="sm" onClick={handleOpenWizard}>
                  Open in Full Wizard →
                </Button>
                <Button onClick={() => setStep(1)} disabled={!scheduledValid}>
                  Next: vehicle →
                </Button>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              {/* Complete booking summary */}
              <div className="rounded-lg border border-brand-200 bg-brand-50 p-3 text-xs text-brand-900">
                <p className="font-semibold">
                  {[lead.pickup, lead.drop].filter(Boolean).join(' → ') || 'Local / City package'} · {whenLabel}
                </p>
                <p className="mt-0.5 text-brand-700">
                  {lead.name} · {lead.vehicleCategory || 'Sedan'} · {bookingType} · {withDriver ? 'With driver' : 'Self-drive'}
                  {matchedPkg ? ` · ${matchedPkg.name}` : ''}
                </p>
              </div>

              {/* Vehicle Selection — free for this time only */}
              <div>
                <div className="flex items-center justify-between">
                  <label className="field-label mb-0">Assign Vehicle *</label>
                  <button
                    type="button"
                    onClick={() => setShowAllVehicles((v) => !v)}
                    className="text-xs font-semibold text-brand-700 hover:underline"
                  >
                    {showAllVehicles ? 'Free only' : 'Show all fleet'}
                  </button>
                </div>
                {loadingVehicles || checkingAvail ? (
                  <p className="text-xs text-ink-mute" aria-live="polite">
                    {loadingVehicles ? 'Loading fleet...' : 'Checking live availability…'}
                  </p>
                ) : (vehicles as any[]).length === 0 ? (
                  <p className="rounded-md border border-line bg-[#f7f9f8] px-3 py-2.5 text-sm text-ink-mute">
                    No Available vehicles free for {whenLabel} — Reserved / Assigned / On Trip are hidden. Change the time or view all fleet.
                  </p>
                ) : (
                  <>
                    <p className="mb-1 text-xs font-medium text-ink-soft" aria-live="polite">
                      {freeShown} of {(baseVehicles as any[]).length} Available & free for {whenLabel}
                    </p>
                    <Combobox
                      label="Vehicle"
                      value={vehicleId}
                      onChange={setVehicleId}
                      placeholder="Select Available vehicle…"
                      options={(vehicles ?? []).map((v) => ({
                        value: v._id,
                        label: `${v.registrationNumber} · ${v.model || v.categoryId} · ${v.status}`,
                      }))}
                    />
                  </>
                )}
                {selectedBusy && (
                  <p role="alert" className="mt-1 text-xs font-semibold text-danger">
                    Selected vehicle is busy for this time — pick another free vehicle.
                  </p>
                )}
              </div>

              {/* Driver Selection (Optional) */}
              <div className={!withDriver ? 'opacity-50' : undefined}>
                <label className="field-label">
                  Assign Driver {withDriver ? '(Optional — can dispatch later)' : '(Not needed for self-drive)'}
                </label>
                {!withDriver ? (
                  <p className="rounded-md border border-line bg-[#f7f9f8] px-3 py-2.5 text-sm text-ink-mute">
                    Self-drive — no driver will be assigned.
                  </p>
                ) : loadingDrivers ? (
                  <p className="text-xs text-ink-mute">Loading drivers...</p>
                ) : drivers.length === 0 ? (
                  <p className="rounded-md border border-line bg-[#f7f9f8] px-3 py-2.5 text-sm text-ink-mute">
                    No drivers found — continue without one; dispatch can assign later.
                  </p>
                ) : (
                  <Combobox
                    label="Driver"
                    value={driverId}
                    onChange={setDriverId}
                    placeholder="Choose driver or assign later…"
                    options={(drivers ?? []).map((d) => ({
                      value: d._id,
                      label: `${d.name} (${d.phone}) · ${d.status}`,
                    }))}
                  />
                )}
              </div>

              {/* Server Pricing Snapshot — same plan rule as the full wizard */}
              <div className="rounded-lg border border-line bg-[#f7f9f8] p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-ink">Server Price Estimate</span>
                  {calculatingQuote || !quoteFresh ? (
                    <Badge tone="neutral">{quote ? 'Recalculating…' : 'Calculating…'}</Badge>
                  ) : quote ? (
                    <span className="text-base font-bold text-ink">
                      ₹{Number(quote.total ?? 0).toLocaleString()}
                    </span>
                  ) : (
                    <Badge tone="warn">Ready</Badge>
                  )}
                </div>
                <p className="mt-1 text-xs text-ink-mute">
                  {matchedPkg
                    ? `${matchedPkg.name} · ${matchedPkg.hours}h · ${matchedPkg.km}km · ₹${Number(matchedPkg.basePrice ?? 0).toLocaleString()} base — server recalculates and confirms on create.`
                    : 'Ad-hoc pricing (no plan for this category) — server recalculates and confirms on create.'}
                </p>
              </div>

              {/* Actions */}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between pt-2">
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setStep(0)}>
                    ← Back
                  </Button>
                  <Button variant="ghost" size="sm" onClick={handleOpenWizard}>
                    Open in Full Wizard →
                  </Button>
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={onClose}>
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    onClick={handleConfirmExpress}
                    loading={creatingBooking || calculatingQuote}
                    disabled={!canConfirm}
                    title={
                      selectedBusy
                        ? 'Vehicle busy for this time'
                        : !quoteFresh
                          ? 'Waiting for fresh server price…'
                          : undefined
                    }
                  >
                    ⚡ Confirm & Dispatch
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {showSuccess && createdBooking && (
        <BookingSuccessOverlay
          booking={createdBooking}
          customerName={lead.name}
          customerPhone={lead.phone}
          customerEmail={(lead as any).email}
          payable={Number(quote?.total ?? createdBooking.pricingSnapshot?.total ?? 0)}
          onDone={handleSuccessDone}
        />
      )}
    </>
  );
}
