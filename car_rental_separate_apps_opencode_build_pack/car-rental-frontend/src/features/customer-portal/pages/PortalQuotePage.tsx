import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@/lib/zod-resolver';
import { useState, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { packagesApi } from '@/features/bookings/api/bookings.api';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Icon } from '@/shared/components/ui/Icon';
import { inr } from '@/lib/format';

import { usePortalStore } from '@/features/customer-portal/store';
import { legacyTripTypeLabel } from '@/features/catalog/taxonomy';

// Values are the exact legacy wire labels stored on packages/leads.
const ONE_WAY_TRIP_TYPE = legacyTripTypeLabel('outstation-oneway') ?? 'Outstation One Way';
const OUTSTATION_ROUNDTRIP_TRIP_TYPE = legacyTripTypeLabel('outstation-roundtrip') ?? 'Outstation Roundtrip';
const LOCAL_HOURLY_TRIP_TYPE = legacyTripTypeLabel('local-hourly') ?? 'Local Rental (Hourly)';
const AIRPORT_TRANSFER_TRIP_TYPE = legacyTripTypeLabel('airport-transfer') ?? 'Airport Transfer';
const TRIP_TYPES = [
  { id: ONE_WAY_TRIP_TYPE, label: 'One Way', icon: '🚕', desc: 'Point to point highway ride' },
  { id: OUTSTATION_ROUNDTRIP_TRIP_TYPE, label: 'Round Trip', icon: '🔄', desc: 'Outstation return journey' },
  { id: LOCAL_HOURLY_TRIP_TYPE, label: 'Local Hourly', icon: '⏱️', desc: 'Flexible city rental package' },
  { id: AIRPORT_TRANSFER_TRIP_TYPE, label: 'Airport Transfer', icon: '✈️', desc: 'Punctual airport pick & drop' },
] as const;

const VEHICLES = [
  {
    category: 'Sedan',
    title: 'Executive Sedan',
    sub: 'Dzire, Etios or similar',
    seats: '4 Passengers',
    bags: '2 Luggage Bags',
    badge: 'Popular',
  },
  {
    category: 'SUV',
    title: 'Family SUV / MUV',
    sub: 'Ertiga, Carens or similar',
    seats: '6-7 Passengers',
    bags: '4 Luggage Bags',
    badge: 'Family Pick',
  },
  {
    category: 'Luxury SUV',
    title: 'Premium Comfort SUV',
    sub: 'Innova Crysta / Hycross',
    seats: '6-7 Passengers',
    bags: '5 Luggage Bags',
    badge: 'Executive',
  },
  {
    category: 'Tempo Traveller',
    title: 'Executive Tempo',
    sub: '12 / 17 / 26 Seater Force',
    seats: '12-26 Passengers',
    bags: 'Large Storage',
    badge: 'Group Travel',
  },
] as const;

const INDIAN_MOBILE_RE = /^(\+91[\s-]?)?[6-9]\d{9}$/;
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const schema = z
  .object({
    name: z.string().min(2, 'Full name is required'),
    // Phase 5 harden: strict Indian 10-digit mobile.
    phone: z.string().regex(INDIAN_MOBILE_RE, 'Enter a valid 10-digit Indian mobile number'),
    email: z.string().email('Invalid email address').optional().or(z.literal('')),
    tripType: z.string().default(ONE_WAY_TRIP_TYPE),
    pickup: z.string().min(2, 'Pickup location is required'),
    drop: z.string().optional(),
    // Phase 5 harden: travel date must be today or future.
    travelDate: z
      .string()
      .min(1, 'Travel date is required')
      .refine((v) => v >= todayStr(), { message: 'Travel date must be today or in the future' }),
    pickupTime: z.string().optional(),
    returnDate: z.string().optional(),
    rentalDuration: z.string().optional(),
    // Phase 5 harden: pax 1–30.
    passengers: z.coerce.number().min(1, 'At least 1 passenger').max(30, 'Max 30 passengers').default(1),
    vehicleCategory: z.string().default('Sedan'),
    acRequired: z.boolean().default(true),
    carrierRequired: z.boolean().default(false),
    gstRequired: z.boolean().default(false),
    notes: z.string().max(2000, 'Notes must be ≤ 2000 characters').optional(),
  })
  // Phase 5 harden: return date must be after travel date.
  .refine(
    (v) => {
      if (!v.returnDate) return true;
      if (!v.travelDate) return true;
      return v.returnDate > v.travelDate;
    },
    { message: 'Return date must be after travel date', path: ['returnDate'] },
  );

type FormValues = z.infer<typeof schema>;

export function PortalQuotePage() {
  const [submittedLead, setSubmittedLead] = useState<{ leadNumber: string; leadId?: string } | null>(null);
  const [submittedData, setSubmittedData] = useState<FormValues | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastSubmitRef = useRef(0);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      tripType: ONE_WAY_TRIP_TYPE,
      vehicleCategory: 'Sedan',
      passengers: 2,
      travelDate: new Date().toISOString().split('T')[0],
      pickupTime: '08:00',
      acRequired: true,
      carrierRequired: false,
      gstRequired: false,
    },
  });

  const activeTripType = watch('tripType');
  const activeCategory = watch('vehicleCategory');
  const activePassengers = watch('passengers');

  const { data: adminPackages } = useQuery({
    queryKey: ['packages', 'public-portal'],
    queryFn: () => packagesApi.listAll(),
  });
  const { data: company } = useQuery({ queryKey: ['portal', 'company'], queryFn: portalApi.company });

  const matchedAdminPkg = (adminPackages ?? []).find(
    (p) =>
      p.active !== false &&
      p.vehicleCategory?.toLowerCase() === activeCategory?.toLowerCase() &&
      (!p.tripType || p.tripType === activeTripType)
  );

  // Estimate calculation. Only an admin-configured package may produce a price.
  const matchedVehicle = VEHICLES.find((v) => v.category === activeCategory) ?? VEHICLES[0];
  const paxMultiplier = activePassengers > 4 && activeCategory === 'Sedan' ? 1.2 : 1.0;
  const calculatedEstimate = matchedAdminPkg
    ? Math.round(Number(matchedAdminPkg.basePrice) * paxMultiplier)
    : null;

  const onSubmit = async (values: FormValues) => {
    // Phase 5 harden: client-side throttle — one submission per 15s.
    const now = Date.now();
    if (now - lastSubmitRef.current < 15000) {
      setError('Please wait a few seconds before submitting again.');
      return;
    }
    lastSubmitRef.current = now;
    setSending(true);
    setError(null);

    // Build extra preferences note
    const prefs: string[] = [];
    if (matchedAdminPkg) prefs.push(`Selected Admin Package: ${matchedAdminPkg.name} (Base ₹${matchedAdminPkg.basePrice}, ${matchedAdminPkg.hours}h/${matchedAdminPkg.km}km)`);
    if (values.acRequired) prefs.push('AC Required');
    if (values.carrierRequired) prefs.push('Roof Carrier Requested');
    if (values.gstRequired) prefs.push('GST Business Invoice');
    if (values.rentalDuration) prefs.push(`Duration Package: ${values.rentalDuration}`);
    if (values.notes) prefs.push(values.notes);

    const fullNotes = prefs.join(' | ');

    try {
      const resp = await portalApi.requestQuote({
        name: values.name,
        phone: values.phone,
        email: values.email || undefined,
        tripType: values.tripType,
        pickup: values.pickup,
        drop: values.drop || undefined,
        travelDate: values.travelDate,
        pickupTime: values.pickupTime || undefined,
        returnDate: values.returnDate || undefined,
        passengers: Number(values.passengers),
        vehicleCategory: values.vehicleCategory,
        // Phase 5 harden: server recomputes pricing — never send client estimate.
        notes: fullNotes,
      });

      setSubmittedLead(resp);
      setSubmittedData(values);

      try {
        await usePortalStore.getState().refresh();
      } catch {
        /* Store refresh optional if not logged in */
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to submit quote request. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Header Banner */}
      <div className="rounded-2xl border border-teal-800/10 bg-gradient-to-r from-teal-900/90 via-slate-900 to-emerald-950 p-6 text-white shadow-lg md:p-8">
        <div className="max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 rounded-full bg-emerald-400/20 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-emerald-300 backdrop-blur-md">
            <span>Live Package Quote Request</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white md:text-3xl">
            Request a Custom Trip Quotation
          </h1>
          <p className="text-sm text-slate-300 md:text-base">
            Specify your route, dates, and preferred vehicle class. Our reservation manager will review live availability and send you the confirmed fare.
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-2 text-xs font-medium text-slate-200">
            <span className="flex items-center gap-1.5"><Icon name="fleet" className="h-4 w-4 text-emerald-400" /> Sanitized Fleet</span>
            <span className="flex items-center gap-1.5"><Icon name="crm" className="h-4 w-4 text-emerald-400" /> Professional Drivers</span>
            <span className="flex items-center gap-1.5"><Icon name="finance" className="h-4 w-4 text-emerald-400" /> Transparent Pricing</span>
          </div>
        </div>
      </div>

      {submittedLead ? (
        /* Confirmation State Card */
        <Card className="p-6 md:p-8 text-center space-y-6 border-emerald-200 bg-emerald-50/40">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white shadow-md">
            <Icon name="booking" className="h-8 w-8" />
          </div>
          
          <div className="space-y-2">
            <span className="inline-block rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
              Quotation Request Submitted
            </span>
            <h2 className="text-2xl font-bold text-slate-900">
              Request Ref: <span className="text-teal-700">{submittedLead.leadNumber}</span>
            </h2>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              Thank you, <strong className="text-slate-800">{submittedData?.name}</strong>! Our dispatch team has received your trip requirements and is preparing your best quote.
            </p>
          </div>

          {/* Requested Details Summary */}
          <div className="mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-4 text-left space-y-3 shadow-sm text-sm">
            <div className="flex justify-between border-b pb-2">
              <span className="text-slate-500">Trip Service:</span>
              <span className="font-semibold text-slate-800">{submittedData?.tripType}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-slate-500">Route:</span>
              <span className="font-semibold text-slate-800">
                {submittedData?.pickup} {submittedData?.drop ? `→ ${submittedData.drop}` : ''}
              </span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-slate-500">Travel Date & Time:</span>
              <span className="font-semibold text-slate-800">
                {submittedData?.travelDate} {submittedData?.pickupTime ? `@ ${submittedData.pickupTime}` : ''}
              </span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-slate-500">Vehicle Category:</span>
              <span className="font-semibold text-slate-800">{submittedData?.vehicleCategory} ({submittedData?.passengers} Pax)</span>
            </div>
            <div className="flex justify-between pt-1 font-medium">
              <span className="text-slate-500">Est. Price Range:</span>
              <span className="text-emerald-700 font-bold">
                {calculatedEstimate == null
                  ? 'Rate confirmed by sales'
                  : `${inr(calculatedEstimate)} - ${inr(calculatedEstimate * 1.15)}`}
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <Button
              variant="secondary"
              onClick={() => {
                setSubmittedLead(null);
                setSubmittedData(null);
                reset();
              }}
            >
              Submit Another Inquiry
            </Button>
            <a
              href={company?.phone ? `tel:${company.phone}` : undefined}
              className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition ${
                company?.phone
                  ? 'bg-teal-700 text-white hover:bg-teal-800'
                  : 'bg-slate-200 text-slate-500 pointer-events-none'
              }`}
            >
              📞 {company?.phone ? 'Speak with Sales Manager' : 'Sales number unavailable'}
            </a>
          </div>
        </Card>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Main Form Body (Left Column) */}
          <div className="space-y-6 lg:col-span-8">
            
            {/* Step 1: Trip Type Selector */}
            <Card className="p-5 space-y-4">
              <div>
                <CardTitle>1. Select Trip Category</CardTitle>
                <CardDescription>Choose the type of service required for your travel</CardDescription>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {TRIP_TYPES.map((t) => {
                  const active = activeTripType === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setValue('tripType', t.id)}
                      className={`flex flex-col items-start justify-between rounded-xl border p-3 text-left transition-all ${
                        active
                          ? 'border-teal-600 bg-teal-50/70 ring-2 ring-teal-600/30'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <span className="text-xl mb-1">{t.icon}</span>
                      <div>
                        <div className={`text-xs font-bold ${active ? 'text-teal-900' : 'text-slate-800'}`}>
                          {t.label}
                        </div>
                        <div className="text-[11px] text-slate-500 leading-tight mt-0.5">{t.desc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </Card>

            {/* Step 2: Route & Schedule Details */}
            <Card className="p-5 space-y-4">
              <div>
                <CardTitle>2. Route & Schedule Information</CardTitle>
                <CardDescription>Enter your pickup and destination details</CardDescription>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="quote-pickup" className="field-label font-semibold text-slate-700">
                    Pickup Location / City <span className="text-red-500">*</span>
                  </label>
                  <Input
                    id="quote-pickup"
                    placeholder="e.g. New Delhi Railway Station / Aerocity"
                    error={errors.pickup?.message}
                    {...register('pickup')}
                  />
                </div>

                <div>
                  <label htmlFor="quote-drop" className="field-label font-semibold text-slate-700">
                    Drop Location / Destination {activeTripType !== LOCAL_HOURLY_TRIP_TYPE && <span className="text-red-500">*</span>}
                  </label>
                  <Input
                    id="quote-drop"
                    placeholder={
                      activeTripType === LOCAL_HOURLY_TRIP_TYPE
                        ? 'Within City (Optional)'
                        : 'e.g. Agra / Jaipur City Center'
                    }
                    error={errors.drop?.message}
                    {...register('drop')}
                  />
                </div>

                <div>
                  <label htmlFor="quote-travelDate" className="field-label font-semibold text-slate-700">
                    Travel / Pickup Date <span className="text-red-500">*</span>
                  </label>
                  <Input id="quote-travelDate" type="date" error={errors.travelDate?.message} {...register('travelDate')} />
                </div>

                <div>
                  <label htmlFor="quote-pickupTime" className="field-label font-semibold text-slate-700">
                    Preferred Pickup Time
                  </label>
                  <Input id="quote-pickupTime" type="time" {...register('pickupTime')} />
                </div>

                {activeTripType === OUTSTATION_ROUNDTRIP_TRIP_TYPE && (
                  <div>
                    <label htmlFor="quote-returnDate" className="field-label font-semibold text-slate-700">
                      Return Date
                    </label>
                    <Input id="quote-returnDate" type="date" error={errors.returnDate?.message} {...register('returnDate')} />
                  </div>
                )}

                {activeTripType === LOCAL_HOURLY_TRIP_TYPE && (
                  <div>
                    <label htmlFor="quote-rentalDuration" className="field-label font-semibold text-slate-700">
                      Package Duration
                    </label>
                    <select
                      id="quote-rentalDuration"
                      className="form-input w-full rounded-lg border border-slate-300 p-2 text-sm"
                      {...register('rentalDuration')}
                    >
                      <option value="8 Hours / 80 Kms">8 Hours / 80 Kms</option>
                      <option value="12 Hours / 120 Kms">12 Hours / 120 Kms</option>
                      <option value="Full Day (16 Hours)">Full Day (16 Hours)</option>
                    </select>
                  </div>
                )}
              </div>
            </Card>

            {/* Step 3: Vehicle Preference & Passengers */}
            <Card className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>3. Preferred Vehicle & Passengers</CardTitle>
                  <CardDescription>Select vehicle class according to your group size</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-slate-600">Passengers:</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    className="w-16 rounded-md border border-slate-300 px-2 py-1 text-center text-sm font-bold"
                    {...register('passengers')}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {VEHICLES.map((v) => {
                  const active = activeCategory === v.category;
                  const specificAdminPkg = (adminPackages ?? []).find(
                    (p) =>
                      p.active !== false &&
                      p.vehicleCategory?.toLowerCase() === v.category?.toLowerCase() &&
                      (!p.tripType || p.tripType === activeTripType)
                  );
                  const price = specificAdminPkg ? Number(specificAdminPkg.basePrice) : null;
                  return (
                    <button
                      key={v.category}
                      type="button"
                      onClick={() => setValue('vehicleCategory', v.category)}
                      className={`relative flex flex-col justify-between rounded-xl border p-4 text-left transition-all ${
                        active
                          ? 'border-teal-600 bg-teal-50/50 ring-2 ring-teal-600/30'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      {v.badge && (
                        <span className="absolute top-3 right-3 rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-bold text-white uppercase tracking-wider">
                          {v.badge}
                        </span>
                      )}
                      <div>
                        <div className="text-sm font-bold text-slate-900">{v.title}</div>
                        <div className="text-xs text-slate-500">{v.sub}</div>
                        <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-slate-600">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5">👥 {v.seats}</span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5">🧳 {v.bags}</span>
                        </div>
                      </div>
                      <div className="mt-3 border-t pt-2 flex flex-col gap-0.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">Rate:</span>
                          <span className="font-bold text-teal-700">{price == null ? 'On request' : inr(price)}</span>
                        </div>
                        {specificAdminPkg && (
                          <div className="text-[10px] text-emerald-700 font-semibold truncate">
                            🏷️ Admin Plan: {specificAdminPkg.name}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </Card>

            {/* Step 4: Traveller Contact & Preferences */}
            <Card className="p-5 space-y-4">
              <div>
                <CardTitle>4. Traveler Information & Special Requests</CardTitle>
                <CardDescription>Who should our reservation executive contact?</CardDescription>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="quote-name" className="field-label font-semibold text-slate-700">
                    Full Name <span className="text-red-500">*</span>
                  </label>
                  <Input id="quote-name" placeholder="e.g. Rahul Sharma" error={errors.name?.message} {...register('name')} />
                </div>

                <div>
                  <label htmlFor="quote-phone" className="field-label font-semibold text-slate-700">
                    Mobile Phone Number <span className="text-red-500">*</span>
                  </label>
                  <Input
                    id="quote-phone"
                    inputMode="tel"
                    placeholder="e.g. 9876543210"
                    error={errors.phone?.message}
                    {...register('phone')}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="quote-email" className="field-label font-semibold text-slate-700">
                    Email Address (Optional - for formal quote copy)
                  </label>
                  <Input id="quote-email" type="email" placeholder="rahul@example.com" error={errors.email?.message} {...register('email')} />
                </div>
              </div>

              {/* Special Requirement Checkboxes */}
              <div className="pt-2">
                <span className="text-xs font-semibold text-slate-700 uppercase tracking-wider block mb-2">
                  Special Requirements
                </span>
                <div className="flex flex-wrap gap-4 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input type="checkbox" className="rounded text-teal-600 focus:ring-teal-500" {...register('acRequired')} />
                    <span>Air Conditioned (AC)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input type="checkbox" className="rounded text-teal-600 focus:ring-teal-500" {...register('carrierRequired')} />
                    <span>Roof Carrier for Extra Bags</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input type="checkbox" className="rounded text-teal-600 focus:ring-teal-500" {...register('gstRequired')} />
                    <span>Need Corporate GST Bill</span>
                  </label>
                </div>
              </div>

              <div>
                <label htmlFor="quote-notes" className="field-label font-semibold text-slate-700">
                  Additional Notes or Instructions
                </label>
                <Textarea
                  id="quote-notes"
                  placeholder="Mention flight numbers, extra luggage, stopovers, or specific driver instructions..."
                  {...register('notes')}
                />
              </div>

              {error && (
                <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700 border border-red-200">
                  {error}
                </div>
              )}
            </Card>
          </div>

          {/* Side Panel Estimate Card (Right Column) */}
          <div className="space-y-4 lg:col-span-4">
            <div className="sticky top-6">
              <Card className="p-5 border-teal-200 bg-gradient-to-b from-teal-50/80 to-white space-y-4 shadow-md">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-teal-800">
                    Live Estimate Summary
                  </div>
                  <h3 className="text-xl font-extrabold text-slate-900 mt-1">
                    {calculatedEstimate == null
                      ? 'Rate on request'
                      : `${inr(calculatedEstimate)} - ${inr(calculatedEstimate * 1.15)}`}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {calculatedEstimate == null
                      ? `No live package is configured for ${matchedVehicle.title} (${activeTripType}).`
                      : `Estimated fare for ${matchedVehicle.title} (${activeTripType})`}
                  </p>
                  {matchedAdminPkg && (
                    <div className="mt-2 rounded-lg bg-emerald-50 border border-emerald-200 p-2 text-xs text-emerald-800">
                      <span className="font-bold">🏷️ Admin Package Applied:</span> {matchedAdminPkg.name} ({matchedAdminPkg.hours}h / {matchedAdminPkg.km}km)
                    </div>
                  )}
                </div>

                <div className="space-y-2 border-t pt-3 text-xs">
                  <div className="flex justify-between text-slate-600">
                    <span>Vehicle Class:</span>
                    <span className="font-semibold text-slate-800">{activeCategory}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Trip Type:</span>
                    <span className="font-semibold text-slate-800">{activeTripType}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Passengers:</span>
                    <span className="font-semibold text-slate-800">{activePassengers} Persons</span>
                  </div>
                </div>

                <div className="rounded-lg bg-emerald-100/60 p-3 text-xs space-y-1 text-emerald-900 border border-emerald-200">
                  <div className="font-bold flex items-center gap-1">
                    <span>✅ Included in Quote</span>
                  </div>
                  <ul className="space-y-1 pl-1 text-[11px] text-emerald-800">
                    <li>• Chauffeur / Driver Allowance</li>
                    <li>• Vehicle Fuel & Sanitization</li>
                    <li>• 24/7 Roadside Assistance</li>
                    <li>• Transparent Billing Guarantee</li>
                  </ul>
                </div>

                <Button
                  type="submit"
                  loading={sending}
                  className="w-full py-3 text-base font-bold bg-teal-700 hover:bg-teal-800 text-white shadow-md"
                >
                  Request Quote
                </Button>

                <p className="text-[11px] text-center text-slate-400">
                  No payment required now. Our team calls you back with final availability & exact fare.
                </p>
              </Card>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
