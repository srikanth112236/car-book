import type { ReactNode } from 'react';
import {
  ArrowRight,
  Clock,
  Loader2,
  MapPin,
  Package,
  ShieldCheck,
  Weight,
} from 'lucide-react';
import {
  DELIVERY_CATEGORY_OPTIONS,
  DELIVERY_WEIGHT_PRESETS,
  type DeliveryFormState,
} from '../../lib/delivery-booking';

export type DeliveryPhase = 'idle' | 'checking' | 'quoting' | 'booking';

const INPUT_BASE =
  'h-11 w-full min-w-0 rounded-xl border bg-white px-3 text-sm font-medium text-[#12201c] outline-none transition placeholder:font-normal placeholder:text-[#9aa39f] focus:border-[#0f5e4f] focus:ring-2 focus:ring-[#0f5e4f]/15 disabled:cursor-not-allowed disabled:opacity-60';
const LABEL_BASE =
  'mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#77807b]';

function inputClass(hasError: boolean) {
  return `${INPUT_BASE} ${hasError ? 'border-red-300 focus:border-red-400 focus:ring-red-200/60' : 'border-[#ddd6c8]'}`;
}

function Field({
  id,
  label,
  error,
  hint,
  children,
  className = '',
}: {
  id: string;
  label: ReactNode;
  error?: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className={LABEL_BASE}>
        {label}
      </label>
      {children}
      <span
        id={`${id}-error`}
        data-testid={`${id}-error`}
        role={error ? 'alert' : undefined}
        className={`mt-1 block min-h-[14px] text-[10px] leading-snug ${error ? 'font-semibold text-red-600' : 'text-[#8b948f]'}`}
      >
        {error || hint || ''}
      </span>
    </div>
  );
}

function Toggle({
  id,
  checked,
  onChange,
  label,
  hint,
  disabled,
  error,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
  error?: string;
}) {
  return (
    <label
      htmlFor={id}
      className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs transition ${
        error ? 'border-red-300 bg-red-50/40' : 'border-[#e6e0d4] bg-white hover:border-[#bfd5cc]'
      } ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-[#0f5e4f]"
      />
      <span className="min-w-0">
        <span className="block font-semibold text-[#12201c]">{label}</span>
        {hint ? <span className="mt-0.5 block text-[10px] leading-relaxed text-[#6b746f]">{hint}</span> : null}
        {error ? (
          <span id={`${id}-error`} data-testid={`${id}-error`} role="alert" className="mt-1 block text-[10px] font-semibold text-red-600">
            {error}
          </span>
        ) : null}
      </span>
    </label>
  );
}

export interface DeliveryBookingFormProps {
  form: DeliveryFormState;
  errors: Record<string, string>;
  phase: DeliveryPhase;
  onChange: (patch: Partial<DeliveryFormState>) => void;
  onSubmit: () => void;
}

/**
 * Step 1 — pickup/drop/parcel/slot form (Chunk 2.9). All inputs are native
 * text/number/time/checkbox controls with clear labels + inline errors; no
 * native select or date inputs.
 */
export function DeliveryBookingForm({ form, errors, phase, onChange, onSubmit }: DeliveryBookingFormProps) {
  const busy = phase !== 'idle';
  const errorCount = Object.keys(errors).filter((key) =>
    [
      'pickupPincode',
      'dropPincode',
      'weightKg',
      'lengthCm',
      'widthCm',
      'heightCm',
      'declaredValue',
      'prohibitedAttestation',
      'pickupTime',
      'description',
    ].includes(key),
  ).length;

  return (
    <section
      id="delivery-form"
      aria-labelledby="delivery-form-title"
      className="rounded-[28px] border border-[#e2dcd0] bg-[#fffdf9] p-5 shadow-[0_24px_60px_-46px_rgba(18,32,28,0.55)] sm:p-6 md:p-7"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#d5e4dd] bg-[#eef5f2] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#0f5e4f]">
            <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#0f5e4f] text-[9px] font-black text-white">
              1
            </span>
            Route &amp; parcel
          </span>
          <h2 id="delivery-form-title" className="mk-display mt-2 text-xl font-bold tracking-tight text-[#12201c] sm:text-2xl">
            Pickup, drop &amp; parcel details
          </h2>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-[#6b746f]">
            We check the service zone, road distance (cap 40 km) and vehicle capacity before showing an itemised quote.
          </p>
        </div>
        {errorCount > 0 ? (
          <span
            role="alert"
            data-testid="delivery-form-error"
            className="rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-red-700"
          >
            Fix {errorCount} field{errorCount === 1 ? '' : 's'} to continue
          </span>
        ) : null}
      </div>

      <form
        noValidate
        className="mt-5"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <fieldset disabled={busy} className="min-w-0 rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-3.5">
            <legend className="flex items-center gap-1.5 px-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#0f5e4f]">
              <MapPin size={12} aria-hidden /> Pickup
            </legend>
            <div className="grid grid-cols-1 gap-3">
              <Field id="delivery-pickup-pincode" label="Pickup pincode" error={errors.pickupPincode} hint="6-digit Indian PIN">
                <input
                  id="delivery-pickup-pincode"
                  name="pickupPincode"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  maxLength={6}
                  value={form.pickupPincode}
                  aria-invalid={errors.pickupPincode ? true : undefined}
                  aria-describedby="delivery-pickup-pincode-error"
                  placeholder="e.g. 560001"
                  onChange={(event) => onChange({ pickupPincode: event.target.value.replace(/\D/g, '').slice(0, 6) })}
                  className={inputClass(Boolean(errors.pickupPincode))}
                />
              </Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field id="delivery-pickup-locality" label="Pickup locality / area" hint="Optional">
                  <input
                    id="delivery-pickup-locality"
                    name="pickupLocality"
                    maxLength={120}
                    value={form.pickupLocality}
                    placeholder="e.g. MG Road"
                    onChange={(event) => onChange({ pickupLocality: event.target.value })}
                    className={inputClass(false)}
                  />
                </Field>
                <Field id="delivery-pickup-line1" label="Pickup address line" hint="Optional">
                  <input
                    id="delivery-pickup-line1"
                    name="pickupLine1"
                    maxLength={200}
                    value={form.pickupLine1}
                    placeholder="Building / street"
                    onChange={(event) => onChange({ pickupLine1: event.target.value })}
                    className={inputClass(false)}
                  />
                </Field>
              </div>
            </div>
          </fieldset>

          <fieldset disabled={busy} className="min-w-0 rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-3.5">
            <legend className="flex items-center gap-1.5 px-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#0f5e4f]">
              <MapPin size={12} aria-hidden /> Drop
            </legend>
            <div className="grid grid-cols-1 gap-3">
              <Field id="delivery-drop-pincode" label="Drop pincode" error={errors.dropPincode} hint="6-digit Indian PIN">
                <input
                  id="delivery-drop-pincode"
                  name="dropPincode"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  maxLength={6}
                  value={form.dropPincode}
                  aria-invalid={errors.dropPincode ? true : undefined}
                  aria-describedby="delivery-drop-pincode-error"
                  placeholder="e.g. 560034"
                  onChange={(event) => onChange({ dropPincode: event.target.value.replace(/\D/g, '').slice(0, 6) })}
                  className={inputClass(Boolean(errors.dropPincode))}
                />
              </Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field id="delivery-drop-locality" label="Drop locality / area" hint="Optional">
                  <input
                    id="delivery-drop-locality"
                    name="dropLocality"
                    maxLength={120}
                    value={form.dropLocality}
                    placeholder="e.g. Koramangala"
                    onChange={(event) => onChange({ dropLocality: event.target.value })}
                    className={inputClass(false)}
                  />
                </Field>
                <Field id="delivery-drop-line1" label="Drop address line" hint="Optional">
                  <input
                    id="delivery-drop-line1"
                    name="dropLine1"
                    maxLength={200}
                    value={form.dropLine1}
                    placeholder="Flat / landmark"
                    onChange={(event) => onChange({ dropLine1: event.target.value })}
                    className={inputClass(false)}
                  />
                </Field>
              </div>
            </div>
          </fieldset>
        </div>

        <div className="mt-5 rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-3.5 sm:p-4">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#0f5e4f]">
            <Package size={12} aria-hidden /> Parcel
          </div>

          <div role="group" aria-label="Parcel type" className="mt-3">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#77807b]">Parcel type</div>
            <div className="flex flex-wrap gap-1.5">
              {DELIVERY_CATEGORY_OPTIONS.map((option) => {
                const active = form.category === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={busy}
                    aria-pressed={active}
                    onClick={() => onChange({ category: option.value })}
                    className={`mk-tap inline-flex min-h-[36px] items-center rounded-full border px-3 py-1.5 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${
                      active
                        ? 'border-[#0f5e4f] bg-[#0f5e4f] text-white shadow-[0_8px_18px_-12px_rgba(15,94,79,0.9)]'
                        : 'border-[#ddd6c8] bg-white text-[#3d4944] hover:border-[#0f5e4f]/45 hover:text-[#0f5e4f]'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field id="delivery-weight-kg" label={<><Weight size={11} aria-hidden /> Weight (kg)</>} error={errors.weightKg} hint="0.01–2000 kg">
              <input
                id="delivery-weight-kg"
                name="weightKg"
                type="number"
                inputMode="decimal"
                min="0.01"
                max="2000"
                step="0.01"
                value={form.weightKg}
                aria-invalid={errors.weightKg ? true : undefined}
                aria-describedby="delivery-weight-kg-error"
                placeholder="e.g. 2"
                onChange={(event) => onChange({ weightKg: event.target.value })}
                className={inputClass(Boolean(errors.weightKg))}
              />
            </Field>
            <Field id="delivery-length-cm" label="Length (cm)" error={errors.lengthCm} hint="1–500 cm">
              <input
                id="delivery-length-cm"
                name="lengthCm"
                type="number"
                inputMode="decimal"
                min="1"
                max="500"
                step="1"
                value={form.lengthCm}
                aria-invalid={errors.lengthCm ? true : undefined}
                aria-describedby="delivery-length-cm-error"
                placeholder="20"
                onChange={(event) => onChange({ lengthCm: event.target.value })}
                className={inputClass(Boolean(errors.lengthCm))}
              />
            </Field>
            <Field id="delivery-width-cm" label="Width (cm)" error={errors.widthCm} hint="1–500 cm">
              <input
                id="delivery-width-cm"
                name="widthCm"
                type="number"
                inputMode="decimal"
                min="1"
                max="500"
                step="1"
                value={form.widthCm}
                aria-invalid={errors.widthCm ? true : undefined}
                aria-describedby="delivery-width-cm-error"
                placeholder="15"
                onChange={(event) => onChange({ widthCm: event.target.value })}
                className={inputClass(Boolean(errors.widthCm))}
              />
            </Field>
            <Field id="delivery-height-cm" label="Height (cm)" error={errors.heightCm} hint="1–500 cm">
              <input
                id="delivery-height-cm"
                name="heightCm"
                type="number"
                inputMode="decimal"
                min="1"
                max="500"
                step="1"
                value={form.heightCm}
                aria-invalid={errors.heightCm ? true : undefined}
                aria-describedby="delivery-height-cm-error"
                placeholder="10"
                onChange={(event) => onChange({ heightCm: event.target.value })}
                className={inputClass(Boolean(errors.heightCm))}
              />
            </Field>
          </div>

          <div role="group" aria-label="Weight presets" className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-semibold text-[#8b948f]">Quick weight:</span>
            {DELIVERY_WEIGHT_PRESETS.map((kg) => (
              <button
                key={kg}
                type="button"
                disabled={busy}
                onClick={() => onChange({ weightKg: String(kg) })}
                className={`mk-tap rounded-full border px-2.5 py-1 text-[10px] font-semibold transition disabled:opacity-60 ${
                  Number(form.weightKg) === kg
                    ? 'border-[#0f5e4f] bg-[#edf4f1] text-[#0f5e4f]'
                    : 'border-[#e2dcd0] bg-white text-[#5d6a65] hover:border-[#0f5e4f]/40'
                }`}
              >
                {kg} kg
              </button>
            ))}
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field id="delivery-declared-value" label="Declared value (₹, optional)" error={errors.declaredValue} hint="Insurance is not active yet (D8); value is disclosed only.">
              <input
                id="delivery-declared-value"
                name="declaredValue"
                type="number"
                inputMode="decimal"
                min="0"
                max="1000000"
                step="1"
                value={form.declaredValue}
                aria-invalid={errors.declaredValue ? true : undefined}
                aria-describedby="delivery-declared-value-error"
                placeholder="e.g. 2500"
                onChange={(event) => onChange({ declaredValue: event.target.value })}
                className={inputClass(Boolean(errors.declaredValue))}
              />
            </Field>
            <Field id="delivery-description" label="Parcel description (optional)" error={errors.description} hint="Max 300 characters">
              <input
                id="delivery-description"
                name="description"
                maxLength={300}
                value={form.description}
                placeholder="e.g. Books, documents, clothes"
                onChange={(event) => onChange({ description: event.target.value })}
                className={inputClass(Boolean(errors.description))}
              />
            </Field>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <Toggle
              id="delivery-fragile"
              checked={form.fragile}
              onChange={(checked) => onChange({ fragile: checked })}
              label="Fragile handling"
              hint="Extra care at pickup and drop"
              disabled={busy}
            />
            <Toggle
              id="delivery-cold-chain"
              checked={form.coldChain}
              onChange={(checked) => onChange({ coldChain: checked })}
              label="Cold-chain"
              hint="Temperature-sensitive parcel"
              disabled={busy}
            />
            <Toggle
              id="delivery-loading-help"
              checked={form.loadingHelp}
              onChange={(checked) => onChange({ loadingHelp: checked })}
              label="Loading / helper"
              hint="Rider assistance needed"
              disabled={busy}
            />
          </div>

          <div className="mt-3">
            <Toggle
              id="delivery-prohibited-attestation"
              checked={form.prohibitedAttestation}
              onChange={(checked) => onChange({ prohibitedAttestation: checked })}
              label="I confirm this parcel is not prohibited"
              hint="No hazardous, illegal, explosive, flammable or banned items (prohibited-items list is provisional pending legal sign-off D8)."
              disabled={busy}
              error={errors.prohibitedAttestation}
            />
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-3 rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-3.5 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div role="group" aria-label="Pickup slot" className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={busy}
                aria-pressed={form.scheduleMode === 'now'}
                onClick={() => onChange({ scheduleMode: 'now' })}
                className={`mk-tap inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition disabled:opacity-60 ${
                  form.scheduleMode === 'now'
                    ? 'border-[#0f5e4f] bg-[#0f5e4f] text-white'
                    : 'border-[#ddd6c8] bg-white text-[#3d4944] hover:border-[#0f5e4f]/45'
                }`}
              >
                <Clock size={12} aria-hidden /> Send now
              </button>
              <button
                type="button"
                disabled={busy}
                aria-pressed={form.scheduleMode === 'schedule'}
                onClick={() => onChange({ scheduleMode: 'schedule' })}
                className={`mk-tap inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition disabled:opacity-60 ${
                  form.scheduleMode === 'schedule'
                    ? 'border-[#0f5e4f] bg-[#0f5e4f] text-white'
                    : 'border-[#ddd6c8] bg-white text-[#3d4944] hover:border-[#0f5e4f]/45'
                }`}
              >
                <Clock size={12} aria-hidden /> Schedule pickup
              </button>
            </div>
            {form.scheduleMode === 'schedule' ? (
              <div className="mt-2 w-full max-w-[220px]">
                <Field id="delivery-pickup-time" label="Pickup time (IST)" error={errors.pickupTime} hint="Next occurrence in IST (+05:30)">
                  <input
                    id="delivery-pickup-time"
                    name="pickupTime"
                    type="time"
                    value={form.pickupTime}
                    disabled={busy}
                    aria-invalid={errors.pickupTime ? true : undefined}
                    aria-describedby="delivery-pickup-time-error"
                    onChange={(event) => onChange({ pickupTime: event.target.value })}
                    className={inputClass(Boolean(errors.pickupTime))}
                  />
                </Field>
              </div>
            ) : (
              <p className="mt-2 text-[10px] leading-relaxed text-[#8b948f]">
                Send now dispatches as soon as a rider accepts your booking.
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-start gap-1.5 rounded-xl border border-[#d5e4dd] bg-[#eef5f2] px-3 py-2 text-[10px] leading-relaxed text-[#255a4d] sm:max-w-[230px]">
            <ShieldCheck size={14} aria-hidden className="mt-0.5 shrink-0 text-[#0f5e4f]" />
            <span>Road-distance cap 40 km, service zone and vehicle capacity are checked before quoting.</span>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={busy}
            data-testid="delivery-check-submit"
            className="mk-tap inline-flex min-h-[46px] items-center justify-center gap-2 rounded-full bg-[#0f5e4f] px-5 py-2.5 text-sm font-bold text-white shadow-[0_18px_35px_-20px_rgba(15,94,79,0.95)] transition hover:bg-[#0b4d41] disabled:cursor-not-allowed disabled:opacity-70"
          >
            {phase === 'checking' ? (
              <>
                <Loader2 size={16} aria-hidden className="animate-spin" /> Checking serviceability…
              </>
            ) : phase === 'quoting' ? (
              <>
                <Loader2 size={16} aria-hidden className="animate-spin" /> Fetching quote…
              </>
            ) : phase === 'booking' ? (
              <>
                <Loader2 size={16} aria-hidden className="animate-spin" /> Booking in progress…
              </>
            ) : (
              <>
                Check serviceability &amp; get quote <ArrowRight size={15} aria-hidden />
              </>
            )}
          </button>
          <span className="text-[11px] text-[#6b746f]">
            You&apos;ll see the full breakdown and choose a vehicle class before confirming.
          </span>
        </div>
      </form>
    </section>
  );
}
