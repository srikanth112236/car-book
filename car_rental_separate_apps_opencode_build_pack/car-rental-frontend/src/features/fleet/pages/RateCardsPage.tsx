import { useEffect, useState } from 'react';
import type { ComponentProps } from 'react';
import { FleetPageHeader } from '@/features/fleet/components/FleetHelp';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Modal } from '@/shared/components/ui/Modal';
import { Badge } from '@/shared/components/ui/Badge';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useToast } from '@/shared/components/feedback/Toast';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { api } from '@/lib/api-client';
import { useServiceOfferings } from '@/features/catalog/hooks/useServiceOfferings';
import {
  changeRateRuleRentalModel,
  rateRuleRentalModelOptions,
  rateRuleScopeLabel,
  rateRuleSummary,
  rateRuleTripTypeOptions,
} from '@/features/catalog/rate-rule';

const UNITS = ['hour', 'day', 'week', 'month', 'km', 'ton', 'lift', 'trip'];
const CLASSES = [
  ['car', 'Car'], ['bike', 'Bike'], ['threeWheeler', '3W'], ['tempo', 'Tempo'],
  ['bus', 'Bus'], ['truck', 'Truck'], ['trailer', 'Trailer'], ['jcb', 'JCB'],
  ['crane', 'Crane'], ['equipment', 'Equipment'],
];
const UNIT_LABELS: Record<string, string> = {
  hour: 'per hour',
  day: 'per day',
  week: 'per week',
  month: 'per month',
  km: 'per kilometre',
  ton: 'per tonne',
  lift: 'per lift',
  trip: 'per trip',
};
const classLabel = (value?: string) => CLASSES.find(([code]) => code === value)?.[1] ?? 'All vehicles';

interface Rule {
  unit: string;
  /** Optional catalogue targeting: canonical rental model code, '' = any model. */
  rentalModel: string;
  /** Optional catalogue targeting: canonical trip type code, '' = any trip type. */
  tripType: string;
  baseRate: string;
  minUnits: string;
  includedUnits: string;
  extraKmRate: string;
  extraHourRate: string;
  driverBatta: string;
  nightHalt: string;
  mobilisation: string;
  permitFee: string;
}

const EMPTY_RULE: Rule = {
  unit: 'day',
  rentalModel: '',
  tripType: '',
  baseRate: '',
  minUnits: '',
  includedUnits: '',
  extraKmRate: '',
  extraHourRate: '',
  driverBatta: '',
  nightHalt: '',
  mobilisation: '',
  permitFee: '',
};

function rulesPayload(rules: Rule[]) {
  return rules
    .filter((r) => r.unit)
    .map((r) => ({
      unit: r.unit,
      ...(r.rentalModel ? { rentalModel: r.rentalModel } : {}),
      ...(r.tripType ? { tripType: r.tripType } : {}),
      baseRate: Number(r.baseRate) || 0,
      minUnits: Number(r.minUnits) || 0,
      includedUnits: Number(r.includedUnits) || 0,
      extraKmRate: Number(r.extraKmRate) || 0,
      extraHourRate: Number(r.extraHourRate) || 0,
      driverBatta: Number(r.driverBatta) || 0,
      nightHalt: Number(r.nightHalt) || 0,
      mobilisation: Number(r.mobilisation) || 0,
      permitFee: Number(r.permitFee) || 0,
    }));
}

function LabeledInput({ label, ...props }: { label: string } & ComponentProps<typeof Input>) {
  return (
    <div>
      <label className="field-label">{label}</label>
      <Input {...props} />
    </div>
  );
}

function LabeledSelect({ label, ...props }: { label: string } & ComponentProps<typeof Select>) {
  return (
    <div>
      <label className="field-label">{label}</label>
      <Select {...props} />
    </div>
  );
}

export function RateCardsPage() {
  const can = useCan();
  const toast = useToast();
  const { activeBranchId } = useBranchStore();
  const { data: catalogue } = useServiceOfferings();
  const offerings = catalogue?.offerings ?? [];
  const rateModelOptions = rateRuleRentalModelOptions(offerings);
  const [cards, setCards] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ loading: boolean; data: any | null; error: string | null }>({
    loading: false,
    data: null,
    error: null,
  });
  const [form, setForm] = useState({
    name: '',
    assetClass: 'car',
    taxInclusive: false,
    active: true,
    rules: [{ ...EMPTY_RULE }] as Rule[],
  });

  const clearPreview = () => {
    setPreview((prev) => (prev.data || prev.error || prev.loading ? { loading: false, data: null, error: null } : prev));
  };

  const updateRule = (index: number, patch: Partial<Rule>) => {
    const rules = form.rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule));
    setForm({ ...form, rules });
    clearPreview();
  };

  const runPreview = async () => {
    const rules = rulesPayload(form.rules);
    if (!rules.length) {
      toast('Add at least one rate rule to preview', 'danger');
      return;
    }
    setPreview({ loading: true, data: null, error: null });
    try {
      const data = await api<any>('/rate-cards/preview', {
        method: 'POST',
        body: {
          assetClass: form.assetClass,
          branchId: activeBranchId && activeBranchId !== 'all' ? activeBranchId : undefined,
          rules,
        },
      });
      setPreview({ loading: false, data, error: null });
    } catch (e: any) {
      setPreview({ loading: false, data: null, error: e?.message || 'Could not preview rule matches' });
    }
  };

  const load = async () => {
    setLoading(true);
    try {
      const q = activeBranchId && activeBranchId !== 'all' ? `?branchId=${encodeURIComponent(activeBranchId)}` : '';
      const rows = await api<any[]>(`/rate-cards${q}`);
      setCards(rows ?? []);
    } catch {
      setCards([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [activeBranchId]);

  if (!can('quotes.view')) return <AccessDenied permission="quotes.view" />;

  const openCreate = () => {
    setEditing(null);
    setPreview({ loading: false, data: null, error: null });
    setForm({ name: '', assetClass: 'car', taxInclusive: false, active: true, rules: [{ ...EMPTY_RULE }] });
    setOpen(true);
  };

  const openEdit = (card: any) => {
    setEditing(card);
    setPreview({ loading: false, data: null, error: null });
    setForm({
      name: card.name,
      assetClass: card.assetClass,
      taxInclusive: Boolean(card.taxInclusive),
      active: card.active !== false,
      rules: (card.rules ?? []).map((r: any) => ({
        unit: r.unit,
        rentalModel: r.rentalModel ?? '',
        tripType: r.tripType ?? '',
        baseRate: String(r.baseRate ?? ''),
        minUnits: String(r.minUnits ?? ''),
        includedUnits: String(r.includedUnits ?? ''),
        extraKmRate: String(r.extraKmRate ?? ''),
        extraHourRate: String(r.extraHourRate ?? ''),
        driverBatta: String(r.driverBatta ?? ''),
        nightHalt: String(r.nightHalt ?? ''),
        mobilisation: String(r.mobilisation ?? ''),
        permitFee: String(r.permitFee ?? ''),
      })),
    });
    setOpen(true);
  };

  const save = async () => {
    if (!form.name.trim()) {
      toast('Rate card name is required', 'danger');
      return;
    }
    const rules = rulesPayload(form.rules);
    if (!rules.length) {
      toast('Add at least one rate rule', 'danger');
      return;
    }
    setBusy(true);
    try {
      const body = {
        name: form.name.trim(),
        assetClass: form.assetClass,
        taxInclusive: form.taxInclusive,
        active: form.active,
        branchId: activeBranchId && activeBranchId !== 'all' ? activeBranchId : undefined,
        rules,
      };
      if (editing) {
        await api(`/rate-cards/${editing._id}`, { method: 'PATCH', body });
      } else {
        await api('/rate-cards', { method: 'POST', body });
      }
      setOpen(false);
      await load();
      toast('Rate card saved', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not save rate card', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (card: any) => {
    if (!window.confirm(`Delete rate card "${card.name}"?`)) return;
    try {
      await api(`/rate-cards/${card._id}`, { method: 'DELETE' });
      await load();
      toast('Rate card deleted', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not delete rate card', 'danger');
    }
  };

  return (
    <div className="space-y-5">
      <FleetPageHeader
        title="Rate cards"
        description="Your prices for each kind of vehicle, for the branch you picked. Quotes and bookings use these prices."
        help={{
          title: 'Rate cards — how pricing works',
          intro:
            'A rate card holds the price lines you use when quoting a vehicle. You can have different cards for different branches and vehicle classes.',
          sections: [
            {
              heading: 'Charged by',
              body: 'Each line says what the price is for: per hour, per day, per kilometre, per tonne, per lift or per trip.',
            },
            {
              heading: 'Driver allowance and night halt',
              body: 'Money paid to the driver for a trip, and for staying overnight away from the branch. Leave blank if you do not charge it.',
            },
            {
              heading: 'Mobilisation and permits',
              body: 'Mobilisation is the cost of moving equipment to a site. Permit fees are government charges for a route or state.',
            },
            {
              heading: 'GST-inclusive',
              body: 'Tick this when the prices you type already include GST. Leave it clear when GST should be added on the invoice.',
            },
            {
              heading: 'Rental model & trip type targeting',
              body: 'Leave the targeting fields on “Any” for a rule that applies to every service. Pick a rental model and/or trip type to make a rule apply only to that combination — for example a Wedding & events rate that never prices a daily self-drive trip.',
            },
            {
              heading: 'Preview matches',
              body: 'Before saving, “Preview matches” shows which packages and bookings the rules would apply to. It is a dry run and never changes anything.',
            },
          ],
        }}
        actions={can('settings.manage') ? <Button onClick={openCreate}>New rate card</Button> : undefined}
      />

      {loading ? (
        <Card><p className="text-sm text-ink-mute">Loading rate cards…</p></Card>
      ) : cards.length === 0 ? (
        <Card>
          <p className="text-sm text-ink-mute">No rate cards yet. Add one so quotes and bookings know what to charge.</p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {cards.map((card) => (
            <Card key={card._id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle>{card.name}</CardTitle>
                  <p className="mt-1 text-xs text-ink-mute">
                    {classLabel(card.assetClass)} · {card.branchId ? 'this branch only' : 'all branches'}
                    {card.taxInclusive ? ' · prices include GST' : ' · GST added on the invoice'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={card.active === false ? 'danger' : 'ok'}>{card.active === false ? 'Inactive' : 'Active'}</Badge>
                  {can('settings.manage') && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => openEdit(card)}>Edit</Button>
                      <Button size="sm" variant="secondary" onClick={() => void remove(card)}>Delete</Button>
                    </>
                  )}
                </div>
              </div>
              <div className="mt-3 space-y-2">
                {(card.rules ?? []).map((r: any, i: number) => (
                  <div key={i} className="rounded-lg border border-line bg-slate-50 px-3 py-2 text-xs" data-testid="rate-rule-row">
                    <span
                      className="mr-2 inline-block rounded bg-white px-1.5 py-0.5 font-semibold text-brand-700 ring-1 ring-line"
                      data-testid="rate-rule-scope"
                    >
                      {rateRuleScopeLabel(r, offerings)}
                    </span>
                    <span className="font-bold uppercase tracking-wide text-slate-700">{UNIT_LABELS[r.unit] ?? `per ${r.unit}`}</span>
                    <span className="ml-2 text-slate-600">₹{Number(r.baseRate || 0).toLocaleString('en-IN')}</span>
                    {Number(r.minUnits) > 0 && <span className="ml-2 text-slate-500">minimum {r.minUnits}</span>}
                    {Number(r.extraKmRate) > 0 && <span className="ml-2 text-slate-500">extra ₹{r.extraKmRate}/km</span>}
                    {Number(r.driverBatta) > 0 && <span className="ml-2 text-slate-500">driver allowance ₹{r.driverBatta}</span>}
                    {Number(r.nightHalt) > 0 && <span className="ml-2 text-slate-500">night halt ₹{r.nightHalt}</span>}
                    {Number(r.mobilisation) > 0 && <span className="ml-2 text-slate-500">mobilisation ₹{r.mobilisation}</span>}
                    {Number(r.permitFee) > 0 && <span className="ml-2 text-slate-500">permit ₹{r.permitFee}</span>}
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={open}
        onClose={() => {
          setOpen(false);
          clearPreview();
        }}
        title={editing ? 'Edit rate card' : 'New rate card'}
      >
        <div className="space-y-3">
          <LabeledInput
            label="Name"
            id="rc-name"
            placeholder="e.g. Hyderabad bus — contract"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <LabeledSelect
            label="For which vehicles"
            id="rc-asset-class"
            value={form.assetClass}
            onChange={(v) => {
              setForm({ ...form, assetClass: v });
              clearPreview();
            }}
            options={CLASSES.map(([value, label]) => ({ value, label }))}
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.taxInclusive}
              onChange={(e) => setForm({ ...form, taxInclusive: e.target.checked })}
            />
            Rates are GST-inclusive
          </label>

          <div className="space-y-3">
            {form.rules.map((rule, index) => (
              <div key={index} className="rounded-xl border border-line p-3" data-testid={`rate-rule-editor-${index}`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Price line {index + 1}</span>
                  {form.rules.length > 1 && (
                    <button
                      type="button"
                      className="text-xs font-semibold text-red-600"
                      onClick={() => {
                        setForm({ ...form, rules: form.rules.filter((_, i) => i !== index) });
                        clearPreview();
                      }}
                    >
                      Remove
                    </button>
                  )}
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <LabeledSelect
                    label="Charged by"
                    id={`rc-rule-${index}-unit`}
                    value={rule.unit}
                    onChange={(v) => updateRule(index, { unit: v })}
                    options={UNITS.map((u) => ({ value: u, label: u }))}
                  />
                  <LabeledInput
                    label="Base rate (₹)"
                    id={`rc-rule-${index}-base`}
                    type="number"
                    value={rule.baseRate}
                    onChange={(e) => updateRule(index, { baseRate: e.target.value })}
                  />
                  <LabeledSelect
                    label="Rental model (optional)"
                    id={`rc-rule-${index}-model`}
                    value={rule.rentalModel}
                    onChange={(v) => updateRule(index, changeRateRuleRentalModel(rule, v, offerings))}
                    options={rateModelOptions}
                    placeholder=""
                  />
                  <LabeledSelect
                    label="Trip type (optional)"
                    id={`rc-rule-${index}-trip`}
                    value={rule.tripType}
                    onChange={(v) => updateRule(index, { tripType: v })}
                    options={rateRuleTripTypeOptions(rule.rentalModel, offerings)}
                    placeholder=""
                  />
                  <LabeledInput
                    label="Minimum charge (units)"
                    id={`rc-rule-${index}-min`}
                    type="number"
                    value={rule.minUnits}
                    onChange={(e) => updateRule(index, { minUnits: e.target.value })}
                  />
                  <LabeledInput
                    label="Units included in the price"
                    id={`rc-rule-${index}-included`}
                    type="number"
                    value={rule.includedUnits}
                    onChange={(e) => updateRule(index, { includedUnits: e.target.value })}
                  />
                  <LabeledInput
                    label="Extra charge per km"
                    id={`rc-rule-${index}-xkm`}
                    type="number"
                    value={rule.extraKmRate}
                    onChange={(e) => updateRule(index, { extraKmRate: e.target.value })}
                  />
                  <LabeledInput
                    label="Driver allowance (₹)"
                    id={`rc-rule-${index}-driver`}
                    type="number"
                    value={rule.driverBatta}
                    onChange={(e) => updateRule(index, { driverBatta: e.target.value })}
                  />
                  <LabeledInput
                    label="Night stay allowance (₹)"
                    id={`rc-rule-${index}-night`}
                    type="number"
                    value={rule.nightHalt}
                    onChange={(e) => updateRule(index, { nightHalt: e.target.value })}
                  />
                  <LabeledInput
                    label="Moving equipment to site (₹)"
                    id={`rc-rule-${index}-mob`}
                    type="number"
                    value={rule.mobilisation}
                    onChange={(e) => updateRule(index, { mobilisation: e.target.value })}
                  />
                  <LabeledInput
                    label="Permit fees (₹)"
                    id={`rc-rule-${index}-permit`}
                    type="number"
                    value={rule.permitFee}
                    onChange={(e) => updateRule(index, { permitFee: e.target.value })}
                  />
                </div>
                <p
                  data-testid={`rate-rule-summary-${index}`}
                  className="mt-2 rounded-md bg-brand-50 px-2.5 py-1.5 text-[11px] font-semibold text-brand-700"
                >
                  {rateRuleSummary(rule, offerings)}
                </p>
              </div>
            ))}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setForm({ ...form, rules: [...form.rules, { ...EMPTY_RULE }] });
                clearPreview();
              }}
            >
              Add rule
            </Button>
          </div>

          <div className="space-y-2 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold text-slate-800">Preview matches (dry run)</span>
                <p className="text-[11px] text-ink-mute">
                  Shows which packages and bookings these rules would apply to. Nothing is saved.
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                data-testid="rate-preview-btn"
                loading={preview.loading}
                onClick={() => void runPreview()}
              >
                Preview matches
              </Button>
            </div>
            {preview.error && (
              <p role="alert" className="rounded-md bg-rose-50 p-2 text-xs font-semibold text-rose-700">
                {preview.error}
              </p>
            )}
            {preview.data && (
              <div data-testid="rate-rule-preview" className="space-y-2 text-xs">
                <p className="font-bold text-slate-800">
                  {preview.data.counts?.packages ?? 0} package(s) · {preview.data.counts?.bookings ?? 0} booking(s) match
                </p>
                {(preview.data.packages?.length ?? 0) > 0 && (
                  <div>
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Packages</span>
                    <ul className="mt-1 space-y-1">
                      {preview.data.packages.map((p: any) => (
                        <li
                          key={p._id}
                          className="flex flex-wrap items-center gap-1.5 rounded-md border border-line px-2 py-1"
                          data-testid="rate-preview-package"
                        >
                          <span className="font-semibold text-slate-800">{p.name}</span>
                          {p.ruleIndexes.map((i: number) => (
                            <span
                              key={i}
                              className="rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700"
                            >
                              Rule {i + 1} · {rateRuleScopeLabel(form.rules[i] ?? {}, offerings)}
                            </span>
                          ))}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {(preview.data.bookings?.length ?? 0) > 0 && (
                  <div>
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Bookings</span>
                    <ul className="mt-1 space-y-1">
                      {preview.data.bookings.map((b: any) => (
                        <li
                          key={b._id}
                          className="flex flex-wrap items-center gap-1.5 rounded-md border border-line px-2 py-1"
                          data-testid="rate-preview-booking"
                        >
                          <span className="font-mono font-semibold text-slate-800">{b.bookingNumber}</span>
                          <span className="text-slate-500">{b.status}</span>
                          {b.ruleIndexes.map((i: number) => (
                            <span
                              key={i}
                              className="rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700"
                            >
                              Rule {i + 1} · {rateRuleScopeLabel(form.rules[i] ?? {}, offerings)}
                            </span>
                          ))}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {preview.data.counts?.packages === 0 && preview.data.counts?.bookings === 0 && (
                  <p className="text-ink-mute">No packages or bookings match these rules yet.</p>
                )}
              </div>
            )}
          </div>

          <Button loading={busy} onClick={() => void save()}>Save rate card</Button>
        </div>
      </Modal>
    </div>
  );
}
