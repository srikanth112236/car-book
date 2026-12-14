import { useMemo, useRef, useState, type FormEvent } from 'react';
import { apiUrl } from '@/lib/api-client';
import { TurnstileWidget, type TurnstileHandle } from '@/shared/components/security/TurnstileWidget';
import { PubIcon } from './primitives';

interface LeadValues {
  name: string;
  phone: string;
  email: string;
  pickup: string;
  drop: string;
  travelDate: string;
  returnDate: string;
  pickupTime: string;
  passengers: string;
  vehicleCategory: string;
  vehicleModel: string;
  tripType: string;
  notes: string;
}

const EMPTY: LeadValues = {
  name: '',
  phone: '',
  email: '',
  pickup: '',
  drop: '',
  travelDate: '',
  returnDate: '',
  pickupTime: '',
  passengers: '1',
  vehicleCategory: '',
  vehicleModel: '',
  tripType: 'Self-drive',
  notes: '',
};

const CATEGORIES = ['Sedan', 'SUV', 'Luxury', 'Electric', 'Tempo Traveller', 'Not sure yet'];
const TRIP_TYPES = ['Self-drive', 'With chauffeur', 'Airport transfer', 'Outstation', 'Corporate', 'Subscription', 'Wedding / event', 'Platform demo'];

function todayIso() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

export function LeadForm({
  defaultVehicleCategory = '',
  defaultVehicle = '',
  defaultTripType = '',
  defaultPickup = '',
  defaultTravelDate = '',
  title = 'Request your quote',
  subtitle = 'Tell us about the journey. A mobility advisor responds within 15 minutes during business hours.',
  source = 'website',
}: {
  defaultVehicleCategory?: string;
  defaultVehicle?: string;
  defaultTripType?: string;
  defaultPickup?: string;
  defaultTravelDate?: string;
  title?: string;
  subtitle?: string;
  source?: string;
}) {
  const [values, setValues] = useState<LeadValues>({
    ...EMPTY,
    vehicleCategory: defaultVehicleCategory,
    vehicleModel: defaultVehicle,
    tripType: defaultTripType || EMPTY.tripType,
    pickup: defaultPickup,
    travelDate: defaultTravelDate,
  });
  const [errors, setErrors] = useState<Partial<Record<keyof LeadValues, string>>>({});
  const [status, setStatus] = useState<'idle' | 'sending' | 'success' | 'error'>('idle');
  const [serverError, setServerError] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileRef = useRef<TurnstileHandle | null>(null);

  const minDate = useMemo(todayIso, []);

  const update = (field: keyof LeadValues, value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const validate = () => {
    const next: Partial<Record<keyof LeadValues, string>> = {};
    if (!values.name.trim() || values.name.trim().length < 2) {
      next.name = 'Please enter your full name.';
    }
    const digits = values.phone.replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(digits)) {
      next.phone = 'Enter a valid 10-digit Indian mobile number.';
    }
    if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
      next.email = 'Enter a valid email address or leave it blank.';
    }
    if (!values.travelDate) {
      next.travelDate = 'Pick your travel date.';
    } else if (values.travelDate < minDate) {
      next.travelDate = 'Travel date must be today or later.';
    }
    if (values.returnDate && values.travelDate && values.returnDate <= values.travelDate) {
      next.returnDate = 'Return date must be after the travel date.';
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setServerError('');
    if (!validate()) return;

    setStatus('sending');
    const apiKey = import.meta.env.VITE_PUBLIC_API_KEY as string | undefined;
    const companyId = (import.meta.env.VITE_LEAD_COMPANY_ID as string | undefined) || 'comp_demo_seed01';
    const digits = values.phone.replace(/\D/g, '').slice(-10);

    try {
      const response = await fetch(`${apiUrl}/public/leads?companyId=${encodeURIComponent(companyId)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { 'x-api-key': apiKey } : {}),
        },
        body: JSON.stringify({
          name: values.name.trim(),
          phone: digits,
          ...(values.email.trim() ? { email: values.email.trim() } : {}),
          ...(values.pickup.trim() ? { pickup: values.pickup.trim() } : {}),
          ...(values.drop.trim() ? { drop: values.drop.trim() } : {}),
          ...(values.travelDate ? { travelDate: values.travelDate } : {}),
          ...(values.returnDate ? { returnDate: values.returnDate } : {}),
          ...(values.pickupTime ? { pickupTime: values.pickupTime } : {}),
          passengers: Math.min(Math.max(Number(values.passengers) || 1, 1), 30),
          ...(values.vehicleCategory ? { vehicleCategory: values.vehicleCategory } : {}),
          ...(values.vehicleModel ? { vehicleModel: values.vehicleModel } : {}),
          ...(values.tripType ? { tripType: values.tripType } : {}),
          ...(values.notes.trim() ? { notes: values.notes.trim() } : {}),
          source,
          ...(turnstileToken ? { 'cf-turnstile-response': turnstileToken } : {}),
        }),
      });

      if (!response.ok) {
        let message = 'We could not submit your request. Please try again.';
        try {
          const data = await response.json();
          if (Array.isArray(data?.message)) message = data.message.join(', ');
          else if (data?.message) message = String(data.message);
        } catch {
          /* keep generic message */
        }
        throw new Error(message);
      }

      setStatus('success');
    } catch (error) {
      setStatus('error');
      setServerError(error instanceof Error ? error.message : 'Something went wrong. Please try again.');
    } finally {
      // Turnstile tokens are single-use.
      turnstileRef.current?.reset();
    }
  };

  if (status === 'success') {
    return (
      <div className="pub-form-card">
        <div className="pub-form-success">
          <div className="pub-success-ring">
            <PubIcon name="check" size={34} />
          </div>
          <h3 className="pub-h3 mt-6 text-2xl">Request received</h3>
          <p className="pub-body mt-3 text-sm">
            Thank you, {values.name.split(' ')[0]}. A mobility advisor will call you on the number you shared,
            usually within 15 minutes during business hours.
          </p>
          <button
            type="button"
            className="pub-btn pub-btn-ghost mt-7"
            onClick={() => {
              setValues({
                ...EMPTY,
                vehicleCategory: defaultVehicleCategory,
                vehicleModel: defaultVehicle,
                tripType: defaultTripType || EMPTY.tripType,
                pickup: defaultPickup,
                travelDate: defaultTravelDate,
              });
              setStatus('idle');
            }}
          >
            Send another request
          </button>
        </div>
      </div>
    );
  }

  return (
    <form className="pub-form-card" onSubmit={onSubmit} noValidate>
      <div className="relative z-10">
        <p className="pub-eyebrow mb-4">Lead enquiry</p>
        <h3 className="pub-h3 text-2xl">{title}</h3>
        <p className="mt-2 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{subtitle}</p>

        {values.vehicleModel && (
          <div className="pub-selected-vehicle">
            <span className="pub-chip-icon">
              <PubIcon name="car" size={16} />
            </span>
            <div>
              <small>Selected vehicle</small>
              <strong>{values.vehicleModel}</strong>
            </div>
            <button type="button" onClick={() => update('vehicleModel', '')}>
              Change
            </button>
          </div>
        )}

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <Field label="Full name" required error={errors.name}>
            <input
              className="pub-input"
              value={values.name}
              onChange={(e) => update('name', e.target.value)}
              placeholder="e.g. Ananya Rao"
              autoComplete="name"
            />
          </Field>

          <Field label="Mobile number" required error={errors.phone}>
            <input
              className="pub-input"
              value={values.phone}
              onChange={(e) => update('phone', e.target.value)}
              placeholder="98765 43210"
              inputMode="tel"
              autoComplete="tel"
            />
          </Field>

          <Field label="Email (optional)" error={errors.email}>
            <input
              className="pub-input"
              value={values.email}
              onChange={(e) => update('email', e.target.value)}
              placeholder="you@company.com"
              type="email"
              autoComplete="email"
            />
          </Field>

          <Field label="Travellers">
            <input
              className="pub-input"
              value={values.passengers}
              onChange={(e) => update('passengers', e.target.value)}
              type="number"
              min={1}
              max={30}
            />
          </Field>

          <Field label="Pickup location">
            <input
              className="pub-input"
              value={values.pickup}
              onChange={(e) => update('pickup', e.target.value)}
              placeholder="Airport, hotel or address"
            />
          </Field>

          <Field label="Drop location">
            <input
              className="pub-input"
              value={values.drop}
              onChange={(e) => update('drop', e.target.value)}
              placeholder="Destination or city"
            />
          </Field>

          <Field label="Travel date" required error={errors.travelDate}>
            <input
              className="pub-input"
              value={values.travelDate}
              onChange={(e) => update('travelDate', e.target.value)}
              type="date"
              min={minDate}
            />
          </Field>

          <Field label="Return date" error={errors.returnDate}>
            <input
              className="pub-input"
              value={values.returnDate}
              onChange={(e) => update('returnDate', e.target.value)}
              type="date"
              min={values.travelDate || minDate}
            />
          </Field>

          <Field label="Trip type">
            <select className="pub-select" value={values.tripType} onChange={(e) => update('tripType', e.target.value)}>
              {TRIP_TYPES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Vehicle preference">
            <select
              className="pub-select"
              value={values.vehicleCategory}
              onChange={(e) => update('vehicleCategory', e.target.value)}
            >
              <option value="">Any — recommend for me</option>
              {CATEGORIES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Pickup time">
            <input
              className="pub-input"
              value={values.pickupTime}
              onChange={(e) => update('pickupTime', e.target.value)}
              type="time"
            />
          </Field>

          <div className="hidden sm:block" />

          <div className="sm:col-span-2">
            <Field label="Anything else we should know?">
              <textarea
                className="pub-textarea"
                value={values.notes}
                onChange={(e) => update('notes', e.target.value)}
                placeholder="Child seat, additional driver, outstation permit, corporate PO…"
              />
            </Field>
          </div>
        </div>

        <TurnstileWidget action="lead" onToken={setTurnstileToken} handleRef={turnstileRef} />

        {status === 'error' && serverError && (
          <p className="mt-4 rounded-xl border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-sm text-rose-200">
            {serverError}
          </p>
        )}

        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] leading-relaxed text-[var(--pub-ink-mute)]">
            By submitting you agree to be contacted about your enquiry. No spam, ever.
          </p>
          <button type="submit" className="pub-btn pub-btn-primary w-full sm:w-auto" disabled={status === 'sending'}>
            {status === 'sending' ? 'Sending…' : 'Get my quote'}
            {status !== 'sending' && <PubIcon name="arrow" size={17} />}
          </button>
        </div>
      </div>
    </form>
  );
}

function Field({
  label,
  required,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="pub-label">
        {label}
        {required && <span className="text-[var(--pub-gold)]"> *</span>}
      </span>
      {children}
      {error && <span className="pub-error mt-1 block">{error}</span>}
    </label>
  );
}
