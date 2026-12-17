import { useEffect, useMemo, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Building2,
  Car,
  Check,
  Clock3,
  Copy,
  KeyRound,
  Loader2,
  Package,
  Plus,
  Rocket,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { useToast } from '@/shared/components/feedback/Toast';
import { Button } from '@/shared/components/ui/Button';
import {
  ASSET_CLASS_OPTIONS,
  FUEL_POLICY_OPTIONS,
  ONBOARDING_QUERY_KEY,
  PACKAGE_CATEGORY_OPTIONS,
  PAYMENT_METHOD_OPTIONS,
  RENTAL_MODEL_OPTIONS,
  TEAM_ROLE_OPTIONS,
  assetClassLabel,
  onboardingApi,
  useOnboardingState,
  type OnboardingState,
  type OnboardingTeamInvite,
} from './api';
import { WorkspaceSetupSplash } from './WorkspaceSetupSplash';
import { DynamicAssetFields } from '@/features/fleet/components/DynamicAssetFields';
import { RATE_UNIT_OPTIONS, RENTAL_MODELS, TRIP_TYPES, legacyTripTypeLabel, tripTypeLabel } from '@/features/catalog/taxonomy';
import {
  buildOfferingPlan,
  defaultRentalModelForTripType,
  defaultTripTypeOption,
  fillOfferingDefaults,
  findOfferingEntry,
  offeringAdvisories,
  serializeOfferingPlan,
  starterPackagesForPlan,
  syncOfferingPlanAssetClasses,
  toggleOfferingAssetClass,
  toggleOfferingTripType,
  tripTypeOptionsForOffering,
  updateOfferingDefaults,
  validateOfferingPlan,
  visibleTripTypesForOffering,
  type OfferingDefaultsDraft,
  type OfferingPlanEntry,
  type PackageDraft,
} from './offering-plan';

// Exact legacy wire label used on packages today; sourced from the shared taxonomy.
const LOCAL_HOURLY_TRIP_TYPE = legacyTripTypeLabel('local-hourly') ?? 'Local Rental (Hourly)';

type VehicleDraft = {
  registrationNumber: string;
  assetClass: string;
  model: string;
  fuelType: string;
  seats: string;
  pricePerDay: string;
  attrs: Record<string, any>;
  rcNumber: string;
  rcExpiry: string;
  insuranceNumber: string;
  insuranceExpiry: string;
  pucNumber: string;
  pucExpiry: string;
};

/** Papers a vehicle needs on file before bookings are allowed. */
const VEHICLE_PAPER_FIELDS: Array<{
  key: 'rc' | 'insurance' | 'puc';
  label: string;
  shortLabel: string;
  numberKey: keyof VehicleDraft;
  expiryKey: keyof VehicleDraft;
  idPart: string;
}> = [
  { key: 'rc', label: 'RC (registration certificate)', shortLabel: 'RC', numberKey: 'rcNumber', expiryKey: 'rcExpiry', idPart: 'rc' },
  { key: 'insurance', label: 'Insurance', shortLabel: 'Insurance', numberKey: 'insuranceNumber', expiryKey: 'insuranceExpiry', idPart: 'ins' },
  { key: 'puc', label: 'PUC (pollution certificate)', shortLabel: 'PUC', numberKey: 'pucNumber', expiryKey: 'pucExpiry', idPart: 'puc' },
];

/** Returns a validation message when a paper row is partially filled or expired. */
function paperIssueFor(vehicle: VehicleDraft): string | null {
  const reg = vehicle.registrationNumber.trim().toUpperCase() || 'this vehicle';
  for (const field of VEHICLE_PAPER_FIELDS) {
    const number = String(vehicle[field.numberKey] ?? '').trim();
    const expiry = String(vehicle[field.expiryKey] ?? '').trim();
    if (!number && !expiry) continue;
    if (!number || !expiry) {
      return `Enter both the ${field.label} number and expiry date for ${reg}, or leave the row blank and add it later in Fleet.`;
    }
    const parsed = new Date(expiry).getTime();
    if (!Number.isFinite(parsed)) return `Enter a valid ${field.label} expiry date for ${reg}.`;
    if (parsed <= Date.now()) return `${field.label} expiry date for ${reg} must be in the future.`;
  }
  return null;
}

/** Paper labels still missing (or expired) for a quick-added vehicle. */
function missingPaperLabels(vehicle: VehicleDraft): string[] {
  return VEHICLE_PAPER_FIELDS.filter((field) => {
    const number = String(vehicle[field.numberKey] ?? '').trim();
    const expiry = String(vehicle[field.expiryKey] ?? '').trim();
    if (!number || !expiry) return true;
    const parsed = new Date(expiry).getTime();
    return !Number.isFinite(parsed) || parsed <= Date.now();
  }).map((field) => field.shortLabel);
}

type TeamDraft = { name: string; email: string; phone: string; role: string };

type OnboardingForm = {
  business: {
    companyName: string;
    logoUrl: string;
    website: string;
    address: string;
    city: string;
    state: string;
    pincode: string;
    contactPhone: string;
    contactEmail: string;
    taxId: string;
    gstin: string;
    currency: string;
    timezone: string;
  };
  branch: { name: string; code: string; city: string; address: string; phone: string; email: string };
  enabledAssetClasses: string[];
  rentalModels: string[];
  offerings: OfferingPlanEntry[];
  vehicles: VehicleDraft[];
  packages: PackageDraft[];
  pricing: {
    minRentalHours: string;
    maxRentalDays: string;
    securityDeposit: string;
    extraKmRate: string;
    lateFee: string;
    doorstepFee: string;
    fuelPolicy: string;
    gstEnabled: boolean;
    taxRate: string;
    acceptedPaymentMethods: string[];
  };
  team: TeamDraft[];
};

const STEPS = [
  { id: 1, title: 'Your business', subtitle: 'Profile & primary hub', icon: Building2 },
  { id: 2, title: 'Your fleet', subtitle: 'Vehicle types & quick add', icon: Car },
  { id: 3, title: 'What you rent', subtitle: 'Rental models you offer', icon: KeyRound },
  { id: 4, title: 'Rental packages', subtitle: 'Starter plans & pricing', icon: Package },
  { id: 5, title: 'Timings & costs', subtitle: 'Rules, deposit & payments', icon: Clock3 },
  { id: 6, title: 'Your team', subtitle: 'Invite colleagues (optional)', icon: Users },
  { id: 7, title: 'Review & finish', subtitle: 'Confirm & open dashboard', icon: Rocket },
] as const;

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FUEL_TYPES = ['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid'];

function asString(value: any, fallback = ''): string {
  if (value === undefined || value === null) return fallback;
  return String(value);
}

function numField(value: any): string {
  if (value === undefined || value === null || value === '') return '';
  const numeric = Number(value);
  return Number.isFinite(numeric) ? String(numeric) : '';
}

function buildInitialForm(state: OnboardingState): OnboardingForm {
  const b: any = state.business || {};
  const branch: any = state.branch || {};
  const rules = b.bookingRules || {};
  const payments = b.paymentSettings || {};
  const draft: any = state.draft || {};
  const draftBusiness = draft.business || {};
  const draftBranch = draft.branch || {};
  const draftPricing = draft.pricing || {};
  const companyName = asString(b.companyName, 'Our Rentals');

  const business = {
    companyName: asString(b.companyName, companyName),
    logoUrl: asString(b.logoUrl),
    website: asString(b.website),
    address: asString(b.address),
    city: asString(b.city),
    state: asString(b.state),
    pincode: asString(b.pincode),
    contactPhone: asString(b.contactPhone),
    contactEmail: asString(b.contactEmail),
    taxId: asString(b.taxId),
    gstin: asString(b.gstin),
    currency: asString(b.currency, 'INR'),
    timezone: asString(b.timezone, 'Asia/Kolkata'),
    ...draftBusiness,
  };

  const branchDefaults = {
    name: asString(branch.name, `${companyName} Main Hub`),
    code: asString(branch.code, 'HUB-01'),
    city: asString(branch.city, asString(b.city)),
    address: asString(branch.address, asString(b.address)),
    phone: asString(branch.phone, asString(b.contactPhone)),
    email: asString(branch.email),
    ...draftBranch,
  };

  const pricingDefaults = {
    minRentalHours: numField(rules.minRentalHours ?? 4),
    maxRentalDays: numField(rules.maxRentalDays ?? 30),
    securityDeposit: numField(rules.securityDeposit ?? 3000),
    extraKmRate: numField(rules.extraKmRate ?? 15),
    lateFee: numField(rules.lateFee ?? 500),
    doorstepFee: numField(b.doorstepFee ?? 499),
    fuelPolicy: asString(rules.fuelPolicy, 'Same to Same'),
    gstEnabled: Boolean(b.gstEnabled),
    taxRate: numField(b.taxRate ?? 0),
    acceptedPaymentMethods: Array.isArray(payments.acceptedPaymentMethods) && payments.acceptedPaymentMethods.length
      ? payments.acceptedPaymentMethods.map(String)
      : ['Cash', 'UPI', 'Card'],
    ...draftPricing,
  };

  const enabledAssetClasses = Array.isArray(draft.enabledAssetClasses) && draft.enabledAssetClasses.length
    ? draft.enabledAssetClasses.map(String)
    : Array.isArray(b.enabledAssetClasses) && b.enabledAssetClasses.length
      ? b.enabledAssetClasses.map(String)
      : ['car'];

  const rentalModels = Array.isArray(draft.rentalModels)
    ? draft.rentalModels.map(String)
    : Array.isArray(b.rentalModels)
      ? b.rentalModels.map(String)
      : [];

  const offerings = buildOfferingPlan(
    enabledAssetClasses,
    rentalModels,
    Array.isArray(draft.offerings) ? draft.offerings : null,
  );

  const vehicles: VehicleDraft[] = Array.isArray(draft.vehicles)
    ? draft.vehicles.map((v: any) => ({
        registrationNumber: asString(v.registrationNumber),
        assetClass: asString(v.assetClass, 'car'),
        model: asString(v.model),
        fuelType: asString(v.fuelType, 'Petrol'),
        seats: asString(v.seats),
        pricePerDay: asString(v.pricePerDay),
        attrs: v.attrs && typeof v.attrs === 'object' && !Array.isArray(v.attrs) ? { ...v.attrs } : {},
        rcNumber: asString(v.rcNumber),
        rcExpiry: asString(v.rcExpiry),
        insuranceNumber: asString(v.insuranceNumber),
        insuranceExpiry: asString(v.insuranceExpiry),
        pucNumber: asString(v.pucNumber),
        pucExpiry: asString(v.pucExpiry),
      }))
    : [];

  const packages: PackageDraft[] = Array.isArray(draft.packages)
    ? draft.packages.map((p: any) => ({
        name: asString(p.name),
        vehicleCategory: asString(p.vehicleCategory, 'Sedan'),
        assetClass: asString(p.assetClass, 'car'),
        rentalModel: asString(p.rentalModel) || defaultRentalModelForTripType(p.tripType, rentalModels),
        tripType: asString(p.tripType, LOCAL_HOURLY_TRIP_TYPE),
        hours: asString(p.hours, '8'),
        km: asString(p.km, '80'),
        basePrice: asString(p.basePrice, '0'),
        extraKmRate: asString(p.extraKmRate, '0'),
        extraHourRate: asString(p.extraHourRate, '0'),
        driverAllowance: asString(p.driverAllowance, '0'),
        driverPerDay: asString(p.driverPerDay, '0'),
      }))
    : [];

  const team: TeamDraft[] = Array.isArray(draft.team)
    ? draft.team.map((t: any) => ({
        name: asString(t.name),
        email: asString(t.email),
        phone: asString(t.phone),
        role: asString(t.role, 'bookingAgent'),
      }))
    : [];

  return {
    business,
    branch: branchDefaults,
    enabledAssetClasses,
    rentalModels,
    offerings,
    vehicles,
    packages,
    pricing: pricingDefaults,
    team,
  };
}

function starterPackagesFor(form: OnboardingForm): PackageDraft[] {
  return starterPackagesForPlan({
    enabledAssetClasses: form.enabledAssetClasses,
    rentalModels: form.rentalModels,
    offerings: form.offerings,
  });
}

function validateStep(step: number, form: OnboardingForm): string | null {
  if (step === 1) {
    if (!form.business.companyName.trim()) return 'Please enter your business name.';
    if (!form.branch.name.trim()) return 'Please name your primary hub or branch.';
    if (form.business.contactEmail.trim() && !EMAIL_RE.test(form.business.contactEmail.trim())) {
      return 'Please enter a valid contact email.';
    }
    if (form.business.gstin.trim() && !GSTIN_RE.test(form.business.gstin.trim().toUpperCase())) {
      return 'GSTIN must be a valid 15-character GSTIN.';
    }
    if (form.business.pincode.trim() && !/^\d{6}$/.test(form.business.pincode.trim())) {
      return 'PIN code must be 6 digits.';
    }
    if (form.business.website.trim()) {
      try {
        const parsed = new URL(form.business.website.trim());
        if (!['http:', 'https:'].includes(parsed.protocol)) return 'Website must start with http:// or https://';
      } catch {
        return 'Please enter a valid website URL or leave it blank.';
      }
    }
    return null;
  }
  if (step === 2) {
    if (form.enabledAssetClasses.length === 0) return 'Select at least one vehicle type.';
    const seen = new Set<string>();
    for (const vehicle of form.vehicles) {
      const reg = vehicle.registrationNumber.trim().toUpperCase();
      if (!reg) {
        if (vehicle.model.trim() || vehicle.pricePerDay.trim()) return 'Add a registration number for each vehicle row, or remove the row.';
        continue;
      }
      if (seen.has(reg)) return `Registration number ${reg} is listed twice.`;
      seen.add(reg);
      if (!form.enabledAssetClasses.includes(vehicle.assetClass)) {
        return `Select the ${assetClassLabel(vehicle.assetClass)} vehicle type above or change this vehicle's type.`;
      }
      if (vehicle.seats.trim()) {
        const seats = Number(vehicle.seats);
        if (!Number.isFinite(seats) || seats < 1 || seats > 60) return 'Seats must be between 1 and 60.';
      }
      if (vehicle.pricePerDay.trim()) {
        const price = Number(vehicle.pricePerDay);
        if (!Number.isFinite(price) || price < 0) return 'Price per day must be zero or more.';
      }
      const paperIssue = paperIssueFor(vehicle);
      if (paperIssue) return paperIssue;
    }
    return null;
  }
  if (step === 3) {
    if (form.rentalModels.length === 0) return 'Select at least one rental model you offer.';
    return validateOfferingPlan(form.offerings, form.rentalModels);
  }
  if (step === 4) {
    if (form.packages.length === 0) return 'Add at least one rental package (or use “Suggest starter packages”).';
    for (const pkg of form.packages) {
      if (!pkg.rentalModel.trim()) return 'Choose a rental model for each package.';
      if (!pkg.name.trim()) return 'Every package needs a plan name.';
      if (!pkg.vehicleCategory.trim()) return `Choose a vehicle category for ${pkg.name}.`;
      for (const [field, label] of [
        ['hours', 'Base hours'], ['km', 'Included KM'], ['basePrice', 'Base price'],
        ['extraKmRate', 'Extra KM rate'], ['extraHourRate', 'Extra hour rate'],
        ['driverAllowance', 'Driver allowance'], ['driverPerDay', 'Driver per day'],
      ] as const) {
        if (!pkg[field].trim()) continue;
        const numeric = Number(pkg[field]);
        if (!Number.isFinite(numeric) || numeric < 0) return `${label} for ${pkg.name} must be zero or more.`;
      }
    }
    return null;
  }
  if (step === 5) {
    for (const [field, label, max] of [
      ['minRentalHours', 'Minimum rental hours', 10000],
      ['maxRentalDays', 'Maximum rental days', 365],
      ['securityDeposit', 'Security deposit', 10000000],
      ['extraKmRate', 'Extra KM rate', 1000000],
      ['lateFee', 'Late fee', 1000000],
      ['doorstepFee', 'Doorstep fee', 5000],
    ] as const) {
      if (!form.pricing[field].trim()) continue;
      const numeric = Number(form.pricing[field]);
      if (!Number.isFinite(numeric) || numeric < 0 || numeric > max) return `${label} must be between 0 and ${max}.`;
    }
    if (form.pricing.taxRate.trim()) {
      const rate = Number(form.pricing.taxRate);
      if (!Number.isFinite(rate) || rate < 0 || rate > 28) return 'Tax rate must be between 0 and 28.';
    }
    const offeringIssue = validateOfferingPlan(form.offerings, form.rentalModels);
    if (offeringIssue) return offeringIssue;
    return null;
  }
  if (step === 6) {
    const seen = new Set<string>();
    for (const member of form.team) {
      const hasAny = member.name.trim() || member.email.trim() || member.phone.trim();
      if (!hasAny) continue;
      if (!member.name.trim()) return 'Add a name for each invited team member.';
      const email = member.email.trim().toLowerCase();
      if (!email || !EMAIL_RE.test(email)) return `Enter a valid email for ${member.name}.`;
      if (seen.has(email)) return `${email} is added twice.`;
      seen.add(email);
      if (!member.role) return `Choose a role for ${member.name}.`;
    }
    return null;
  }
  return null;
}

function numOrUndefined(value: string): number | undefined {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return undefined;
  const numeric = Number(trimmed);
  return Number.isFinite(numeric) ? numeric : undefined;
}

const inputClass =
  'w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink outline-none transition placeholder:text-ink-mute/60 focus:border-brand-500 focus:ring-2 focus:ring-brand-100';
const labelClass = 'mb-1.5 block text-xs font-semibold text-ink-soft';

function Field({
  id,
  label,
  hint,
  value,
  onChange,
  placeholder,
  type = 'text',
  className,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className={labelClass}>{label}</label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className={inputClass}
      />
      {hint && <p className="mt-1 text-[11px] text-ink-mute">{hint}</p>}
    </div>
  );
}

function ChallengeCard({
  selected,
  onClick,
  title,
  hint,
  icon: IconComponent,
}: {
  selected: boolean;
  onClick: () => void;
  title: string;
  hint?: string;
  icon?: any;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`relative flex items-start gap-3 rounded-2xl border p-3.5 text-left transition-all ${
        selected
          ? 'border-brand-500 bg-brand-50/70 shadow-sm ring-2 ring-brand-100'
          : 'border-line bg-surface hover:border-brand-300 hover:bg-brand-50/30'
      }`}
    >
      <span
        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
          selected ? 'bg-brand-600 text-white' : 'bg-slate-100 text-ink-soft'
        }`}
      >
        {selected ? <Check className="h-4 w-4" /> : IconComponent ? <IconComponent className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-ink">{title}</span>
        {hint && <span className="mt-0.5 block text-[11px] leading-snug text-ink-mute">{hint}</span>}
      </span>
    </button>
  );
}

function TeamInvitesDialog({
  invites,
  onContinue,
}: {
  invites: OnboardingTeamInvite[];
  onContinue: () => void;
}) {
  const toast = useToast();
  const copy = async (value?: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast('Copied to clipboard', 'ok');
    } catch {
      toast('Could not copy — please select and copy manually.', 'info');
    }
  };
  return (
    <div className="fixed inset-0 z-[320] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-line bg-surface p-6 text-ink shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Team invitations created"
      >
        <div className="flex items-center gap-2 text-emerald-700">
          <BadgeCheck className="h-5 w-5" />
          <span className="text-xs font-bold uppercase tracking-wider">Team invites ready</span>
        </div>
        <h2 className="mt-2 text-xl font-bold">Share these login details</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Your teammates will be asked to set their own password when they first sign in. You can also resend
          invites later from Team &amp; Access.
        </p>
        <div className="mt-4 space-y-3">
          {invites.map((invite) => (
            <div key={invite.email} className="rounded-2xl border border-line bg-surface-soft p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-ink">{invite.name}</div>
                  <div className="text-xs text-ink-mute">{invite.role} · {invite.email}</div>
                </div>
              </div>
              <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                <div className="rounded-xl border border-line bg-surface p-2.5">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Temporary password</dt>
                  <dd className="mt-0.5 flex items-center justify-between gap-2 font-mono font-semibold text-ink">
                    <span className="break-all">{invite.tempPassword || '—'}</span>
                    {invite.tempPassword && (
                      <button type="button" aria-label={`Copy password for ${invite.email}`} onClick={() => void copy(invite.tempPassword)} className="text-ink-mute hover:text-brand-700">
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </dd>
                </div>
                <div className="rounded-xl border border-line bg-surface p-2.5">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Invite link</dt>
                  <dd className="mt-0.5 flex items-center justify-between gap-2 font-mono text-[10px] text-ink">
                    <span className="line-clamp-2 break-all">{invite.inviteUrl || '—'}</span>
                    {invite.inviteUrl && (
                      <button type="button" aria-label={`Copy invite link for ${invite.email}`} onClick={() => void copy(invite.inviteUrl)} className="text-ink-mute hover:text-brand-700">
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </dd>
                </div>
              </dl>
            </div>
          ))}
        </div>
        <div className="mt-5 flex justify-end">
          <Button onClick={onContinue}>Continue to dashboard</Button>
        </div>
      </motion.div>
    </div>
  );
}

export function OnboardingPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data: state, isLoading, isError, refetch } = useOnboardingState(true);
  const [form, setForm] = useState<OnboardingForm | null>(null);
  const [step, setStep] = useState(1);
  const [hydrated, setHydrated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [pendingComplete, setPendingComplete] = useState<{ state: OnboardingState; invites: OnboardingTeamInvite[] } | null>(null);
  const [savedHint, setSavedHint] = useState(false);
  const [expandedTripPlans, setExpandedTripPlans] = useState<Record<string, boolean>>({});

  const { data: assetClassRegistry = [] } = useQuery({
    queryKey: ['asset-classes'],
    queryFn: () => api<any[]>('/asset-classes').catch(() => []),
    enabled: hydrated,
    staleTime: 5 * 60 * 1000,
  });
  const assetSchemaByClass = useMemo(() => {
    const map: Record<string, Record<string, any> | null> = {};
    for (const entry of Array.isArray(assetClassRegistry) ? assetClassRegistry : []) {
      if (entry?.code) map[String(entry.code)] = entry.attrSchema ?? null;
    }
    return map;
  }, [assetClassRegistry]);

  useEffect(() => {
    if (!state || hydrated) return;
    const initial = buildInitialForm(state);
    setForm(initial);
    const hasDraft = Boolean(state.draft && Object.keys(state.draft).length > 0);
    setStep(hasDraft ? Math.min(7, Math.max(1, Number(state.step) || 1)) : 1);
    setHydrated(true);
  }, [state, hydrated]);

  // Debounced draft autosave keeps progress if the owner closes the tab.
  useEffect(() => {
    if (!hydrated || !form || !state || state.completed || pendingComplete) return;
    const timer = window.setTimeout(() => {
      void onboardingApi
        .saveDraft({ step, data: form as any })
        .then(() => {
          setSavedHint(true);
          window.setTimeout(() => setSavedHint(false), 1200);
        })
        .catch(() => undefined);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [form, step, hydrated, state, pendingComplete]);

  useEffect(() => {
    if (!state?.completed || !state.splashSeen || pendingComplete) return;
    navigate(state.nextRoute || '/admin/dashboard', { replace: true });
  }, [state, pendingComplete, navigate]);

  const stepMeta = STEPS.find((item) => item.id === step) || STEPS[0];

  const updateBusiness = (key: keyof OnboardingForm['business'], value: string) => {
    setForm((prev) => (prev ? { ...prev, business: { ...prev.business, [key]: value } } : prev));
  };
  const updateBranch = (key: keyof OnboardingForm['branch'], value: string) => {
    setForm((prev) => (prev ? { ...prev, branch: { ...prev.branch, [key]: value } } : prev));
  };
  const updatePricing = (key: keyof OnboardingForm['pricing'], value: any) => {
    setForm((prev) => (prev ? { ...prev, pricing: { ...prev.pricing, [key]: value } } : prev));
  };

  const toggleAssetClass = (code: string) => {
    setForm((prev) => {
      if (!prev) return prev;
      const selected = prev.enabledAssetClasses.includes(code);
      const nextClasses = selected
        ? prev.enabledAssetClasses.filter((item) => item !== code)
        : [...prev.enabledAssetClasses, code];
      const addedClasses = selected ? [] : [code];
      const fallbackClass = nextClasses[0] || 'car';
      return {
        ...prev,
        enabledAssetClasses: nextClasses,
        offerings: syncOfferingPlanAssetClasses(prev.offerings, nextClasses, addedClasses),
        vehicles: prev.vehicles.map((vehicle) =>
          nextClasses.includes(vehicle.assetClass) ? vehicle : { ...vehicle, assetClass: fallbackClass },
        ),
        packages: prev.packages.map((pkg) =>
          nextClasses.includes(pkg.assetClass) ? pkg : { ...pkg, assetClass: fallbackClass },
        ),
      };
    });
  };

  const toggleRentalModel = (code: string) => {
    setForm((prev) => {
      if (!prev) return prev;
      const currentlySelected = prev.rentalModels.includes(code);
      const rentalModels = currentlySelected
        ? prev.rentalModels.filter((item) => item !== code)
        : [...prev.rentalModels, code];
      let offerings = prev.offerings;
      if (!currentlySelected) {
        const entry = findOfferingEntry(offerings, code);
        if (entry) {
          const filled = fillOfferingDefaults(entry, prev.enabledAssetClasses);
          offerings = offerings.map((item) => (item.rentalModel === code ? filled : item));
        }
      }
      // Packages belong to a rental model; deselecting the model removes its drafts.
      const packages = currentlySelected ? prev.packages.filter((pkg) => pkg.rentalModel !== code) : prev.packages;
      return { ...prev, rentalModels, offerings, packages };
    });
  };

  const toggleOfferingAsset = (rentalModel: string, assetClass: string) => {
    setForm((prev) =>
      prev ? { ...prev, offerings: toggleOfferingAssetClass(prev.offerings, rentalModel, assetClass) } : prev,
    );
  };

  const toggleOfferingTrip = (rentalModel: string, tripType: string) => {
    setForm((prev) =>
      prev ? { ...prev, offerings: toggleOfferingTripType(prev.offerings, rentalModel, tripType) } : prev,
    );
  };

  const updateOfferingDefault = (rentalModel: string, patch: Partial<OfferingDefaultsDraft>) => {
    setForm((prev) =>
      prev ? { ...prev, offerings: updateOfferingDefaults(prev.offerings, rentalModel, patch) } : prev,
    );
  };

  const toggleTripPlanExpanded = (rentalModel: string) => {
    setExpandedTripPlans((prev) => ({ ...prev, [rentalModel]: !prev[rentalModel] }));
  };

  const addVehicle = () => {
    setForm((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        vehicles: [
          ...prev.vehicles,
          {
            registrationNumber: '',
            assetClass: prev.enabledAssetClasses[0] || 'car',
            model: '',
            fuelType: 'Petrol',
            seats: '4',
            pricePerDay: '',
            attrs: {},
            rcNumber: '',
            rcExpiry: '',
            insuranceNumber: '',
            insuranceExpiry: '',
            pucNumber: '',
            pucExpiry: '',
          },
        ],
      };
    });
  };
  const updateVehicle = (index: number, key: keyof VehicleDraft, value: string) => {
    setForm((prev) => {
      if (!prev) return prev;
      const vehicles = prev.vehicles.map((row, i) => (i === index ? { ...row, [key]: value } : row));
      return { ...prev, vehicles };
    });
  };
  const changeVehicleClass = (index: number, assetClass: string) => {
    setForm((prev) => {
      if (!prev) return prev;
      const vehicles = prev.vehicles.map((row, i) =>
        i === index ? { ...row, assetClass, attrs: row.assetClass === assetClass ? row.attrs : {} } : row,
      );
      return { ...prev, vehicles };
    });
  };
  const updateVehicleAttrs = (index: number, key: string, value: any) => {
    setForm((prev) => {
      if (!prev) return prev;
      const vehicles = prev.vehicles.map((row, i) =>
        i === index ? { ...row, attrs: { ...(row.attrs || {}), [key]: value } } : row,
      );
      return { ...prev, vehicles };
    });
  };
  const removeVehicle = (index: number) => {
    setForm((prev) => (prev ? { ...prev, vehicles: prev.vehicles.filter((_, i) => i !== index) } : prev));
  };

  const addPackage = () => {
    setForm((prev) => {
      if (!prev) return prev;
      const assetClass = prev.enabledAssetClasses[0] || 'car';
      const rentalModel = prev.rentalModels[0] || 'selfDrive';
      const entry = findOfferingEntry(prev.offerings, rentalModel);
      return {
        ...prev,
        packages: [
          ...prev.packages,
          {
            name: '', vehicleCategory: 'Sedan', assetClass, rentalModel,
            tripType: defaultTripTypeOption(entry),
            hours: '8', km: '80', basePrice: '0', extraKmRate: '0', extraHourRate: '0', driverAllowance: '0', driverPerDay: '0',
          },
        ],
      };
    });
  };
  const updatePackage = (index: number, key: keyof PackageDraft, value: string) => {
    setForm((prev) => {
      if (!prev) return prev;
      const packages = prev.packages.map((row, i) => (i === index ? { ...row, [key]: value } : row));
      return { ...prev, packages };
    });
  };
  const changePackageModel = (index: number, rentalModel: string) => {
    setForm((prev) => {
      if (!prev) return prev;
      const entry = findOfferingEntry(prev.offerings, rentalModel);
      const packages = prev.packages.map((row, i) =>
        i === index
          ? { ...row, rentalModel, tripType: defaultTripTypeOption(entry) }
          : row,
      );
      return { ...prev, packages };
    });
  };
  const removePackage = (index: number) => {
    setForm((prev) => (prev ? { ...prev, packages: prev.packages.filter((_, i) => i !== index) } : prev));
  };
  const suggestPackages = () => {
    setForm((prev) => {
      if (!prev) return prev;
      const suggested = starterPackagesFor(prev);
      return { ...prev, packages: suggested.length ? suggested : prev.packages };
    });
  };

  const addTeamMember = () => {
    setForm((prev) => (prev ? { ...prev, team: [...prev.team, { name: '', email: '', phone: '', role: 'bookingAgent' }] } : prev));
  };
  const updateTeamMember = (index: number, key: keyof TeamDraft, value: string) => {
    setForm((prev) => {
      if (!prev) return prev;
      const team = prev.team.map((row, i) => (i === index ? { ...row, [key]: value } : row));
      return { ...prev, team };
    });
  };
  const removeTeamMember = (index: number) => {
    setForm((prev) => (prev ? { ...prev, team: prev.team.filter((_, i) => i !== index) } : prev));
  };

  const togglePaymentMethod = (method: string) => {
    setForm((prev) => {
      if (!prev) return prev;
      const current = prev.pricing.acceptedPaymentMethods;
      const next = current.includes(method) ? current.filter((item) => item !== method) : [...current, method];
      return { ...prev, pricing: { ...prev.pricing, acceptedPaymentMethods: next } };
    });
  };

  const validateAll = (): { step: number; message: string } | null => {
    if (!form) return { step: 1, message: 'Setup form is not ready yet.' };
    for (let s = 1; s <= 6; s += 1) {
      const message = validateStep(s, form);
      if (message) return { step: s, message };
    }
    return null;
  };

  const handleNext = () => {
    if (!form) return;
    setError(null);
    if (step < 7) {
      const validation = validateStep(step, form);
      if (validation) {
        setError(validation);
        return;
      }
      const nextStep = step + 1;
      if (nextStep === 4 && form.packages.length === 0) {
        const suggested = starterPackagesFor(form);
        if (suggested.length) {
          setForm({ ...form, packages: suggested });
        }
      }
      setStep(nextStep);
      return;
    }
    // Final submission
    const invalid = validateAll();
    if (invalid) {
      setStep(invalid.step);
      setError(invalid.message);
      return;
    }
    void submit();
  };

  const handleBack = () => {
    setError(null);
    setStep((prev) => Math.max(1, prev - 1));
  };

  const buildPayload = () => {
    if (!form) return {};
    return {
      business: {
        ...form.business,
        companyName: form.business.companyName.trim(),
        gstin: form.business.gstin.trim().toUpperCase(),
        pincode: form.business.pincode.trim(),
        website: form.business.website.trim(),
      },
      branch: {
        ...form.branch,
        name: form.branch.name.trim(),
        code: form.branch.code.trim().toUpperCase(),
        city: form.branch.city.trim(),
        address: form.branch.address.trim(),
        phone: form.branch.phone.trim(),
        email: form.branch.email.trim(),
      },
      enabledAssetClasses: form.enabledAssetClasses,
      rentalModels: form.rentalModels,
      offerings: serializeOfferingPlan(form.offerings, form.rentalModels),
      vehicles: form.vehicles
        .filter((vehicle) => vehicle.registrationNumber.trim())
        .map((vehicle) => {
          const compliance: Record<string, { number: string; validTo: string }> = {};
          for (const field of VEHICLE_PAPER_FIELDS) {
            const number = String(vehicle[field.numberKey] ?? '').trim();
            const expiry = String(vehicle[field.expiryKey] ?? '').trim();
            if (number && expiry) compliance[field.key] = { number, validTo: expiry };
          }
          return {
            registrationNumber: vehicle.registrationNumber.trim().toUpperCase(),
            assetClass: vehicle.assetClass,
            model: vehicle.model.trim() || undefined,
            fuelType: vehicle.fuelType || undefined,
            seats: vehicle.seats.trim() ? Number(vehicle.seats) : undefined,
            pricePerDay: vehicle.pricePerDay.trim() ? Number(vehicle.pricePerDay) : undefined,
            attrs: vehicle.attrs && Object.keys(vehicle.attrs).length ? vehicle.attrs : undefined,
            ...(Object.keys(compliance).length ? { compliance } : {}),
          };
        }),
      packages: form.packages
        .filter((pkg) => pkg.name.trim())
        .map((pkg) => ({
          name: pkg.name.trim(),
          vehicleCategory: pkg.vehicleCategory.trim() || 'Other',
          assetClass: pkg.assetClass || 'car',
          rentalModel: pkg.rentalModel || undefined,
          tripType: pkg.tripType || undefined,
          hours: Number(pkg.hours || 0),
          km: Number(pkg.km || 0),
          basePrice: Number(pkg.basePrice || 0),
          extraKmRate: Number(pkg.extraKmRate || 0),
          extraHourRate: Number(pkg.extraHourRate || 0),
          driverAllowance: Number(pkg.driverAllowance || 0),
          driverPerDay: Number(pkg.driverPerDay || 0),
        })),
      pricing: {
        minRentalHours: numOrUndefined(form.pricing.minRentalHours),
        maxRentalDays: numOrUndefined(form.pricing.maxRentalDays),
        securityDeposit: numOrUndefined(form.pricing.securityDeposit),
        extraKmRate: numOrUndefined(form.pricing.extraKmRate),
        lateFee: numOrUndefined(form.pricing.lateFee),
        doorstepFee: numOrUndefined(form.pricing.doorstepFee),
        fuelPolicy: form.pricing.fuelPolicy || undefined,
        gstEnabled: Boolean(form.pricing.gstEnabled),
        taxRate: numOrUndefined(form.pricing.taxRate),
        acceptedPaymentMethods: form.pricing.acceptedPaymentMethods,
      },
      team: form.team
        .filter((member) => member.name.trim() && member.email.trim())
        .map((member) => ({
          name: member.name.trim(),
          email: member.email.trim().toLowerCase(),
          phone: member.phone.trim() || undefined,
          role: member.role,
        })),
    };
  };

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const response = await onboardingApi.complete(buildPayload());
      if (response.summary?.teamInvites?.length) {
        setPendingComplete({ state: response.state, invites: response.summary.teamInvites });
        return;
      }
      queryClient.setQueryData(ONBOARDING_QUERY_KEY, response.state);
    } catch (err: any) {
      setError(err?.message || 'Could not complete setup. Please check the highlighted step and try again.');
      toast(err?.message || 'Could not complete setup.', 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSkip = async () => {
    setSkipping(true);
    try {
      if (form && !state?.completed) {
        await onboardingApi.saveDraft({ step, data: form as any }).catch(() => undefined);
      }
      const nextState = await onboardingApi.skip();
      queryClient.setQueryData(ONBOARDING_QUERY_KEY, nextState);
      const destination = nextState.tenantStatus === 'trial_pending_payment' ? '/admin/saas-billing' : '/admin/dashboard';
      toast('You can finish setup anytime from the banner.', 'info');
      navigate(destination, { replace: true });
    } catch (err: any) {
      toast(err?.message || 'Could not skip right now.', 'danger');
    } finally {
      setSkipping(false);
    }
  };

  // Route fallback for completed tenants that already saw the splash.
  if (state?.completed && state.splashSeen && !pendingComplete) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f7fb] text-sm text-ink-soft">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Opening your workspace…
      </div>
    );
  }

  if (isLoading || (state && state.completed === false && !hydrated)) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#f6f7fb] px-6 text-center">
        <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        <p className="text-sm font-semibold text-ink">Preparing your workspace setup…</p>
      </div>
    );
  }

  if (isError || !state || !form) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#f6f7fb] px-6 text-center">
        <p className="text-base font-bold text-ink">We could not load your workspace setup.</p>
        <p className="max-w-md text-sm text-ink-soft">Please retry. Your data is safe.</p>
        <div className="mt-2 flex gap-2">
          <Button variant="secondary" onClick={() => void refetch()}>Try again</Button>
          <Button onClick={() => navigate('/admin/dashboard', { replace: true })}>Go to dashboard</Button>
        </div>
      </div>
    );
  }

  if (pendingComplete) {
    return (
      <div className="relative min-h-screen bg-[#f6f7fb]">
        <TeamInvitesDialog
          invites={pendingComplete.invites}
          onContinue={() => {
            const target = pendingComplete.state;
            setPendingComplete(null);
            queryClient.setQueryData(ONBOARDING_QUERY_KEY, target);
          }}
        />
      </div>
    );
  }

  // Completed tenant: show the 10-second setup splash while dashboard data loads.
  if (state.completed) {
    return (
      <WorkspaceSetupSplash
        state={state}
        onDone={() => {
          queryClient.setQueryData(ONBOARDING_QUERY_KEY, { ...state, splashSeen: true });
          void queryClient.invalidateQueries({ queryKey: ONBOARDING_QUERY_KEY });
          queryClient.invalidateQueries();
          navigate(state.nextRoute || '/admin/dashboard', { replace: true });
        }}
      />
    );
  }

  const packageGroups = form
    ? [
        ...RENTAL_MODELS.map((model) => ({
          code: model.code,
          label: model.label,
          hint: model.hint,
          items: form.packages
            .map((pkg, index) => ({ pkg, index }))
            .filter((item) => item.pkg.rentalModel === model.code),
        })),
        {
          code: 'other',
          label: 'Other packages',
          hint: 'Packages not linked to a selected rental model',
          items: form.packages
            .map((pkg, index) => ({ pkg, index }))
            .filter((item) => !RENTAL_MODELS.some((model) => model.code === item.pkg.rentalModel)),
        },
      ].filter((group) => group.items.length > 0)
    : [];
  const nextDisabled = submitting || skipping;

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#f6f7fb] text-ink">
      {/* Soft ambience */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-72 overflow-hidden">
        <div className="absolute -left-20 -top-24 h-72 w-72 rounded-full bg-indigo-200/50 blur-3xl" />
        <div className="absolute right-0 -top-28 h-80 w-80 rounded-full bg-teal-200/40 blur-3xl" />
        <div className="absolute left-1/2 top-0 h-52 w-52 -translate-x-1/2 rounded-full bg-fuchsia-200/30 blur-3xl" />
      </div>

      <div className="relative z-10 mx-auto flex min-h-screen w-full max-w-7xl flex-col px-4 py-5 sm:px-6 lg:px-8">
        <header className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 via-blue-600 to-teal-500 text-sm font-black text-white shadow-sm">
              {String(form.business.companyName || 'W').trim().charAt(0).toUpperCase() || 'W'}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-brand-700">
                <Sparkles className="h-3.5 w-3.5" /> First-time workspace setup
              </div>
              <p className="truncate text-xs text-ink-mute">
                {savedHint ? 'Draft saved automatically' : 'Your answers are saved as a draft automatically'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink-soft sm:inline-flex">
              Step {step} of {STEPS.length}
            </span>
            <Button variant="ghost" size="sm" onClick={() => void handleSkip()} loading={skipping} disabled={submitting}>
              Skip for now
            </Button>
          </div>
        </header>

        <div className="mt-6 grid flex-1 gap-6 pb-6 lg:grid-cols-[252px_minmax(0,1fr)]">
          {/* Desktop step rail */}
          <aside className="hidden lg:block">
            <div className="sticky top-6 space-y-2">
              <div className="rounded-3xl border border-line bg-surface/85 p-3 shadow-sm backdrop-blur">
                <div className="px-2 pb-2 pt-1 text-[10px] font-bold uppercase tracking-[0.16em] text-ink-mute">
                  Setup progress
                </div>
                {STEPS.map((item) => {
                  const IconComponent = item.icon;
                  const active = step === item.id;
                  const done = step > item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setError(null);
                        setStep(item.id);
                      }}
                      className={`mb-1 flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left transition ${
                        active ? 'bg-brand-600 text-white shadow-sm' : done ? 'hover:bg-brand-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-bold ${
                          active
                            ? 'bg-white/20 text-white'
                            : done
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-slate-100 text-ink-soft'
                        }`}
                      >
                        {done ? <Check className="h-4 w-4" /> : <IconComponent className="h-4 w-4" />}
                      </span>
                      <span className="min-w-0">
                        <span className={`block truncate text-[13px] font-semibold ${active ? 'text-white' : 'text-ink'}`}>
                          {item.title}
                        </span>
                        <span className={`block truncate text-[11px] ${active ? 'text-indigo-100' : 'text-ink-mute'}`}>
                          {item.subtitle}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="rounded-2xl border border-dashed border-line bg-surface/60 p-3 text-[11px] leading-relaxed text-ink-mute">
                Everything you enter here stays editable later in Settings — company profile, branches, fleet, packages,
                rate cards and team.
              </div>
            </div>
          </aside>

          {/* Wizard card */}
          <main className="min-w-0">
            {/* Mobile progress */}
            <div className="mb-4 lg:hidden">
              <div className="flex items-center justify-between text-xs font-semibold text-ink-soft">
                <span>Step {step} of {STEPS.length}</span>
                <span>{stepMeta.title}</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full rounded-full bg-brand-600 transition-all duration-300"
                  style={{ width: `${(step / STEPS.length) * 100}%` }}
                />
              </div>
            </div>

            <div className="overflow-hidden rounded-3xl border border-line bg-surface shadow-sm">
              <div className="border-b border-line bg-gradient-to-r from-surface via-surface to-brand-50/40 px-5 py-5 sm:px-7">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
                    {(() => {
                      const IconComponent = stepMeta.icon;
                      return <IconComponent className="h-5 w-5" />;
                    })()}
                  </span>
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-brand-700">
                      Step {step} · {stepMeta.subtitle}
                    </div>
                    <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">{stepMeta.title}</h1>
                  </div>
                </div>
              </div>

              <div className="px-5 py-5 sm:px-7 sm:py-6">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={step}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.22, ease: 'easeOut' }}
                  >
                    {step === 1 && (
                      <div className="space-y-5">
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          <Field id="ob-company" label="Business name *" value={form.business.companyName} onChange={(v) => updateBusiness('companyName', v)} placeholder="e.g. Sunrise Car Rentals" />
                          <Field id="ob-phone" label="Business phone" value={form.business.contactPhone} onChange={(v) => updateBusiness('contactPhone', v)} placeholder="+91 98765 43210" />
                          <Field id="ob-email" label="Contact email" value={form.business.contactEmail} onChange={(v) => updateBusiness('contactEmail', v)} placeholder="hello@yourbusiness.com" />
                          <Field id="ob-website" label="Website (optional)" value={form.business.website} onChange={(v) => updateBusiness('website', v)} placeholder="https://yourbusiness.com" />
                          <Field id="ob-gstin" label="GSTIN (optional)" value={form.business.gstin} onChange={(v) => updateBusiness('gstin', v.toUpperCase())} placeholder="e.g. 36AAAAA0000A1Z5" />
                          <Field id="ob-taxid" label="PAN / Tax ID (optional)" value={form.business.taxId} onChange={(v) => updateBusiness('taxId', v)} placeholder="e.g. AAAAA0000A" />
                          <Field id="ob-address" label="Business address" value={form.business.address} onChange={(v) => updateBusiness('address', v)} placeholder="Street, area, landmark" className="sm:col-span-2" />
                          <Field id="ob-city" label="City" value={form.business.city} onChange={(v) => updateBusiness('city', v)} placeholder="e.g. Hyderabad" />
                          <div className="grid grid-cols-2 gap-3">
                            <Field id="ob-state" label="State" value={form.business.state} onChange={(v) => updateBusiness('state', v)} placeholder="State" />
                            <Field id="ob-pin" label="PIN code" value={form.business.pincode} onChange={(v) => updateBusiness('pincode', v)} placeholder="500032" />
                          </div>
                          <div>
                            <label htmlFor="ob-currency" className={labelClass}>Ledger currency</label>
                            <select id="ob-currency" value={form.business.currency} onChange={(e) => updateBusiness('currency', e.target.value)} className={inputClass}>
                              <option value="INR">INR — Indian Rupee</option>
                              <option value="USD">USD — US Dollar</option>
                            </select>
                          </div>
                          <Field id="ob-tz" label="Timezone" value={form.business.timezone} onChange={(v) => updateBusiness('timezone', v)} placeholder="Asia/Kolkata" />
                        </div>

                        <div className="rounded-2xl border border-line bg-surface-soft p-4">
                          <div className="flex items-center gap-2 text-sm font-bold text-ink">
                            <Building2 className="h-4 w-4 text-brand-700" /> Primary hub / branch
                          </div>
                          <p className="mt-1 text-xs text-ink-mute">
                            Where your fleet is parked and handovers happen. You can add more branches later.
                          </p>
                          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Field id="ob-branch-name" label="Hub name *" value={form.branch.name} onChange={(v) => updateBranch('name', v)} placeholder="e.g. Hyderabad Main Hub" />
                            <Field id="ob-branch-code" label="Hub code" value={form.branch.code} onChange={(v) => updateBranch('code', v.toUpperCase())} placeholder="e.g. HYD-01" />
                            <Field id="ob-branch-city" label="Hub city" value={form.branch.city} onChange={(v) => updateBranch('city', v)} placeholder="e.g. Hyderabad" />
                            <Field id="ob-branch-phone" label="Hub phone" value={form.branch.phone} onChange={(v) => updateBranch('phone', v)} placeholder="+91 98765 43210" />
                            <Field id="ob-branch-address" label="Hub address" value={form.branch.address} onChange={(v) => updateBranch('address', v)} placeholder="Pickup and handover address" className="sm:col-span-2" />
                          </div>
                        </div>
                      </div>
                    )}

                    {step === 2 && (
                      <div className="space-y-5">
                        <div>
                          <h2 className="text-sm font-bold text-ink">Which vehicle types do you own?</h2>
                          <p className="mt-1 text-xs text-ink-soft">
                            Choose every asset type in your business. This opens the right forms and filters across the app.
                          </p>
                          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                            {ASSET_CLASS_OPTIONS.map((option) => (
                              <ChallengeCard
                                key={option.code}
                                selected={form.enabledAssetClasses.includes(option.code)}
                                onClick={() => toggleAssetClass(option.code)}
                                title={option.label}
                                hint={option.hint}
                                icon={Car}
                              />
                            ))}
                          </div>
                        </div>

                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h2 className="text-sm font-bold text-ink">Add your first vehicles (quick add)</h2>
                              <p className="mt-1 text-xs text-ink-soft">
                                Registration number, type, model, fuel, seats and daily price. Full specs, photos and documents
                                can be added later in Fleet.
                              </p>
                            </div>
                            <Button variant="secondary" size="sm" onClick={addVehicle} disabled={form.enabledAssetClasses.length === 0}>
                              <Plus className="h-4 w-4" /> Add vehicle
                            </Button>
                          </div>

                          {form.vehicles.length === 0 ? (
                            <div className="mt-3 rounded-2xl border border-dashed border-line bg-surface-soft p-5 text-center text-xs text-ink-mute">
                              No vehicles added yet. You can add them now or later from the Fleet page.
                            </div>
                          ) : (
                            <div className="mt-3 space-y-3">
                              {form.vehicles.map((vehicle, index) => (
                                <div key={index} className="rounded-2xl border border-line bg-surface-soft p-3.5">
                                  <div className="mb-2.5 flex items-center justify-between gap-2">
                                    <span className="text-xs font-bold text-ink-soft">Vehicle {index + 1}</span>
                                    <button
                                      type="button"
                                      onClick={() => removeVehicle(index)}
                                      aria-label={`Remove vehicle ${index + 1}`}
                                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" /> Remove
                                    </button>
                                  </div>
                                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                                    <Field id={`veh-reg-${index}`} label="Registration number *" value={vehicle.registrationNumber} onChange={(v) => updateVehicle(index, 'registrationNumber', v.toUpperCase())} placeholder="e.g. TS09AB1234" className="sm:col-span-4" />
                                    <div className="sm:col-span-4">
                                      <label htmlFor={`veh-class-${index}`} className={labelClass}>Vehicle type</label>
                                      <select
                                        id={`veh-class-${index}`}
                                        value={vehicle.assetClass}
                                        onChange={(e) => changeVehicleClass(index, e.target.value)}
                                        className={inputClass}
                                      >
                                        {form.enabledAssetClasses.map((code) => (
                                          <option key={code} value={code}>{assetClassLabel(code)}</option>
                                        ))}
                                      </select>
                                    </div>
                                    <Field id={`veh-model-${index}`} label="Model / variant" value={vehicle.model} onChange={(v) => updateVehicle(index, 'model', v)} placeholder="e.g. Honda City" className="sm:col-span-4" />
                                    <div className="sm:col-span-3">
                                      <label htmlFor={`veh-fuel-${index}`} className={labelClass}>Fuel</label>
                                      <select id={`veh-fuel-${index}`} value={vehicle.fuelType} onChange={(e) => updateVehicle(index, 'fuelType', e.target.value)} className={inputClass}>
                                        {FUEL_TYPES.map((fuel) => <option key={fuel} value={fuel}>{fuel}</option>)}
                                      </select>
                                    </div>
                                    <Field id={`veh-seats-${index}`} label="Seats" type="number" value={vehicle.seats} onChange={(v) => updateVehicle(index, 'seats', v)} placeholder="5" className="sm:col-span-2" />
                                    <Field id={`veh-price-${index}`} label="Price / day (₹)" type="number" value={vehicle.pricePerDay} onChange={(v) => updateVehicle(index, 'pricePerDay', v)} placeholder="2500" className="sm:col-span-3" />
                                    {assetSchemaByClass[vehicle.assetClass] && (
                                      <details className="rounded-xl border border-line bg-surface p-3 sm:col-span-12">
                                        <summary className="cursor-pointer text-xs font-semibold text-ink-soft">
                                          Class-specific specs for {assetClassLabel(vehicle.assetClass)} (optional now)
                                        </summary>
                                        <div className="mt-3">
                                          <DynamicAssetFields
                                            schema={assetSchemaByClass[vehicle.assetClass]}
                                            values={vehicle.attrs || {}}
                                            onChange={(key, value) => updateVehicleAttrs(index, key, value)}
                                            idPrefix={`veh-${index}-attr`}
                                            description="Add what you know now — the rest can be completed later in Fleet."
                                          />
                                        </div>
                                      </details>
                                    )}
                                    <details
                                      className="rounded-xl border border-line bg-surface p-3 sm:col-span-12"
                                      data-testid={`veh-papers-${index}`}
                                    >
                                      <summary className="cursor-pointer text-xs font-semibold text-ink-soft">
                                        Vehicle papers — RC, Insurance, PUC (optional now)
                                      </summary>
                                      <div className="mt-3 space-y-3">
                                        <p className="text-[11px] text-ink-mute">
                                          A vehicle cannot be booked until RC, Insurance and PUC are on file with a future
                                          expiry date. Add them now, or later in Fleet → vehicle → Legal status.
                                        </p>
                                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                                          {VEHICLE_PAPER_FIELDS.map((field) => (
                                            <div key={field.key} className="space-y-2">
                                              <Field
                                                id={`veh-${index}-${field.idPart}-number`}
                                                label={`${field.label} number`}
                                                value={String(vehicle[field.numberKey] ?? '')}
                                                onChange={(v) => updateVehicle(index, field.numberKey, v)}
                                                placeholder="Document / policy no."
                                              />
                                              <Field
                                                id={`veh-${index}-${field.idPart}-expiry`}
                                                label={`${field.label} valid till`}
                                                type="date"
                                                value={String(vehicle[field.expiryKey] ?? '')}
                                                onChange={(v) => updateVehicle(index, field.expiryKey, v)}
                                              />
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    </details>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {step === 3 && (
                      <div className="space-y-4">
                        <div>
                          <h2 className="text-sm font-bold text-ink">What kinds of rentals do you offer?</h2>
                          <p className="mt-1 text-xs text-ink-soft">
                            Pick everything that applies. Each service lets you choose which vehicle types can serve it and
                            which trip types it covers — we use this to suggest packages and tailor your setup.
                          </p>
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          {RENTAL_MODEL_OPTIONS.map((option) => {
                            const selected = form.rentalModels.includes(option.code);
                            const entry = findOfferingEntry(form.offerings, option.code);
                            const advisories = entry ? offeringAdvisories(entry) : [];
                            const showAllTrips = Boolean(expandedTripPlans[option.code]);
                            const tripOptions = entry ? visibleTripTypesForOffering(entry, showAllTrips) : [];
                            return (
                              <div key={option.code} className={`space-y-2 ${selected ? 'sm:col-span-2' : ''}`}>
                                <ChallengeCard
                                  selected={selected}
                                  onClick={() => toggleRentalModel(option.code)}
                                  title={option.label}
                                  hint={option.hint}
                                  icon={KeyRound}
                                />
                                {selected && entry && (
                                  <div
                                    className="rounded-2xl border border-line bg-surface-soft p-3.5"
                                    data-testid={`offering-config-${option.code}`}
                                  >
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">
                                        Vehicles for this service
                                      </span>
                                      {form.enabledAssetClasses.map((classCode) => {
                                        const active = entry.assetClasses.includes(classCode);
                                        return (
                                          <button
                                            key={classCode}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => toggleOfferingAsset(option.code, classCode)}
                                            className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
                                              active
                                                ? 'border-brand-500 bg-brand-600 text-white'
                                                : 'border-line bg-surface text-ink-soft hover:border-brand-300'
                                            }`}
                                          >
                                            {assetClassLabel(classCode)}
                                          </button>
                                        );
                                      })}
                                      {entry.assetClasses.length === 0 && (
                                        <span className="text-[11px] font-semibold text-rose-600">Pick at least one vehicle type.</span>
                                      )}
                                    </div>
                                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">
                                        Trip types
                                      </span>
                                      {tripOptions.map((trip) => {
                                        const active = entry.tripTypes.includes(trip.code);
                                        return (
                                          <button
                                            key={trip.code}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => toggleOfferingTrip(option.code, trip.code)}
                                            className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
                                              active
                                                ? 'border-brand-500 bg-brand-600 text-white'
                                                : 'border-line bg-surface text-ink-soft hover:border-brand-300'
                                            }`}
                                          >
                                            {trip.label}
                                          </button>
                                        );
                                      })}
                                      <button
                                        type="button"
                                        onClick={() => toggleTripPlanExpanded(option.code)}
                                        className="rounded-full px-2.5 py-1 text-[11px] font-semibold text-brand-700 hover:bg-brand-50"
                                      >
                                        {showAllTrips ? 'Show recommended only' : `Show all ${TRIP_TYPES.length} trip types`}
                                      </button>
                                      {entry.tripTypes.length === 0 && (
                                        <span className="text-[11px] font-semibold text-rose-600">Pick at least one trip type.</span>
                                      )}
                                    </div>
                                    {advisories.map((advisory) => (
                                      <p key={advisory} className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-800">
                                        {advisory}
                                      </p>
                                    ))}
                                    {option.code === 'monthlySubscription' && (
                                      <p className="mt-2 rounded-lg bg-brand-50 px-2.5 py-1.5 text-[11px] text-brand-800">
                                        Monthly subscriptions are fulfilled by CaaS plans.{' '}
                                        <Link to="/admin/subscriptions/plans" className="font-semibold underline">
                                          Set up subscription plans
                                        </Link>
                                      </p>
                                    )}
                                    <p className="mt-2 text-[11px] text-ink-mute">
                                      Default billing:{' '}
                                      {RATE_UNIT_OPTIONS.find((unit) => unit.value === entry.defaults.rateUnit)?.label ??
                                        entry.defaults.rateUnit}
                                      . Adjust per-service drivers, deposits and costs in Step 5 → “Advanced: per service defaults”.
                                    </p>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {step === 4 && (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <h2 className="text-sm font-bold text-ink">Your starter rental packages</h2>
                            <p className="mt-1 text-xs text-ink-soft">
                              These become bookable plans in the booking wizard. Edit any number, or create more later in
                              Packages &amp; Plans.
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Button variant="secondary" size="sm" onClick={suggestPackages}>Suggest starter packages</Button>
                            <Button variant="secondary" size="sm" onClick={addPackage}><Plus className="h-4 w-4" /> Add package</Button>
                          </div>
                        </div>

                        {form.packages.length === 0 ? (
                          <div className="rounded-2xl border border-dashed border-line bg-surface-soft p-6 text-center">
                            <Package className="mx-auto h-7 w-7 text-ink-mute" />
                            <p className="mt-2 text-sm font-semibold text-ink">No packages yet</p>
                            <p className="mt-1 text-xs text-ink-mute">Use “Suggest starter packages” to start from a sensible template.</p>
                            <Button variant="secondary" size="sm" className="mt-3" onClick={suggestPackages}>Suggest starter packages</Button>
                          </div>
                        ) : (
                          <div className="space-y-4">
                            {packageGroups.map((group) => (
                              <div key={group.code} data-testid={`pkg-group-${group.code}`} className="space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <h3 className="text-xs font-bold uppercase tracking-wider text-brand-700">{group.label}</h3>
                                  <span className="text-[11px] text-ink-mute">{group.hint}</span>
                                </div>
                                {group.items.map(({ pkg, index }) => (
                                  <div key={index} className="rounded-2xl border border-line bg-surface-soft p-3.5">
                                    <div className="mb-2.5 flex items-center justify-between gap-2">
                                      <span className="text-xs font-bold text-ink-soft">Package {index + 1}</span>
                                  <button
                                    type="button"
                                    onClick={() => removePackage(index)}
                                    aria-label={`Remove package ${index + 1}`}
                                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" /> Remove
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                                  <Field id={`pkg-name-${index}`} label="Plan name *" value={pkg.name} onChange={(v) => updatePackage(index, 'name', v)} placeholder="e.g. Sedan 8H / 80KM" className="sm:col-span-6" />
                                  <div className="sm:col-span-3">
                                    <label htmlFor={`pkg-cat-${index}`} className={labelClass}>Vehicle category</label>
                                    <select id={`pkg-cat-${index}`} value={pkg.vehicleCategory} onChange={(e) => updatePackage(index, 'vehicleCategory', e.target.value)} className={inputClass}>
                                      {PACKAGE_CATEGORY_OPTIONS.map((category) => <option key={category} value={category}>{category}</option>)}
                                    </select>
                                  </div>
                                  <div className="sm:col-span-3">
                                    <label htmlFor={`pkg-asset-${index}`} className={labelClass}>Vehicle type</label>
                                    <select id={`pkg-asset-${index}`} value={pkg.assetClass} onChange={(e) => updatePackage(index, 'assetClass', e.target.value)} className={inputClass}>
                                      {form.enabledAssetClasses.map((code) => <option key={code} value={code}>{assetClassLabel(code)}</option>)}
                                    </select>
                                  </div>
                                  <div className="sm:col-span-3">
                                    <label htmlFor={`pkg-model-${index}`} className={labelClass}>Rental model</label>
                                    <select id={`pkg-model-${index}`} value={pkg.rentalModel} onChange={(e) => changePackageModel(index, e.target.value)} className={inputClass}>
                                      {form.rentalModels.map((code) => (
                                        <option key={code} value={code}>{RENTAL_MODELS.find((model) => model.code === code)?.label || code}</option>
                                      ))}
                                      {!form.rentalModels.includes(pkg.rentalModel) && (
                                        <option value={pkg.rentalModel}>
                                          {RENTAL_MODELS.find((model) => model.code === pkg.rentalModel)?.label || pkg.rentalModel || 'Select model'}
                                        </option>
                                      )}
                                    </select>
                                  </div>
                                  <div className="sm:col-span-5">
                                    <label htmlFor={`pkg-trip-${index}`} className={labelClass}>Trip type</label>
                                    <select id={`pkg-trip-${index}`} value={pkg.tripType} onChange={(e) => updatePackage(index, 'tripType', e.target.value)} className={inputClass}>
                                      {(() => {
                                        const options = tripTypeOptionsForOffering(findOfferingEntry(form.offerings, pkg.rentalModel));
                                        const hasCurrent = options.some((option) => option.value === pkg.tripType);
                                        return (
                                          <>
                                            {!hasCurrent && pkg.tripType && <option value={pkg.tripType}>{pkg.tripType}</option>}
                                            {options.map((option) => (
                                              <option key={option.value} value={option.value}>{option.label}</option>
                                            ))}
                                          </>
                                        );
                                      })()}
                                    </select>
                                  </div>
                                  <Field id={`pkg-hours-${index}`} label="Base hours" type="number" value={pkg.hours} onChange={(v) => updatePackage(index, 'hours', v)} className="sm:col-span-2" />
                                  <Field id={`pkg-km-${index}`} label="Included KM" type="number" value={pkg.km} onChange={(v) => updatePackage(index, 'km', v)} className="sm:col-span-2" />
                                  <Field id={`pkg-base-${index}`} label="Base price (₹)" type="number" value={pkg.basePrice} onChange={(v) => updatePackage(index, 'basePrice', v)} className="sm:col-span-4" />
                                  <Field id={`pkg-xkm-${index}`} label="Extra KM (₹)" type="number" value={pkg.extraKmRate} onChange={(v) => updatePackage(index, 'extraKmRate', v)} className="sm:col-span-3" />
                                  <Field id={`pkg-xhr-${index}`} label="Extra hour (₹)" type="number" value={pkg.extraHourRate} onChange={(v) => updatePackage(index, 'extraHourRate', v)} className="sm:col-span-3" />
                                  <Field id={`pkg-allow-${index}`} label="Driver allowance (₹)" type="number" value={pkg.driverAllowance} onChange={(v) => updatePackage(index, 'driverAllowance', v)} className="sm:col-span-3" />
                                  <Field id={`pkg-dpd-${index}`} label="Driver / day (₹)" type="number" value={pkg.driverPerDay} onChange={(v) => updatePackage(index, 'driverPerDay', v)} className="sm:col-span-3" />
                                </div>
                              </div>
                                ))}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {step === 5 && (
                      <div className="space-y-5">
                        <div>
                          <h2 className="text-sm font-bold text-ink">Timings, deposits and costs</h2>
                          <p className="mt-1 text-xs text-ink-soft">
                            Sensible defaults for booking rules and payment handling. All values remain editable later in
                            Settings and Packages.
                          </p>
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                          <Field id="ob-min-hours" label="Minimum rental (hours)" type="number" value={form.pricing.minRentalHours} onChange={(v) => updatePricing('minRentalHours', v)} />
                          <Field id="ob-max-days" label="Maximum rental (days)" type="number" value={form.pricing.maxRentalDays} onChange={(v) => updatePricing('maxRentalDays', v)} />
                          <Field id="ob-deposit" label="Security deposit (₹)" type="number" value={form.pricing.securityDeposit} onChange={(v) => updatePricing('securityDeposit', v)} />
                          <Field id="ob-extra-km" label="Extra KM rate (₹/km)" type="number" value={form.pricing.extraKmRate} onChange={(v) => updatePricing('extraKmRate', v)} />
                          <Field id="ob-late-fee" label="Late return fee (₹)" type="number" value={form.pricing.lateFee} onChange={(v) => updatePricing('lateFee', v)} />
                          <Field id="ob-doorstep" label="Doorstep delivery fee (₹)" type="number" value={form.pricing.doorstepFee} onChange={(v) => updatePricing('doorstepFee', v)} />
                          <div>
                            <label htmlFor="ob-fuel-policy" className={labelClass}>Fuel policy</label>
                            <select id="ob-fuel-policy" value={form.pricing.fuelPolicy} onChange={(e) => updatePricing('fuelPolicy', e.target.value)} className={inputClass}>
                              {FUEL_POLICY_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                            </select>
                          </div>
                          <div>
                            <label htmlFor="ob-tax-rate" className={labelClass}>Default GST / tax (%)</label>
                            <input
                              id="ob-tax-rate"
                              type="number"
                              value={form.pricing.taxRate}
                              onChange={(e) => updatePricing('taxRate', e.target.value)}
                              disabled={!form.pricing.gstEnabled}
                              className={`${inputClass} disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-ink-mute`}
                            />
                          </div>
                          <label className="flex cursor-pointer items-center gap-2.5 self-end rounded-xl border border-line bg-surface-soft px-3.5 py-3 text-sm font-semibold text-ink">
                            <input
                              type="checkbox"
                              checked={form.pricing.gstEnabled}
                              onChange={(e) => updatePricing('gstEnabled', e.target.checked)}
                              className="h-4 w-4 rounded border-line accent-brand-600"
                            />
                            Charge GST on invoices
                          </label>
                        </div>

                        <div>
                          <div className={labelClass}>Accepted payment methods</div>
                          <div className="flex flex-wrap gap-2">
                            {PAYMENT_METHOD_OPTIONS.map((method) => {
                              const selected = form.pricing.acceptedPaymentMethods.includes(method);
                              return (
                                <button
                                  key={method}
                                  type="button"
                                  aria-pressed={selected}
                                  onClick={() => togglePaymentMethod(method)}
                                  className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                                    selected
                                      ? 'border-brand-500 bg-brand-600 text-white'
                                      : 'border-line bg-surface text-ink-soft hover:border-brand-300'
                                  }`}
                                >
                                  {selected ? '✓ ' : ''}{method}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="rounded-2xl border border-line bg-surface-soft p-4">
                          <details>
                            <summary className="cursor-pointer text-sm font-bold text-ink">
                              Advanced: per service defaults
                            </summary>
                            <p className="mt-1 text-xs text-ink-soft">
                              Rate unit, minimum units, included km, security deposit and driver costs for each enabled
                              service. Defaults come from the catalogue and stay editable later in Settings → Services &amp; pricing.
                            </p>
                            <div className="mt-3 space-y-2">
                              {RENTAL_MODELS.filter((model) => form.rentalModels.includes(model.code)).map((model) => {
                                const entry = findOfferingEntry(form.offerings, model.code);
                                if (!entry) return null;
                                return (
                                  <details
                                    key={model.code}
                                    className="rounded-xl border border-line bg-surface p-3"
                                    data-testid={`ob-offering-defaults-${model.code}`}
                                  >
                                    <summary className="cursor-pointer text-xs font-semibold text-ink">{model.label}</summary>
                                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                                      <div>
                                        <label htmlFor={`ob-off-${model.code}-rate-unit`} className={labelClass}>Rate unit</label>
                                        <select
                                          id={`ob-off-${model.code}-rate-unit`}
                                          value={entry.defaults.rateUnit}
                                          onChange={(e) => updateOfferingDefault(model.code, { rateUnit: e.target.value })}
                                          className={inputClass}
                                        >
                                          {RATE_UNIT_OPTIONS.map((option) => (
                                            <option key={option.value} value={option.value}>{option.label}</option>
                                          ))}
                                        </select>
                                      </div>
                                      <Field id={`ob-off-${model.code}-min-units`} label="Minimum units" type="number" value={entry.defaults.minUnits} onChange={(v) => updateOfferingDefault(model.code, { minUnits: v })} />
                                      <Field id={`ob-off-${model.code}-included-km`} label="Included km" type="number" value={entry.defaults.includedKm} onChange={(v) => updateOfferingDefault(model.code, { includedKm: v })} />
                                      <Field id={`ob-off-${model.code}-deposit`} label="Security deposit (₹)" type="number" value={entry.defaults.deposit} onChange={(v) => updateOfferingDefault(model.code, { deposit: v })} />
                                      <Field id={`ob-off-${model.code}-driver-per-day`} label="Driver per day (₹)" type="number" value={entry.defaults.driverPerDay} onChange={(v) => updateOfferingDefault(model.code, { driverPerDay: v })} />
                                      <Field id={`ob-off-${model.code}-night-charge`} label="Night charge (₹)" type="number" value={entry.defaults.nightCharge} onChange={(v) => updateOfferingDefault(model.code, { nightCharge: v })} />
                                      <Field id={`ob-off-${model.code}-gst`} label="GST (%)" type="number" value={entry.defaults.gstRate} onChange={(v) => updateOfferingDefault(model.code, { gstRate: v })} />
                                      <label className="flex cursor-pointer items-center gap-2.5 self-end rounded-xl border border-line bg-surface px-3 py-2.5 text-xs font-semibold text-ink">
                                        <input
                                          id={`ob-off-${model.code}-driver-included`}
                                          type="checkbox"
                                          checked={entry.defaults.driverIncluded}
                                          onChange={(e) => updateOfferingDefault(model.code, { driverIncluded: e.target.checked })}
                                          className="h-4 w-4 rounded border-line accent-brand-600"
                                        />
                                        Driver included
                                      </label>
                                    </div>
                                  </details>
                                );
                              })}
                            </div>
                          </details>
                        </div>
                      </div>
                    )}

                    {step === 6 && (
                      <div className="space-y-4">
                        <div>
                          <h2 className="text-sm font-bold text-ink">Invite your team (optional)</h2>
                          <p className="mt-1 text-xs text-ink-soft">
                            Add colleagues now and we will create their staff logins. You can also invite or change roles
                            later from Team &amp; Access.
                          </p>
                        </div>
                        {form.team.length === 0 ? (
                          <div className="rounded-2xl border border-dashed border-line bg-surface-soft p-5 text-center">
                            <Users className="mx-auto h-7 w-7 text-ink-mute" />
                            <p className="mt-2 text-sm font-semibold text-ink">No teammates added yet</p>
                            <p className="mt-1 text-xs text-ink-mute">You can skip this step and invite people later.</p>
                            <Button variant="secondary" size="sm" className="mt-3" onClick={addTeamMember}>
                              <Plus className="h-4 w-4" /> Add team member
                            </Button>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {form.team.map((member, index) => (
                              <div key={index} className="rounded-2xl border border-line bg-surface-soft p-3.5">
                                <div className="mb-2.5 flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-ink-soft">Team member {index + 1}</span>
                                  <button
                                    type="button"
                                    onClick={() => removeTeamMember(index)}
                                    aria-label={`Remove team member ${index + 1}`}
                                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" /> Remove
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                                  <Field id={`team-name-${index}`} label="Full name *" value={member.name} onChange={(v) => updateTeamMember(index, 'name', v)} placeholder="e.g. Priya Sharma" className="sm:col-span-3" />
                                  <Field id={`team-email-${index}`} label="Work email *" type="email" value={member.email} onChange={(v) => updateTeamMember(index, 'email', v)} placeholder="name@company.com" className="sm:col-span-4" />
                                  <Field id={`team-phone-${index}`} label="Phone" value={member.phone} onChange={(v) => updateTeamMember(index, 'phone', v)} placeholder="+91…" className="sm:col-span-2" />
                                  <div className="sm:col-span-3">
                                    <label htmlFor={`team-role-${index}`} className={labelClass}>Role</label>
                                    <select id={`team-role-${index}`} value={member.role} onChange={(e) => updateTeamMember(index, 'role', e.target.value)} className={inputClass}>
                                      {TEAM_ROLE_OPTIONS.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
                                    </select>
                                  </div>
                                </div>
                              </div>
                            ))}
                            <Button variant="secondary" size="sm" onClick={addTeamMember}>
                              <Plus className="h-4 w-4" /> Add another
                            </Button>
                          </div>
                        )}
                      </div>
                    )}

                    {step === 7 && (
                      <div className="space-y-4">
                        <div>
                          <h2 className="text-sm font-bold text-ink">Everything look right?</h2>
                          <p className="mt-1 text-xs text-ink-soft">
                            Review your setup. After finishing, we will prepare your dashboard for the first time and
                            give you a quick guided tour. You can change any of these later in Settings.
                          </p>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {[
                            {
                              title: 'Business',
                              icon: Building2,
                              step: 1,
                              lines: [
                                form.business.companyName || 'Business name not set',
                                [form.business.city, form.business.state].filter(Boolean).join(', '),
                                form.business.contactPhone,
                                form.branch.name ? `Primary hub: ${form.branch.name}${form.branch.code ? ` (${form.branch.code})` : ''}` : '',
                              ].filter(Boolean),
                            },
                            {
                              title: 'Fleet',
                              icon: Car,
                              step: 2,
                              lines: [
                                `${form.enabledAssetClasses.length} vehicle type${form.enabledAssetClasses.length === 1 ? '' : 's'}: ${form.enabledAssetClasses.map(assetClassLabel).join(', ')}`,
                                form.vehicles.filter((v) => v.registrationNumber.trim()).length
                                  ? `${form.vehicles.filter((v) => v.registrationNumber.trim()).length} quick-added vehicle(s): ${form.vehicles.filter((v) => v.registrationNumber.trim()).map((v) => v.registrationNumber.trim()).join(', ')}`
                                  : 'No vehicles added yet — add them anytime from Fleet',
                                ...(() => {
                                  const noPaper = form.vehicles.filter(
                                    (v) => v.registrationNumber.trim() && missingPaperLabels(v).length > 0,
                                  );
                                  if (!noPaper.length) return [];
                                  return [
                                    `⚠ ${noPaper.length} vehicle(s) still missing papers (RC / Insurance / PUC) — bookings stay blocked until they are added in Fleet → vehicle → Legal status`,
                                  ];
                                })(),
                              ],
                            },
                            {
                              title: 'Rental models & services',
                              icon: KeyRound,
                              step: 3,
                              lines: form.rentalModels.length
                                ? form.rentalModels.map((code) => {
                                    const option = RENTAL_MODEL_OPTIONS.find((item) => item.code === code);
                                    const entry = findOfferingEntry(form.offerings, code);
                                    const vehicles = entry?.assetClasses.length
                                      ? entry.assetClasses.map((assetClass) => assetClassLabel(assetClass)).join(', ')
                                      : 'no vehicle types';
                                    const trips = entry?.tripTypes.length
                                      ? entry.tripTypes.map((tripType) => tripTypeLabel(tripType)).join(', ')
                                      : 'no trip types';
                                    return `${option?.label || code} — ${vehicles} · ${trips}`;
                                  }).concat(
                                    form.rentalModels.includes('monthlySubscription')
                                      ? ['Monthly subscription plans are fulfilled by CaaS plans — open Subscriptions → Subscription Plans after setup.']
                                      : [],
                                  )
                                : ['No rental models selected'],
                            },
                            {
                              title: 'Packages',
                              icon: Package,
                              step: 4,
                              lines: form.packages.length
                                ? form.packages.map((pkg) => `${pkg.name || 'Untitled'} — ₹${Number(pkg.basePrice || 0).toLocaleString()} · ${pkg.hours}H / ${pkg.km}KM`)
                                : ['No packages yet'],
                            },
                            {
                              title: 'Timings & costs',
                              icon: Clock3,
                              step: 5,
                              lines: [
                                `Min ${form.pricing.minRentalHours || 0}h · Max ${form.pricing.maxRentalDays || 0} days`,
                                `Deposit ₹${Number(form.pricing.securityDeposit || 0).toLocaleString()} · Extra KM ₹${form.pricing.extraKmRate || 0} · Late fee ₹${form.pricing.lateFee || 0}`,
                                `Fuel: ${form.pricing.fuelPolicy} · ${form.pricing.gstEnabled ? `GST ${form.pricing.taxRate || 0}%` : 'GST off'}`,
                                form.pricing.acceptedPaymentMethods.length ? `Payments: ${form.pricing.acceptedPaymentMethods.join(', ')}` : '',
                              ].filter(Boolean),
                            },
                            {
                              title: 'Team',
                              icon: Users,
                              step: 6,
                              lines: form.team.filter((m) => m.name.trim() || m.email.trim()).length
                                ? form.team.filter((m) => m.email.trim()).map((m) => `${m.name} — ${TEAM_ROLE_OPTIONS.find((role) => role.value === m.role)?.label || m.role} (${m.email})`)
                                : ['No team invites — you can add them later'],
                            },
                          ].map((section) => {
                            const IconComponent = section.icon;
                            return (
                              <div key={section.title} className="rounded-2xl border border-line bg-surface-soft p-4">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 text-sm font-bold text-ink">
                                    <IconComponent className="h-4 w-4 text-brand-700" /> {section.title}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setError(null);
                                      setStep(section.step);
                                    }}
                                    className="text-xs font-semibold text-brand-700 hover:underline"
                                  >
                                    Edit
                                  </button>
                                </div>
                                <ul className="mt-2 space-y-1 text-xs leading-relaxed text-ink-soft">
                                  {section.lines.map((line, index) => (
                                    <li key={index}>{line}</li>
                                  ))}
                                </ul>
                              </div>
                            );
                          })}
                        </div>
                        <div className="rounded-2xl border border-indigo-100 bg-indigo-50/70 p-3.5 text-xs text-indigo-900">
                          <span className="font-bold">What happens next:</span> we save everything, prepare your workspace
                          with a short 10-second setup animation, then open your dashboard and walk you through a quick
                          guided tour. This first-time setup only appears once.
                        </div>
                      </div>
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>

              <div className="flex flex-col gap-3 border-t border-line bg-surface-soft/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
                <div className="min-h-[1.25rem] flex-1 text-xs font-semibold text-rose-600" role="alert">
                  {error}
                </div>
                <div className="flex items-center justify-end gap-2">
                  <Button variant="secondary" onClick={handleBack} disabled={step === 1 || nextDisabled}>
                    <ArrowLeft className="h-4 w-4" /> Back
                  </Button>
                  {step < 7 ? (
                    <Button onClick={handleNext} disabled={nextDisabled}>
                      Continue <ArrowRight className="h-4 w-4" />
                    </Button>
                  ) : (
                    <Button onClick={handleNext} loading={submitting} disabled={nextDisabled}>
                      <Rocket className="h-4 w-4" /> {submitting ? 'Finishing setup…' : 'Finish setup'}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
