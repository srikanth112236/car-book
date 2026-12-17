import { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { usePackages, useCreateQuote } from '@/features/bookings/hooks/useBookings';
import { leadsApi } from '@/features/leads/api/leads.api';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Combobox } from '@/shared/components/ui/Combobox';
import { DateTimePicker } from '@/shared/components/ui/DateTimePicker';
import { Icon } from '@/shared/components/ui/Icon';
import { useToast } from '@/shared/components/feedback/Toast';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import type { Lead } from '@/features/leads/types';
import { useServiceOfferings } from '@/features/catalog/hooks/useServiceOfferings';
import { packageBookability } from '@/features/catalog/bookability';
import {
  resolvePackageTripType,
  tripDefinitionsFromResponse,
  tripTypeDisplayLabel,
} from '@/features/catalog/tenant-catalog';

const CATEGORIES = [
  { value: 'Hatchback', label: 'Hatchback (Swift, i20)' },
  { value: 'Sedan', label: 'Sedan (Dzire, Amaze)' },
  { value: 'Executive Sedan', label: 'Executive Sedan (Ciaz, City)' },
  { value: 'SUV', label: 'SUV (Innova, Ertiga, Scorpio)' },
  { value: 'Luxury', label: 'Luxury (BMW, Audi, Mercedes)' },
  { value: 'Tempo', label: 'Tempo Traveller (12/17 Seater)' },
  { value: 'Bus', label: 'Coach Bus' },
];

export function QuoteCreatePage() {
  const can = useCan();
  const navigate = useNavigate();
  const location = useLocation();
  const isSales = location.pathname.startsWith('/sales');
  const basePath = isSales ? '/sales/quotes' : '/admin/quotes';
  const toast = useToast();
  const [params] = useSearchParams();
  const leadIdParam = params.get('leadId') || '';

  const { activeBranchId, activeBranchName } = useBranchStore();
  const { data: packages, isLoading: loadingPackages } = usePackages(activeBranchId);
  const { mutateAsync: createQuote, isPending: creatingQuote } = useCreateQuote();
  const { data: catalogue } = useServiceOfferings();
  const offerings = catalogue?.offerings ?? [];
  const tripDefinitions = tripDefinitionsFromResponse(catalogue?.tripTypes, offerings);
  const enabledOfferings = offerings.filter((entry) => entry.enabled);
  const [rentalModel, setRentalModel] = useState('');
  const [tripType, setTripType] = useState('');
  const selectedOffering = enabledOfferings.find((entry) => entry.rentalModel === rentalModel) ?? null;
  const quoteTripOptions = (selectedOffering
    ? selectedOffering.tripTypes
    : Array.from(new Set(enabledOfferings.flatMap((entry) => entry.tripTypes)))
  ).map((code) => ({ value: code, label: tripTypeDisplayLabel(tripDefinitions, code, { short: true }) }));

  // Form states
  const [selectedLeadId, setSelectedLeadId] = useState<string>(leadIdParam);
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');

  // Customer Contact Fields (Editable/Pre-filled)
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientEmail, setClientEmail] = useState('');

  // Trip Fields
  const [pickup, setPickup] = useState('RGIA Airport Terminal');
  const [drop, setDrop] = useState('Hitec City');
  const [scheduledAt, setScheduledAt] = useState<string>(
    new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 16),
  );
  const [returnAt, setReturnAt] = useState<string>(
    new Date(Date.now() + 48 * 3600 * 1000).toISOString().slice(0, 16),
  );
  const [vehicleCategory, setVehicleCategory] = useState('Executive Sedan');
  const [withDriver, setWithDriver] = useState(true);

  // Commercial / Pricing Fields
  const [packageId, setPackageId] = useState<string>('');
  const [estimatedKm, setEstimatedKm] = useState<string>('120');
  const [estimatedHours, setEstimatedHours] = useState<string>('8');
  const [driverCharge, setDriverCharge] = useState<string>('500');
  const [toll, setToll] = useState<string>('0');
  const [parking, setParking] = useState<string>('0');
  const [airportFee, setAirportFee] = useState<string>('0');
  const [nightCharge, setNightCharge] = useState<string>('0');
  const [discountCode, setDiscountCode] = useState<string>('');
  const [taxRate, setTaxRate] = useState<number>(18);
  const [validityDays, setValidityDays] = useState<number>(7);

  // Lookups: Leads list
  const { data: leads } = useQuery({
    queryKey: ['lookup', 'leads-for-quote'],
    queryFn: () => leadsApi.list({ page: 1 }, 100).then((r: any) => (r.data || []) as Lead[]),
    enabled: can('leads.view'),
  });

  // Lookups: Customers list
  const { data: customers } = useQuery({
    queryKey: ['lookup', 'customers-for-quote'],
    queryFn: () =>
      api<{ success: boolean; data: any[] }>('/customers?page=1&limit=100').then(
        (r) => r.data || [],
      ),
    enabled: can('customers.view'),
  });

  // Automatically load lead data when selectedLeadId changes
  useEffect(() => {
    if (!selectedLeadId || !can('leads.view')) return;
    leadsApi
      .get(selectedLeadId)
      .then((lead) => {
        setSelectedLead(lead as any);
        if (lead.name) setClientName(lead.name);
        if (lead.phone) setClientPhone(lead.phone);
        if (lead.email) setClientEmail(lead.email);
        if (lead.pickup) setPickup(lead.pickup);
        if (lead.drop) setDrop(lead.drop);
        if (lead.vehicleCategory) setVehicleCategory(lead.vehicleCategory);
        if (lead.customerId) setSelectedCustomerId(lead.customerId);
      })
      .catch(() => {
        toast('Could not fetch selected lead details', 'danger');
      });
  }, [selectedLeadId]);

  // When customer is picked directly
  const handleCustomerChange = (cId: string) => {
    setSelectedCustomerId(cId);
    const found = (customers ?? []).find((c) => c._id === cId);
    if (found) {
      setClientName(found.name || '');
      setClientPhone(found.phone || '');
      setClientEmail(found.email || '');
    }
  };

  // Filter packages based on vehicle category (fuzzy: "Sedan" matches
  // "Executive Sedan"/"Luxury Sedan", "SUV" matches "Premium SUV", etc.)
  const categoryPackages = useMemo(() => {
    if (!packages) return [];
    const norm = (s?: string) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const toks = (s: string) =>
      s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
    const match = (pkgCat?: string, target?: string) => {
      if (!target) return true;
      if (!pkgCat) return true;
      const a = norm(pkgCat);
      const b = norm(target);
      if (!a || !b) return true;
      if (a.includes(b) || b.includes(a)) return true;
      const at = new Set(toks(pkgCat));
      for (const t of toks(target)) if (at.has(t)) return true;
      return false;
    };
    const chosenTrip = resolvePackageTripType(offerings, tripType);
    return packages.filter(
      (p) =>
        match(p.vehicleCategory, vehicleCategory) &&
        (offerings.length ? packageBookability(p, offerings).bookable : true) &&
        (!rentalModel || !p.rentalModel || p.rentalModel === rentalModel) &&
        (!chosenTrip || !p.rentalModel || !p.tripType || resolvePackageTripType(offerings, p.tripType) === chosenTrip),
    );
  }, [packages, vehicleCategory, offerings, rentalModel, tripType]);

  // When package selection changes
  const selectedPackage = useMemo(() => {
    return (packages ?? []).find((p) => p._id === packageId);
  }, [packages, packageId]);

  useEffect(() => {
    if (selectedPackage) {
      if (selectedPackage.km) setEstimatedKm(String(selectedPackage.km));
      if (selectedPackage.hours) setEstimatedHours(String(selectedPackage.hours));
      if (selectedPackage.driverAllowance !== undefined) {
        setDriverCharge(String(selectedPackage.driverAllowance));
      }
    }
  }, [selectedPackage]);

  // Live Pricing Calculation
  const liveCalculation = useMemo(() => {
    const base = Number(selectedPackage?.basePrice || 2500);
    const incKm = Number(selectedPackage?.km || 80);
    const incHrs = Number(selectedPackage?.hours || 8);
    const extraKmRate = Number(selectedPackage?.extraKmRate || 18);
    const extraHrRate = Number(selectedPackage?.extraHourRate || 150);

    const estKm = Math.max(0, Number(estimatedKm || 0));
    const estHrs = Math.max(0, Number(estimatedHours || 0));

    const extraKmCharge = estKm > incKm ? (estKm - incKm) * extraKmRate : 0;
    const extraHrCharge = estHrs > incHrs ? (estHrs - incHrs) * extraHrRate : 0;
    const driver = withDriver ? Number(driverCharge || 0) : 0;
    const extraFees =
      Number(toll || 0) + Number(parking || 0) + Number(airportFee || 0) + Number(nightCharge || 0);

    const subtotal = Math.round(base + extraKmCharge + extraHrCharge + driver + extraFees);
    // Discounts are computed by the server from the coupon code on save.
    const disc = 0;
    const taxable = subtotal;
    const tax = Math.round(taxable * (taxRate / 100));
    const total = taxable + tax;

    return {
      base,
      extraKmCharge,
      extraHrCharge,
      driver,
      extraFees,
      subtotal,
      discount: disc,
      tax,
      total,
    };
  }, [
    selectedPackage,
    estimatedKm,
    estimatedHours,
    driverCharge,
    withDriver,
    toll,
    parking,
    airportFee,
    nightCharge,
    taxRate,
  ]);

  if (!can('quotes.create')) return <AccessDenied permission="quotes.create" />;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!pickup.trim()) {
      toast('Pickup location is required', 'danger');
      return;
    }

    const validityDate = new Date();
    validityDate.setDate(validityDate.getDate() + validityDays);

    try {
      const created: any = await createQuote({
        leadId: selectedLeadId || undefined,
        customerId: selectedCustomerId || undefined,
        branchId: activeBranchId === 'all' ? undefined : activeBranchId,
        vehicleCategory,
        packageId: packageId || undefined,
        rentalModel: rentalModel || undefined,
        tripType: tripType || undefined,
        withDriver,
        trip: {
          pickup,
          drop,
          pickupDate: scheduledAt ? new Date(scheduledAt).toISOString() : undefined,
          returnDate: returnAt ? new Date(returnAt).toISOString() : undefined,
        },
        estimatedKm: Number(estimatedKm || 0),
        estimatedHours: Number(estimatedHours || 0),
        driverCharge: withDriver ? Number(driverCharge || 0) : 0,
        toll: Number(toll || 0),
        parking: Number(parking || 0),
        airportFee: Number(airportFee || 0),
        nightCharge: Number(nightCharge || 0),
        discountCode: discountCode.trim() || undefined,
        taxRate,
        validityUntil: validityDate.toISOString(),
      });

      toast(`Quotation ${created.quoteNumber} created successfully!`, 'ok');
      navigate(`${basePath}/${created._id}`);
    } catch (err: any) {
      toast(err.message || 'Failed to create quotation', 'danger');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="New quotation"
        description={`Calculate transparent rates, itemize line items, and issue estimate • Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <Link to={basePath}>
              <Button variant="secondary" size="sm">
                Cancel
              </Button>
            </Link>
          </div>
        }
      />

      {/* Originating Lead Alert Banner (if opened from lead) */}
      {selectedLead && (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50/80 p-4 text-xs text-brand-900 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 rounded-lg bg-brand-600 text-white flex items-center justify-center font-bold text-xs">
              LD
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm text-brand-800">Originating Lead: {selectedLead.leadNumber}</span>
                <span className="font-semibold text-slate-800">• {selectedLead.name}</span>
                <span className="text-slate-600">({selectedLead.phone})</span>
              </div>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Trip Inquiry: {selectedLead.pickup || '—'} → {selectedLead.drop || '—'} | Assigned to:{' '}
                <strong>{(selectedLead as any).assignedUser?.name || 'General Pool'}</strong>
              </p>
            </div>
          </div>
          <Link
            to={`/admin/leads/${selectedLead._id}`}
            className="text-xs font-bold text-brand-700 hover:underline shrink-0"
          >
            View Lead Details ↗
          </Link>
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left 2 Columns: Input Controls */}
        <div className="space-y-6 lg:col-span-2">
          {/* Section 1: Customer & Lead Linking */}
          <Card>
            <CardTitle className="text-base flex items-center gap-2 border-b border-line pb-3">
              <Icon name="crm" className="h-4 w-4 text-brand-600" />
              Customer & Lead Context
            </CardTitle>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {/* Lead selector */}
              <div>
                <label className="field-label">Link CRM Lead (Optional)</label>
                <Select
                  value={selectedLeadId}
                  onChange={(v) => setSelectedLeadId(v)}
                  options={[
                    { value: '', label: 'None (Direct Quotation)' },
                    ...(leads ?? []).map((l) => ({
                      value: l._id,
                      label: `${l.leadNumber} · ${l.name} (${l.phone})`,
                    })),
                  ]}
                />
              </div>

              {/* Customer selector */}
              <div>
                <label className="field-label">Select Registered Customer</label>
                <Combobox
                  label="Customer"
                  value={selectedCustomerId}
                  onChange={handleCustomerChange}
                  placeholder="Search registered customers…"
                  options={(customers ?? []).map((c) => ({
                    value: c._id,
                    label: `${c.name} · ${c.phone}`,
                  }))}
                />
              </div>

              {/* Client Name */}
              <div>
                <label className="field-label">Client / Entity Name *</label>
                <Input
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="e.g. Deccan Pharma Solutions"
                  required
                />
              </div>

              {/* Client Phone */}
              <div>
                <label className="field-label">Contact Phone *</label>
                <Input
                  value={clientPhone}
                  onChange={(e) => setClientPhone(e.target.value)}
                  placeholder="+91 98481 00014"
                  required
                />
              </div>

              {/* Client Email */}
              <div className="sm:col-span-2">
                <label className="field-label">Contact Email (for instant quote dispatch)</label>
                <Input
                  type="email"
                  value={clientEmail}
                  onChange={(e) => setClientEmail(e.target.value)}
                  placeholder="mobility@deccanpharma.com"
                />
              </div>
            </div>
          </Card>

          {/* Section 2: Trip Itinerary & Schedule */}
          <Card>
            <CardTitle className="text-base flex items-center gap-2 border-b border-line pb-3">
              <Icon name="fleet" className="h-4 w-4 text-brand-600" />
              Trip Itinerary & Vehicle Category
            </CardTitle>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="field-label">Vehicle Category *</label>
                <Select
                  value={vehicleCategory}
                  onChange={(v) => {
                    setVehicleCategory(v);
                    setPackageId('');
                  }}
                  options={CATEGORIES}
                />
              </div>

              <div>
                <label className="field-label">Service Mode</label>
                <div className="flex rounded-lg border border-line p-1 bg-slate-50 gap-1 mt-1">
                  <button
                    type="button"
                    onClick={() => setWithDriver(true)}
                    className={`flex-1 py-1.5 px-3 text-xs font-semibold rounded-md transition-all ${
                      withDriver ? 'bg-white text-brand-700 shadow-xs' : 'text-ink-mute hover:text-ink'
                    }`}
                  >
                    Chauffeur-Driven
                  </button>
                  <button
                    type="button"
                    onClick={() => setWithDriver(false)}
                    className={`flex-1 py-1.5 px-3 text-xs font-semibold rounded-md transition-all ${
                      !withDriver ? 'bg-white text-brand-700 shadow-xs' : 'text-ink-mute hover:text-ink'
                    }`}
                  >
                    Self-Drive Freedom
                  </button>
                </div>
              </div>

              <div>
                <label className="field-label">Pickup Location *</label>
                <Input
                  value={pickup}
                  onChange={(e) => setPickup(e.target.value)}
                  placeholder="RGIA Airport Terminal"
                  required
                />
              </div>

              <div>
                <label className="field-label">Drop-off Location *</label>
                <Input
                  value={drop}
                  onChange={(e) => setDrop(e.target.value)}
                  placeholder="Financial District, Hitec City"
                  required
                />
              </div>

              <div>
                <label className="field-label">Scheduled Pickup</label>
                <DateTimePicker
                  id="quote-pickup-dt"
                  value={scheduledAt}
                  onChange={(v) => setScheduledAt(v)}
                />
              </div>

              <div>
                <label className="field-label">Scheduled Return</label>
                <DateTimePicker
                  id="quote-return-dt"
                  value={returnAt}
                  onChange={(v) => setReturnAt(v)}
                />
              </div>
            </div>
          </Card>

          {/* Section 3: Rental Package & Commercial Parameters */}
          <Card>
            <CardTitle className="text-base flex items-center gap-2 border-b border-line pb-3">
              <Icon name="finance" className="h-4 w-4 text-brand-600" />
              Package & Commercial Parameters
            </CardTitle>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="field-label">Rental model</label>
                <Select
                  value={rentalModel}
                  onChange={(v) => {
                    setRentalModel(v);
                    const offering = enabledOfferings.find((entry) => entry.rentalModel === v);
                    setTripType(offering?.tripTypes[0] ?? '');
                    setPackageId('');
                  }}
                  placeholder="All enabled services"
                  options={enabledOfferings.map((entry) => ({ value: entry.rentalModel, label: entry.label }))}
                />
              </div>
              <div>
                <label className="field-label">Trip type</label>
                <Select
                  value={tripType}
                  onChange={(v) => {
                    setTripType(v);
                    setPackageId('');
                  }}
                  placeholder={rentalModel ? 'Choose trip type' : 'Any offered trip type'}
                  options={quoteTripOptions}
                  disabled={!enabledOfferings.length}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="field-label">Rental Package Plan</label>
                <Select
                  value={packageId}
                  onChange={(v) => setPackageId(v)}
                  options={[
                    { value: '', label: 'Standard Rate Estimate' },
                    ...(categoryPackages.length > 0 ? categoryPackages : packages ?? []).map((p) => ({
                      value: p._id,
                      label: `${p.name} — ₹${Number(p.basePrice).toLocaleString()} (${p.km}km, ${p.hours}hrs)`,
                    })),
                  ]}
                />
                <p className="text-[11px] text-ink-mute mt-1">
                  Selecting a package auto-populates base rates, included kilometers, and hourly limits.
                </p>
              </div>

              <div>
                <label className="field-label">Estimated Kilometers (KM)</label>
                <Input
                  type="number"
                  min="0"
                  value={estimatedKm}
                  onChange={(e) => setEstimatedKm(e.target.value)}
                  placeholder="100"
                />
              </div>

              <div>
                <label className="field-label">Estimated Hours</label>
                <Input
                  type="number"
                  min="0"
                  value={estimatedHours}
                  onChange={(e) => setEstimatedHours(e.target.value)}
                  placeholder="8"
                />
              </div>

              {withDriver && (
                <div>
                  <label className="field-label">Driver Bata / Allowance (₹)</label>
                  <Input
                    type="number"
                    min="0"
                    value={driverCharge}
                    onChange={(e) => setDriverCharge(e.target.value)}
                    placeholder="500"
                  />
                </div>
              )}

              <div>
                <label className="field-label">Toll, Parking & Airport Fees (₹)</label>
                <Input
                  type="number"
                  min="0"
                  value={toll}
                  onChange={(e) => setToll(e.target.value)}
                  placeholder="0"
                />
              </div>

              <div>
                <label className="field-label">Coupon code (validated on save)</label>
                <Input
                  value={discountCode}
                  onChange={(e) => setDiscountCode(e.target.value)}
                  placeholder="SAVE10"
                  className="uppercase"
                />
              </div>

              <div>
                <label className="field-label">Quote Validity (Days)</label>
                <Select
                  value={String(validityDays)}
                  onChange={(v) => setValidityDays(Number(v))}
                  options={[
                    { value: '3', label: '3 Days' },
                    { value: '7', label: '7 Days (Standard)' },
                    { value: '14', label: '14 Days' },
                    { value: '30', label: '30 Days' },
                  ]}
                />
              </div>
            </div>
          </Card>
        </div>

        {/* Right 1 Column: Sticky Live Estimation & Submission */}
        <div className="space-y-6">
          <Card className="sticky top-6 border-2 border-brand-200 shadow-md">
            <CardTitle className="text-base flex items-center justify-between border-b border-line pb-3">
              <span>Live Quote Estimate</span>
              <span className="text-xs px-2 py-0.5 rounded bg-brand-50 text-brand-700 font-bold">
                Server Calculation
              </span>
            </CardTitle>

            <div className="mt-4 space-y-2.5 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-ink-mute">Vehicle Category</span>
                <span className="font-bold text-ink">{vehicleCategory}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-ink-mute">Service Mode</span>
                <span className="font-semibold text-slate-800">
                  {withDriver ? 'Chauffeur-Driven' : 'Self-Drive'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-ink-mute">Package Base Rate</span>
                <span className="font-medium">₹{liveCalculation.base.toLocaleString('en-IN')}</span>
              </div>

              {liveCalculation.extraKmCharge > 0 && (
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-ink-mute">Extra KM Estimation</span>
                  <span className="font-medium text-slate-800">
                    +₹{liveCalculation.extraKmCharge.toLocaleString('en-IN')}
                  </span>
                </div>
              )}

              {liveCalculation.extraHrCharge > 0 && (
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-ink-mute">Extra Hours Estimation</span>
                  <span className="font-medium text-slate-800">
                    +₹{liveCalculation.extraHrCharge.toLocaleString('en-IN')}
                  </span>
                </div>
              )}

              {withDriver && liveCalculation.driver > 0 && (
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-ink-mute">Driver Bata & Allowance</span>
                  <span className="font-medium">+₹{liveCalculation.driver.toLocaleString('en-IN')}</span>
                </div>
              )}

              {liveCalculation.extraFees > 0 && (
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-ink-mute">Tolls & Parking</span>
                  <span className="font-medium">+₹{liveCalculation.extraFees.toLocaleString('en-IN')}</span>
                </div>
              )}

              <div className="pt-2 flex justify-between font-semibold">
                <span className="text-ink">Subtotal</span>
                <span>₹{liveCalculation.subtotal.toLocaleString('en-IN')}</span>
              </div>

              {liveCalculation.discount > 0 && (
                <div className="flex justify-between text-emerald-700 font-semibold">
                  <span>Promotional Discount</span>
                  <span>−₹{liveCalculation.discount.toLocaleString('en-IN')}</span>
                </div>
              )}

              <div className="flex justify-between text-ink-mute">
                <span>GST (18%)</span>
                <span>₹{liveCalculation.tax.toLocaleString('en-IN')}</span>
              </div>

              <div className="pt-3 border-t-2 border-slate-900 flex justify-between items-baseline">
                <span className="text-sm font-bold text-slate-900">Grand Total (Net)</span>
                <span className="text-2xl font-black text-brand-700">
                  ₹{liveCalculation.total.toLocaleString('en-IN')}
                </span>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-line space-y-3">
              <Button
                type="submit"
                size="lg"
                disabled={creatingQuote}
                className="w-full bg-brand-600 hover:bg-brand-700 text-white font-bold shadow-md"
              >
                {creatingQuote ? 'Generating Quotation...' : 'Create Quotation'}
              </Button>
              <p className="text-[11px] text-ink-mute text-center leading-normal">
                Generates official quote, creates customer portal link, enables PDF download & email dispatch.
              </p>
            </div>
          </Card>
        </div>
      </form>
    </div>
  );
}
