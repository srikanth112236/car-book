import { useState } from 'react';
import { useCan } from '@/app/permissions';
import { useCompanySettings, useSaveSettings } from '@/features/settings/hooks/useSettings';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Tabs } from '@/shared/components/ui/Tabs';
import { FileUpload } from '@/shared/components/ui/FileUpload';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { isSafeImageUrl } from '@/shared/utils/safe-url';
import { useBranchStore } from '@/app/branch-store';
import {
  LeadScoringSettingsTab,
  DEFAULT_LEAD_SCORING_CONFIG,
  type LeadScoringConfig,
} from '@/features/settings/components/LeadScoringSettingsTab';

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function num(v: unknown): string {
  return typeof v === 'number' ? String(v) : '';
}

function Field({ id, label, value, onChange, placeholder }: { id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div>
      <label htmlFor={id} className="field-label">{label}</label>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

const DEFAULT_SETTINGS = {
  companyName: 'VedaSynk Chauffeured Car Rental Services',
  contactPhone: '+91 98765 43210',
  contactEmail: 'support@vedasynk.com',
  address: 'Main Corporate Hub, Financial District, Nanakramguda, Hyderabad, TG - 500032',
  taxId: '36AAAAA0000A1Z5',
  currency: 'INR',
  displayCurrency: 'INR',
  locale: 'en-IN',
  timezone: 'Asia/Kolkata',
};

export function CompanySettingsPage() {
  const can = useCan();
  const { activeBranchName } = useBranchStore();
  const { data, isLoading } = useCompanySettings();
  const { mutate: save, isPending } = useSaveSettings();

  if (!can('settings.manage')) return <AccessDenied permission="settings.manage" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;

  const settingsData = data && Object.keys(data).length > 0 ? data : DEFAULT_SETTINGS;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Company Settings"
        description={`Profile, billing defaults and integrations — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            <span className="text-xs text-slate-500">Each section saves together seamlessly.</span>
          </div>
        }
      />
      <Card className="p-6">
        <SettingsFormInner data={settingsData} save={(patch) => save(patch)} saving={isPending} />
      </Card>
      <Card className="p-6">
        <FleetProfileCard
          settings={settingsData as any}
          save={(patch) => save(patch as any)}
          saving={isPending}
        />
      </Card>
    </div>
  );
}

const FLEET_CLASSES = [
  ['car', 'Cars / SUVs'],
  ['bike', 'Bikes / Scooters'],
  ['threeWheeler', 'Autos'],
  ['tempo', 'Tempo / Traveller'],
  ['bus', 'Buses / Coaches'],
  ['truck', 'Trucks'],
  ['trailer', 'Trailers'],
  ['jcb', 'JCB / Excavators'],
  ['crane', 'Cranes'],
  ['equipment', 'Other equipment'],
] as const;

function FleetProfileCard({
  settings,
  save,
  saving,
}: {
  settings: { enabledAssetClasses?: string[] };
  save: (patch: Record<string, unknown>) => void;
  saving: boolean;
}) {
  const [selected, setSelected] = useState<string[]>(() => settings.enabledAssetClasses ?? []);
  const toggle = (code: string) => {
    setSelected((current) =>
      current.includes(code) ? current.filter((item) => item !== code) : [...current, code],
    );
  };
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-bold text-ink">Fleet profile</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Choose the vehicle classes this business runs. Empty means all classes; selecting classes hides the rest from
          fleet, booking, compliance and inspection screens.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {FLEET_CLASSES.map(([code, label]) => {
          const active = selected.includes(code);
          return (
            <button
              key={code}
              type="button"
              onClick={() => toggle(code)}
              className={
                active
                  ? 'rounded-full bg-brand-600 px-3 py-1.5 text-xs font-bold text-white'
                  : 'rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink-soft'
              }
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-ink-mute">
          {selected.length ? `${selected.length} class(es) enabled` : 'No restriction — every class is visible'}
        </p>
        <Button loading={saving} onClick={() => save({ enabledAssetClasses: selected })}>
          Save fleet profile
        </Button>
      </div>
    </div>
  );
}

function SettingsFormInner({
  data,
  save,
  saving,
}: {
  data: Record<string, unknown>;
  save: (patch: Record<string, unknown>) => void;
  saving: boolean;
}) {
  const [form, setForm] = useState<Record<string, string>>({
    companyName: str(data.companyName) || DEFAULT_SETTINGS.companyName,
    logoUrl: str(data.logoUrl),
    address: str(data.address) || DEFAULT_SETTINGS.address,
    contactEmail: str(data.contactEmail) || DEFAULT_SETTINGS.contactEmail,
    contactPhone: str(data.contactPhone) || DEFAULT_SETTINGS.contactPhone,
    taxId: str(data.taxId) || DEFAULT_SETTINGS.taxId,
    taxRate: num(data.taxRate) || '18',
    doorstepFee: data.doorstepFee !== undefined && data.doorstepFee !== null ? num(data.doorstepFee) : '499',
    currency: str(data.currency) || 'INR',
    displayCurrency: str(data.displayCurrency) || str(data.currency) || 'INR',
    locale: str(data.locale) || 'en-IN',
    timezone: str(data.timezone) || 'Asia/Kolkata',
    turnaroundMinutes: num((data.bookingRules as Record<string, unknown> | undefined)?.turnaroundMinutes) || '0',
    googleReviewUrl: str((data.integrations as Record<string, unknown> | undefined)?.googleReviewUrl),
    smtpHost: str((data.integrations as Record<string, unknown> | undefined)?.smtpHost),
    approvalSelfApproval: str((data.approvals as Record<string, unknown> | undefined)?.selfApproval) || 'owner',
    handoverSlaHours: num((data.approvals as Record<string, unknown> | undefined)?.handoverSlaHours) || '12',
    refundSlaHours: num((data.approvals as Record<string, unknown> | undefined)?.refundSlaHours) || '24',
    creditNoteSlaHours: num((data.approvals as Record<string, unknown> | undefined)?.creditNoteSlaHours) || '24',
    expenseSlaHours: num((data.approvals as Record<string, unknown> | undefined)?.expenseSlaHours) || '24',
    damageSlaHours: num((data.approvals as Record<string, unknown> | undefined)?.damageSlaHours) || '24',
  });

  const initialScoring = (data.leadScoringRules as Partial<LeadScoringConfig> | undefined) || {};
  const [scoringRules, setScoringRules] = useState<LeadScoringConfig>({
    ...DEFAULT_LEAD_SCORING_CONFIG,
    ...initialScoring,
  });

  const set = (k: string) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const [formError, setFormError] = useState<string | null>(null);

  // Phase 5 harden: URL validation, currency enum INR/USD, taxRate 0–28.
  const validate = (): string | null => {
    if (form.logoUrl) {
      try {
        const u = new URL(form.logoUrl);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Logo URL must use http(s).';
      } catch {
        // Allow relative /uploads/... paths issued by the backend.
        if (!form.logoUrl.startsWith('/uploads/')) return 'Logo URL must be a valid http(s) URL or /uploads/ path.';
      }
    }
    if (form.currency && !['INR', 'USD'].includes(form.currency.trim().toUpperCase())) {
      return 'Settlement currency must be INR or USD.';
    }
    if (
      form.displayCurrency &&
      !['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD'].includes(
        form.displayCurrency.trim().toUpperCase(),
      )
    ) {
      return 'Display currency is not supported.';
    }
    if (form.locale && !['en-IN', 'en-US', 'en-GB', 'hi-IN'].includes(form.locale)) {
      return 'Language is not supported.';
    }
    if (form.taxRate) {
      const t = Number(form.taxRate);
      if (!Number.isFinite(t) || t < 0 || t > 28) return 'Tax rate must be between 0 and 28.';
    }
    if (form.turnaroundMinutes) {
      const t = Number(form.turnaroundMinutes);
      if (!Number.isFinite(t) || t < 0 || t > 240) return 'Turnaround buffer must be between 0 and 240 minutes.';
    }
    if (form.doorstepFee) {
      const fee = Number(form.doorstepFee);
      if (!Number.isFinite(fee) || fee < 0 || fee > 5000) return 'Doorstep fee must be between 0 and 5,000.';
    }
    if (form.googleReviewUrl) {
      try {
        const u = new URL(form.googleReviewUrl);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Google review URL must use http(s).';
      } catch {
        return 'Google review URL must be a valid http(s) URL.';
      }
    }
    if (form.contactEmail && !/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(form.contactEmail)) {
      return 'Contact email is invalid.';
    }
    return null;
  };

  const submit = () => {
    const err = validate();
    setFormError(err);
    if (err) return;
    save({
      companyName: form.companyName || undefined,
      logoUrl: form.logoUrl || undefined,
      address: form.address || undefined,
      contactEmail: form.contactEmail || undefined,
      contactPhone: form.contactPhone || undefined,
      taxId: form.taxId || undefined,
      taxRate: form.taxRate ? Number(form.taxRate) : undefined,
      doorstepFee: form.doorstepFee ? Number(form.doorstepFee) : 499,
      currency: form.currency || undefined,
      displayCurrency: form.displayCurrency || undefined,
      locale: form.locale || undefined,
      timezone: form.timezone || undefined,
      bookingRules: {
        ...((data.bookingRules as Record<string, unknown>) ?? {}),
        turnaroundMinutes: form.turnaroundMinutes ? Number(form.turnaroundMinutes) : 0,
      },
      integrations: {
        ...((data.integrations as Record<string, unknown>) ?? {}),
        googleReviewUrl: form.googleReviewUrl || undefined,
        smtpHost: form.smtpHost || undefined,
      },
      approvals: {
        ...((data.approvals as Record<string, unknown>) ?? {}),
        selfApproval: form.approvalSelfApproval || 'owner',
        handoverSlaHours: Number(form.handoverSlaHours) || 12,
        refundSlaHours: Number(form.refundSlaHours) || 24,
        creditNoteSlaHours: Number(form.creditNoteSlaHours) || 24,
        expenseSlaHours: Number(form.expenseSlaHours) || 24,
        damageSlaHours: Number(form.damageSlaHours) || 24,
      },
      leadScoringRules: scoringRules,
    });
  };

  return (
    <div className="space-y-4">
      {formError && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{formError}</div>
      )}
      <SettingsFormFields
        form={form}
        set={set}
        scoringRules={scoringRules}
        setScoringRules={setScoringRules}
      />
      <div className="flex justify-end pt-4 border-t border-slate-100">
        <Button onClick={submit} loading={saving} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold">
          Save Settings ✓
        </Button>
      </div>
    </div>
  );
}

function SettingsFormFields({
  form,
  set,
  scoringRules,
  setScoringRules,
}: {
  form: Record<string, string>;
  set: (k: string) => (v: string) => void;
  scoringRules: LeadScoringConfig;
  setScoringRules: React.Dispatch<React.SetStateAction<LeadScoringConfig>>;
}) {
  return (
    <Tabs
      defaultTab="company"
      tabs={[
        {
          id: 'company',
          label: 'Company Profile',
          content: (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field id="st-name" label="Company name" value={form.companyName} onChange={set('companyName')} />
              <Field id="st-phone" label="Contact phone (+91)" value={form.contactPhone} onChange={set('contactPhone')} />
              <Field id="st-email" label="Contact email" value={form.contactEmail} onChange={set('contactEmail')} />
              <Field id="st-taxid" label="Tax ID / GSTIN" value={form.taxId} onChange={set('taxId')} />
              <div className="sm:col-span-2">
                <label htmlFor="st-addr" className="field-label">Address</label>
                <Textarea id="st-addr" value={form.address} onChange={(e) => set('address')(e.target.value)} />
              </div>
              <div className="sm:col-span-2">
                <span className="field-label">Company logo (prints on invoices)</span>
                {form.logoUrl && isSafeImageUrl(form.logoUrl) ? (
                  <div className="flex items-center gap-3">
                    <img src={form.logoUrl} alt="Company logo" className="h-14 w-14 rounded-lg border border-line bg-white object-contain p-1" />
                    <Button variant="ghost" size="sm" onClick={() => set('logoUrl')('')}>
                      Remove
                    </Button>
                  </div>
                ) : (
                  <FileUpload label="Drop logo or click to browse (PNG/JPG/WebP)" onUploaded={(f) => set('logoUrl')(f.url)} />
                )}
              </div>
            </div>
          ),
        },
        {
          id: 'billing',
          label: 'Billing Defaults',
          content: (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field id="st-cur" label="Settlement currency (ledger/payments)" value={form.currency} onChange={set('currency')} />
              <Field id="st-tax" label="Default tax % (e.g. 18)" value={form.taxRate} onChange={set('taxRate')} />
              <Field id="st-tz" label="Timezone" value={form.timezone} onChange={set('timezone')} />
              <div>
                <label htmlFor="st-display-cur" className="field-label">Default display currency</label>
                <select
                  id="st-display-cur"
                  className="input h-11 w-full"
                  value={form.displayCurrency}
                  onChange={(e) => set('displayCurrency')(e.target.value)}
                >
                  {['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD'].map((code) => (
                    <option key={code} value={code}>{code}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="st-locale" className="field-label">Default language</label>
                <select
                  id="st-locale"
                  className="input h-11 w-full"
                  value={form.locale}
                  onChange={(e) => set('locale')(e.target.value)}
                >
                  <option value="en-IN">English (India)</option>
                  <option value="en-US">English (US)</option>
                  <option value="en-GB">English (UK)</option>
                  <option value="hi-IN">हिन्दी</option>
                </select>
              </div>
              <Field
                id="st-turnaround"
                label="Vehicle turnaround buffer (minutes)"
                value={form.turnaroundMinutes}
                onChange={set('turnaroundMinutes')}
              />
              <Field
                id="st-doorstep"
                label="Doorstep delivery fee (₹)"
                value={form.doorstepFee}
                onChange={set('doorstepFee')}
              />
              <p className="text-xs text-ink-mute sm:col-span-3">
                Display currency is indicative FX only and is managed from the platform FX console. Ledger entries,
                invoices and online payments always use the settlement currency; online charging is INR-only.
                Applied between bookings for the same vehicle: 30 minutes means a car returning at 10:00 is blocked
                until 10:30. Availability blocks always take precedence.
              </p>
            </div>
          ),
        },
        {
          id: 'approvals',
          label: 'Approvals',
          content: (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="st-approval-self" className="field-label">
                    Owner self-approval
                  </label>
                  <select
                    id="st-approval-self"
                    value={form.approvalSelfApproval}
                    onChange={(e) => set('approvalSelfApproval')(e.target.value)}
                    className="h-10 w-full rounded-md border border-line bg-surface px-3 text-sm"
                  >
                    <option value="owner">Allowed with a written reason</option>
                    <option value="never">Never allowed</option>
                  </select>
                  <p className="mt-1 text-[11px] text-ink-mute">
                    Applies to handovers, customer documents and expenses. Refunds and credit notes always require a
                    second person.
                  </p>
                </div>
                <div className="rounded-lg border border-line bg-brand-50/40 p-3 text-xs text-ink-soft">
                  Approval decisions are recorded against your user. Requiring a reason creates a permanent explanation
                  in the audit history.
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field id="st-sla-handover" label="Handover / documents SLA (hours)" value={form.handoverSlaHours} onChange={set('handoverSlaHours')} />
                <Field id="st-sla-refund" label="Refund SLA (hours)" value={form.refundSlaHours} onChange={set('refundSlaHours')} />
                <Field id="st-sla-credit" label="Credit note SLA (hours)" value={form.creditNoteSlaHours} onChange={set('creditNoteSlaHours')} />
                <Field id="st-sla-expense" label="Expense SLA (hours)" value={form.expenseSlaHours} onChange={set('expenseSlaHours')} />
                <Field id="st-sla-damage" label="Damage claim SLA (hours)" value={form.damageSlaHours} onChange={set('damageSlaHours')} />
              </div>
              <p className="text-xs text-ink-mute">
                Requests older than their SLA appear as overdue in the approvals inbox.
              </p>
            </div>
          ),
        },
        {
          id: 'scoring',
          label: 'Lead Scoring Parameters',
          content: (
            <LeadScoringSettingsTab
              config={scoringRules}
              onChange={(patch) => setScoringRules((prev) => ({ ...prev, ...patch }))}
              onReset={() => setScoringRules(DEFAULT_LEAD_SCORING_CONFIG)}
            />
          ),
        },
        {
          id: 'integrations',
          label: 'Integrations',
          content: (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field id="st-review" label="Google review URL (customer portal CTA)" value={form.googleReviewUrl} onChange={set('googleReviewUrl')} placeholder="https://…" />
              <Field id="st-smtp" label="SMTP host (enables email channel)" value={form.smtpHost} onChange={set('smtpHost')} placeholder="smtp.example.com" />
            </div>
          ),
        },
      ]}
    />
  );
}
