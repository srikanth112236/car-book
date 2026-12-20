import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import {
  DELIVERY_VEHICLE_CLASS_META,
  describeCancellationRule,
  describeLineItem,
  formatDeliveryMoney,
  formatQuoteValidUntil,
  vehicleClassLabel,
  type DeliveryFormState,
} from '../../lib/delivery-booking';
import type {
  DeliveryQuoteResult,
  DeliveryServiceabilityResult,
  DeliveryVehicleClass,
} from '../../types/delivery';
import type { DeliveryPhase } from './DeliveryBookingForm';

const INPUT_BASE =
  'h-11 w-full min-w-0 rounded-xl border bg-white px-3 text-sm font-medium text-[#12201c] outline-none transition placeholder:font-normal placeholder:text-[#9aa39f] focus:border-[#0f5e4f] focus:ring-2 focus:ring-[#0f5e4f]/15 disabled:cursor-not-allowed disabled:opacity-60';
const LABEL_BASE =
  'mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#77807b]';

function inputClass(hasError: boolean) {
  return `${INPUT_BASE} ${hasError ? 'border-red-300 focus:border-red-400 focus:ring-red-200/60' : 'border-[#ddd6c8]'}`;
}

function QuoteSkeleton() {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="delivery-quote-skeleton"
      className="mt-5 rounded-2xl border border-[#e8e2d7] bg-[#fffdf9] p-4"
    >
      <span className="sr-only">Fetching your transparent quote…</span>
      <div className="flex items-center gap-2 text-xs font-semibold text-[#5d6a65]">
        <Loader2 size={14} aria-hidden className="animate-spin text-[#0f5e4f]" />
        Fetching your transparent quote…
      </div>
      <div className="mt-4 space-y-2.5">
        <div className="mk-shimmer h-4 w-2/5 rounded" />
        <div className="mk-shimmer h-3 w-3/4 rounded" />
        <div className="mk-shimmer h-3 w-2/3 rounded" />
        <div className="mk-shimmer h-3 w-1/2 rounded" />
        <div className="mt-4 flex items-center justify-between border-t border-[#f0ebe1] pt-3">
          <div className="mk-shimmer h-5 w-24 rounded" />
          <div className="mk-shimmer h-7 w-28 rounded-full" />
        </div>
      </div>
    </div>
  );
}

function ServiceabilitySkeleton() {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="delivery-serviceability-skeleton"
      className="rounded-[24px] border border-[#e2dcd0] bg-[#fffdf9] p-5"
    >
      <span className="sr-only">Checking serviceability…</span>
      <div className="flex items-center gap-2 text-xs font-semibold text-[#5d6a65]">
        <Loader2 size={14} aria-hidden className="animate-spin text-[#0f5e4f]" />
        Checking service zone, 40 km road cap and vehicle capacity…
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="mk-shimmer h-20 rounded-2xl" />
        <div className="mk-shimmer h-20 rounded-2xl" />
        <div className="mk-shimmer h-20 rounded-2xl" />
      </div>
    </div>
  );
}

export interface DeliveryQuotePanelProps {
  form: DeliveryFormState;
  errors: Record<string, string>;
  phase: DeliveryPhase;
  serviceability: DeliveryServiceabilityResult | null;
  serviceabilityError: string | null;
  quote: DeliveryQuoteResult | null;
  quoteError: string | null;
  selectedClass: DeliveryVehicleClass | null;
  bookingError: string | null;
  onSelectClass: (vehicleClass: DeliveryVehicleClass) => void;
  onRefreshQuote: () => void;
  onContactChange: (field: keyof DeliveryFormState, value: string | boolean) => void;
  onBook: () => void;
}

/**
 * Step 2/3 — serviceability result, vehicle class cards, transparent quote
 * breakdown and contact/confirmation panel (Chunk 2.9).
 */
export function DeliveryQuotePanel({
  form,
  errors,
  phase,
  serviceability,
  serviceabilityError,
  quote,
  quoteError,
  selectedClass,
  bookingError,
  onSelectClass,
  onRefreshQuote,
  onContactChange,
  onBook,
}: DeliveryQuotePanelProps) {
  if (phase === 'checking' && !serviceability) return <ServiceabilitySkeleton />;

  if (!serviceability && !serviceabilityError && phase !== 'quoting') return null;

  return (
    <div className="space-y-5">
      {phase === 'checking' && !serviceability ? <ServiceabilitySkeleton /> : null}

      {serviceabilityError ? (
        <div
          role="alert"
          data-testid="delivery-serviceability-error"
          className="rounded-[24px] border border-red-200 bg-red-50/70 p-5"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={18} aria-hidden className="mt-0.5 shrink-0 text-red-600" />
            <div className="min-w-0">
              <h3 className="mk-display text-base font-bold text-red-900">We can&apos;t deliver this route right now</h3>
              <p className="mt-1 text-xs leading-relaxed text-red-800">{serviceabilityError}</p>
              <p className="mt-2 text-[10px] leading-relaxed text-red-700/80">
                No quote was generated and no payment was started. Adjust pickup/drop or parcel details and check again.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {serviceability && serviceability.serviceable ? (
        <>
          <section
            aria-labelledby="delivery-serviceability-title"
            data-testid="delivery-serviceability-result"
            className="rounded-[24px] border border-[#cfe0d9] bg-[#fffdf9] p-5 shadow-[0_20px_50px_-40px_rgba(18,32,28,0.5)]"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#edf4f1] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#0f5e4f]">
                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#0f5e4f] text-[9px] font-black text-white">
                    2
                  </span>
                  Serviceability
                </span>
                <h2 id="delivery-serviceability-title" className="mk-display mt-2 flex items-center gap-1.5 text-lg font-bold text-[#12201c] sm:text-xl">
                  <CheckCircle2 size={18} aria-hidden className="text-[#0f5e4f]" /> Serviceable
                </h2>
              </div>
              {serviceability.approximate ? (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-amber-800">
                  Approximate road distance
                </span>
              ) : (
                <span className="rounded-full border border-[#cfe0d9] bg-[#edf4f1] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-[#0f5e4f]">
                  Road distance verified
                </span>
              )}
            </div>
            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] px-3.5 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#8b948f]">Road distance</div>
                <div className="mt-0.5 text-lg font-bold text-[#12201c]">{Number(serviceability.distanceKm ?? 0).toFixed(1)} km</div>
              </div>
              <div className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] px-3.5 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#8b948f]">Estimated travel</div>
                <div className="mt-0.5 text-lg font-bold text-[#12201c]">~{Math.round(Number(serviceability.durationMin ?? 0))} min</div>
              </div>
              <div className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] px-3.5 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#8b948f]">Vehicle classes</div>
                <div className="mt-0.5 text-lg font-bold text-[#12201c]">
                  {serviceability.eligibleVehicleClasses.length} eligible
                </div>
              </div>
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-[#7a837e]">
              Source: {serviceability.distanceSource}
              {serviceability.approximate
                ? ' — approximate distance from the dev routing adapter; live road routing is used when configured.'
                : ''}
              {typeof serviceability.addressConfidence === 'number'
                ? ` · Address confidence ${Math.round(serviceability.addressConfidence * 100)}%`
                : ''}
              {serviceability.prohibitedCheck?.allowed === false ? ' · Prohibited item check flagged' : ''}
            </p>
          </section>

          <section aria-labelledby="delivery-classes-title" className="rounded-[24px] border border-[#e2dcd0] bg-[#fffdf9] p-5">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h3 id="delivery-classes-title" className="mk-display text-lg font-bold text-[#12201c]">
                  Choose a vehicle class
                </h3>
                <p className="mt-0.5 text-xs text-[#6b746f]">Your quote updates for the selected class.</p>
              </div>
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#8b948f]">
                <Truck size={12} aria-hidden /> {serviceability.eligibleVehicleClasses.length} fit this parcel
              </span>
            </div>
            <div role="group" aria-label="Vehicle classes" className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {serviceability.eligibleVehicleClasses.map((vehicleClass) => {
                const meta = DELIVERY_VEHICLE_CLASS_META[vehicleClass];
                const active = selectedClass === vehicleClass;
                return (
                  <button
                    key={vehicleClass}
                    type="button"
                    data-testid={`vehicle-class-${vehicleClass}`}
                    aria-pressed={active}
                    disabled={phase !== 'idle'}
                    onClick={() => onSelectClass(vehicleClass)}
                    className={`mk-tap group relative flex min-h-[100px] w-full min-w-0 flex-col items-start rounded-2xl border p-3.5 text-left transition disabled:cursor-not-allowed disabled:opacity-70 ${
                      active
                        ? 'border-[#0f5e4f] bg-[#eef5f2] shadow-[0_16px_34px_-26px_rgba(15,94,79,0.9)]'
                        : 'border-[#e5dfd3] bg-white hover:border-[#9ac7b9]'
                    }`}
                  >
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#12201c]">{vehicleClassLabel(vehicleClass)}</span>
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                          active ? 'border-[#0f5e4f] bg-[#0f5e4f] text-white' : 'border-[#d5cfc3] bg-white text-transparent'
                        }`}
                      >
                        <Check size={12} aria-hidden />
                      </span>
                    </span>
                    <span className="mt-1 block text-[10px] leading-relaxed text-[#6b746f]">
                      {meta?.blurb ?? 'Eligible for this parcel'}
                    </span>
                    <span className="mt-2 inline-flex rounded-full bg-white/80 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-[#0f5e4f]">
                      {active ? 'Selected' : 'Tap to quote'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </>
      ) : null}

      {serviceability?.serviceable && phase === 'quoting' && !quote ? <QuoteSkeleton /> : null}

      {serviceability?.serviceable && quoteError ? (
        <div role="alert" data-testid="delivery-quote-error" className="rounded-[24px] border border-red-200 bg-red-50/70 p-5">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={18} aria-hidden className="mt-0.5 shrink-0 text-red-600" />
            <div className="min-w-0">
              <h3 className="mk-display text-base font-bold text-red-900">Quote unavailable</h3>
              <p className="mt-1 text-xs leading-relaxed text-red-800">{quoteError}</p>
              <button
                type="button"
                onClick={onRefreshQuote}
                disabled={phase !== 'idle'}
                className="mk-tap mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-red-300 bg-white px-3 py-1.5 text-[11px] font-bold text-red-800 disabled:opacity-60"
              >
                <RefreshCw size={12} aria-hidden /> Retry quote
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {serviceability?.serviceable && quote ? (
        <>
          <section
            id="delivery-quote-section"
            aria-labelledby="delivery-quote-title"
            data-testid="delivery-quote"
            className="rounded-[28px] border border-[#e2dcd0] bg-[#fffdf9] p-5 shadow-[0_24px_60px_-46px_rgba(18,32,28,0.55)] sm:p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 id="delivery-quote-title" className="mk-display text-xl font-bold text-[#12201c] sm:text-2xl">
                  Transparent quote
                </h2>
                <p className="mt-1 text-xs text-[#6b746f]">
                  {vehicleClassLabel(quote.vehicleClass)} · {Number(quote.distanceKm).toFixed(1)} km · ~{Math.round(quote.durationMin)} min
                  {quote.approximate ? ' · approximate distance' : ''}
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e5dfd3] bg-[#fbf9f4] px-2.5 py-1 text-[10px] font-semibold text-[#6b746f]">
                <Clock size={11} aria-hidden />
                {quote.expiresAt ? `Locked until ${formatQuoteValidUntil(quote.expiresAt)} IST` : '5-minute price lock'}
              </span>
            </div>

            <ul className="mt-5 divide-y divide-[#f0ebe1] border-y border-[#f0ebe1]">
              {quote.lineItems.map((item) => (
                <li key={item.code} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                  <span className="min-w-0 text-[#3d4944]">{describeLineItem(item)}</span>
                  <span className="shrink-0 font-semibold tabular-nums text-[#12201c]">{formatDeliveryMoney(item.amount)}</span>
                </li>
              ))}
            </ul>

            <div className="mt-4 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-3 text-[#5d6a65]">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatDeliveryMoney(quote.subtotal)}</span>
              </div>
              <div className="flex items-center justify-between gap-3 text-[#5d6a65]">
                <span>GST ({Number(quote.taxPct)}%)</span>
                <span className="tabular-nums">{formatDeliveryMoney(quote.tax)}</span>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-dashed border-[#dfd8cb] pt-2.5 text-base font-bold text-[#12201c]">
                <span>Total payable</span>
                <span className="tabular-nums" data-testid="delivery-quote-total">
                  {formatDeliveryMoney(quote.total)}
                </span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-3.5">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6b746f]">
                  <ShieldAlert size={12} aria-hidden /> Cancellation policy
                </div>
                <ul className="mt-2 space-y-1.5">
                  {quote.cancellationSchedule.map((rule) => {
                    const info = describeCancellationRule(rule);
                    return (
                      <li key={rule.stage} className="flex flex-wrap items-start justify-between gap-2 text-[11px]">
                        <span className="text-[#3d4944]">{info.label}</span>
                        <span className="font-semibold text-[#12201c]">{info.detail}</span>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-2 text-[10px] leading-relaxed text-[#8b948f]">Provisional D9 policy defaults; shown before you pay.</p>
              </div>
              <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3.5">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-amber-900">
                  <ShieldCheck size={12} aria-hidden /> Declared-value insurance
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-amber-900">
                  {quote.insurance?.disclosure ||
                    'Insurance not yet active. Declared value is recorded for disclosure only.'}
                </p>
                <p className="mt-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-amber-800">
                  {quote.insurance?.active ? 'Cover active' : 'Not active — no coverage claimed'}
                </p>
              </div>
            </div>
            {quote.approximate ? (
              <p className="mt-3 text-[10px] leading-relaxed text-[#8b948f]">
                Distance source: {quote.distanceSource} (approximate dev adapter). Final road distance may differ slightly.
              </p>
            ) : null}
          </section>

          <section
            id="delivery-confirm"
            aria-labelledby="delivery-confirm-title"
            className="rounded-[28px] border border-[#e2dcd0] bg-[#fffdf9] p-5 shadow-[0_24px_60px_-46px_rgba(18,32,28,0.55)] sm:p-6"
          >
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#edf4f1] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#0f5e4f]">
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#0f5e4f] text-[9px] font-black text-white">
                3
              </span>
              Confirm
            </span>
            <h2 id="delivery-confirm-title" className="mk-display mt-2 text-xl font-bold text-[#12201c]">
              Contact &amp; confirmation
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#6b746f]">
              We use your phone to verify pickup/drop handover and for booking status lookup. The rider sees your contact only after accepting.
            </p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="delivery-contact-name" className={LABEL_BASE}>
                  Contact name
                </label>
                <input
                  id="delivery-contact-name"
                  name="contactName"
                  autoComplete="name"
                  maxLength={120}
                  value={form.contactName}
                  disabled={phase === 'booking'}
                  aria-invalid={errors.contactName ? true : undefined}
                  aria-describedby="delivery-contact-name-error"
                  placeholder="e.g. Asha Rao"
                  onChange={(event) => onContactChange('contactName', event.target.value)}
                  className={inputClass(Boolean(errors.contactName))}
                />
                <span id="delivery-contact-name-error" data-testid="delivery-contact-name-error" role={errors.contactName ? 'alert' : undefined} className="mt-1 block min-h-[14px] text-[10px] text-red-600">
                  {errors.contactName || ''}
                </span>
              </div>
              <div className="min-w-0">
                <label htmlFor="delivery-contact-phone" className={LABEL_BASE}>
                  Contact phone
                </label>
                <input
                  id="delivery-contact-phone"
                  name="contactPhone"
                  inputMode="numeric"
                  autoComplete="tel"
                  maxLength={10}
                  value={form.contactPhone}
                  disabled={phase === 'booking'}
                  aria-invalid={errors.contactPhone ? true : undefined}
                  aria-describedby="delivery-contact-phone-error"
                  placeholder="10-digit mobile e.g. 9876543210"
                  onChange={(event) => onContactChange('contactPhone', event.target.value.replace(/\D/g, '').slice(0, 10))}
                  className={inputClass(Boolean(errors.contactPhone))}
                />
                <span id="delivery-contact-phone-error" data-testid="delivery-contact-phone-error" role={errors.contactPhone ? 'alert' : undefined} className="mt-1 block min-h-[14px] text-[10px] text-red-600">
                  {errors.contactPhone || ''}
                </span>
              </div>
              <div className="min-w-0">
                <label htmlFor="delivery-contact-email" className={LABEL_BASE}>
                  Email (optional)
                </label>
                <input
                  id="delivery-contact-email"
                  name="contactEmail"
                  type="email"
                  autoComplete="email"
                  maxLength={160}
                  value={form.contactEmail}
                  disabled={phase === 'booking'}
                  aria-invalid={errors.contactEmail ? true : undefined}
                  aria-describedby="delivery-contact-email-error"
                  placeholder="you@example.com"
                  onChange={(event) => onContactChange('contactEmail', event.target.value)}
                  className={inputClass(Boolean(errors.contactEmail))}
                />
                <span id="delivery-contact-email-error" data-testid="delivery-contact-email-error" role={errors.contactEmail ? 'alert' : undefined} className="mt-1 block min-h-[14px] text-[10px] text-red-600">
                  {errors.contactEmail || ''}
                </span>
              </div>
              <div className="min-w-0">
                <label htmlFor="delivery-notes" className={LABEL_BASE}>
                  Notes for the rider (optional)
                </label>
                <input
                  id="delivery-notes"
                  name="notes"
                  maxLength={120}
                  value={form.notes}
                  disabled={phase === 'booking'}
                  aria-invalid={errors.notes ? true : undefined}
                  aria-describedby="delivery-notes-error"
                  placeholder="e.g. Ring the bell at gate B"
                  onChange={(event) => onContactChange('notes', event.target.value)}
                  className={inputClass(Boolean(errors.notes))}
                />
                <span id="delivery-notes-error" data-testid="delivery-notes-error" role={errors.notes ? 'alert' : undefined} className="mt-1 block min-h-[14px] text-[10px] text-red-600">
                  {errors.notes || ''}
                </span>
              </div>
            </div>

            <label
              htmlFor="delivery-terms"
              className={`mt-3 flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs transition ${
                errors.termsAccepted ? 'border-red-300 bg-red-50/40' : 'border-[#e6e0d4] bg-[#fbf9f4]'
              }`}
            >
              <input
                id="delivery-terms"
                name="termsAccepted"
                type="checkbox"
                checked={form.termsAccepted}
                disabled={phase === 'booking'}
                aria-invalid={errors.termsAccepted ? true : undefined}
                aria-describedby="delivery-terms-error"
                onChange={(event) => onContactChange('termsAccepted', event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#0f5e4f]"
              />
              <span className="min-w-0 text-[#3d4944]">
                I accept the terms and the cancellation policy shown above, and consent to be contacted about this delivery.
                {errors.termsAccepted ? (
                  <span id="delivery-terms-error" data-testid="delivery-terms-error" role="alert" className="mt-1 block text-[10px] font-semibold text-red-600">
                    {errors.termsAccepted}
                  </span>
                ) : null}
              </span>
            </label>

            {bookingError ? (
              <div
                role="alert"
                data-testid="delivery-booking-error"
                className="mt-4 rounded-2xl border border-red-200 bg-red-50/70 p-3.5"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0 text-red-600" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-red-900">Booking not confirmed</p>
                    <p className="mt-1 text-xs leading-relaxed text-red-800">{bookingError}</p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={onBook}
                        disabled={phase !== 'idle'}
                        className="mk-tap inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#0f5e4f] px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-60"
                      >
                        <RefreshCw size={12} aria-hidden /> Retry booking
                      </button>
                      <button
                        type="button"
                        data-testid="delivery-refresh-quote"
                        onClick={onRefreshQuote}
                        disabled={phase !== 'idle'}
                        className="mk-tap inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#ddd6c8] bg-white px-3 py-1.5 text-[11px] font-bold text-[#3d4944] disabled:opacity-60"
                      >
                        Refresh quote
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="mt-5 flex flex-col gap-3 border-t border-[#f0ebe1] pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#8b948f]">Prepaid total</div>
                <div className="mk-display text-2xl font-bold text-[#12201c]">{formatDeliveryMoney(quote.total)}</div>
                <div className="mt-0.5 text-[10px] text-[#8b948f]">
                  Prepaid only in Phase 1 (cash on delivery is disabled). Amount comes from the signed quote.
                </div>
              </div>
              <button
                type="button"
                data-testid="delivery-book-submit"
                onClick={onBook}
                disabled={phase !== 'idle'}
                className="mk-tap inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-full bg-[#0f5e4f] px-5 py-2.5 text-sm font-bold text-white shadow-[0_18px_35px_-20px_rgba(15,94,79,0.95)] transition hover:bg-[#0b4d41] disabled:cursor-not-allowed disabled:opacity-70"
              >
                {phase === 'booking' ? (
                  <>
                    <Loader2 size={16} aria-hidden className="animate-spin" /> Booking your delivery…
                  </>
                ) : (
                  <>
                    Confirm &amp; book delivery <Truck size={15} aria-hidden />
                  </>
                )}
              </button>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
