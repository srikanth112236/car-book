import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import {
  DEFAULT_CUSTOMER_DISCOUNT_CONFIG,
  REWARD_METRIC_LABELS,
  REWARD_PERIOD_LABELS,
  REWARD_PROGRAM_STATUS_OPTIONS,
  REWARD_TYPE_LABELS,
  formatPaiseToRupees,
  newRewardAdminKey,
  rewardProgramAdminApi,
  superadminRewardProgramApi,
  validateRewardProgramInput,
  type RewardAudience,
  type RewardProgram,
  type RewardProgramInput,
  type RewardProgramStatus,
  type RewardRule,
  type RewardRuleInput,
} from '../api/reward-programs.api';
import { CommissionSlabPanel } from './CommissionSlabPanel';
import { RewardRuleDrawer } from './RewardRuleDrawer';
import { RewardSimulatorPanel } from './RewardSimulatorPanel';

type TabKey = 'captain' | 'slabs' | 'cashback' | 'schedule' | 'simulator';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'captain', label: 'Pilot rules' },
  { key: 'slabs', label: 'Commission slabs' },
  { key: 'cashback', label: 'Customer discounts' },
  { key: 'schedule', label: 'Budget & schedule' },
  { key: 'simulator', label: 'Simulator' },
];

function parseOrdinalInput(value: string): number[] {
  return String(value ?? '')
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => Number(part));
}

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

function ruleRewardText(rule: RewardRule): string {
  if (rule.rewardType === 'commission_free_day') {
    return `${rule.rewardDays ?? 1} free-day credit${(rule.rewardDays ?? 1) === 1 ? '' : 's'}`;
  }
  const amount = formatPaiseToRupees(rule.rewardValuePaise ?? 0);
  return rule.rewardType === 'cashback_paise' && rule.maxRides
    ? `${amount} across up to ${rule.maxRides} rides`
    : amount;
}

function toIsoLocal(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function RewardProgramEditor({
  program,
  scope = 'admin',
  onProgramUpdated,
}: {
  program: RewardProgram;
  scope?: 'admin' | 'superadmin';
  onProgramUpdated?: (program: RewardProgram) => void;
}) {
  const toast = useToast();
  const [tab, setTab] = useState<TabKey>('captain');
  const [rules, setRules] = useState<RewardRule[]>([]);
  const [rulesLoading, setRulesLoading] = useState(true);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerAudience, setDrawerAudience] = useState<RewardAudience>('captain');
  const [editingRule, setEditingRule] = useState<RewardRule | null>(null);
  const [savingRule, setSavingRule] = useState(false);
  const [ruleServerError, setRuleServerError] = useState<string | null>(null);

  const [status, setStatus] = useState<RewardProgramStatus>(program.status);
  const [effectiveFrom, setEffectiveFrom] = useState(() => toIsoLocal(program.effectiveFrom));
  const [effectiveTo, setEffectiveTo] = useState(() => toIsoLocal(program.effectiveTo));
  const [budgetCapRupees, setBudgetCapRupees] = useState(
    String((program.monthlyBudgetCapPaise ?? 0) / 100),
  );
  const [cashbackCapRupees, setCashbackCapRupees] = useState(
    String((program.monthlyCashbackBudgetCapPaise ?? 0) / 100),
  );
  const [creditExpiryDays, setCreditExpiryDays] = useState(
    String(program.creditExpiryDays ?? 90),
  );
  const [settleRemainderAtMonthEnd, setSettleRemainderAtMonthEnd] = useState(
    program.settleRemainderAtMonthEnd === true,
  );
  const [discountNoPassPct, setDiscountNoPassPct] = useState(() =>
    String((program.customerDiscountNoPassBps ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountNoPassBps) / 100),
  );
  const [discountPassPct, setDiscountPassPct] = useState(() =>
    String((program.customerDiscountPassBps ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountPassBps) / 100),
  );
  const [discountNoPassOrdinals, setDiscountNoPassOrdinals] = useState(() =>
    (program.customerDiscountNoPassRideOrdinals ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountNoPassRideOrdinals).join(', '),
  );
  const [discountPassAllRides, setDiscountPassAllRides] = useState(
    program.customerDiscountPassAllRides !== false,
  );
  const [discountNoPassPerRideCapRupees, setDiscountNoPassPerRideCapRupees] = useState(() =>
    String((program.customerDiscountNoPassPerRideCapPaise ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountNoPassPerRideCapPaise) / 100),
  );
  const [discountNoPassMonthlyCapRupees, setDiscountNoPassMonthlyCapRupees] = useState(() =>
    String((program.customerDiscountNoPassMonthlyCapPaise ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountNoPassMonthlyCapPaise) / 100),
  );
  const [discountPassPerRideCapRupees, setDiscountPassPerRideCapRupees] = useState(() =>
    String((program.customerDiscountPassPerRideCapPaise ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountPassPerRideCapPaise) / 100),
  );
  const [discountPassMonthlyCapRupees, setDiscountPassMonthlyCapRupees] = useState(() =>
    String((program.customerDiscountPassMonthlyCapPaise ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountPassMonthlyCapPaise) / 100),
  );
  const [parcelMinRupees, setParcelMinRupees] = useState(
    String((program.parcelMinValuePaise ?? 10000) / 100),
  );
  const [description, setDescription] = useState(program.description ?? '');
  const [active, setActive] = useState(program.active !== false);
  const [programErrors, setProgramErrors] = useState<Record<string, string>>({});
  const [savingProgram, setSavingProgram] = useState(false);

  useEffect(() => {
    setStatus(program.status);
    setEffectiveFrom(toIsoLocal(program.effectiveFrom));
    setEffectiveTo(toIsoLocal(program.effectiveTo));
    setBudgetCapRupees(String((program.monthlyBudgetCapPaise ?? 0) / 100));
    setCashbackCapRupees(String((program.monthlyCashbackBudgetCapPaise ?? 0) / 100));
    setCreditExpiryDays(String(program.creditExpiryDays ?? 90));
    setSettleRemainderAtMonthEnd(program.settleRemainderAtMonthEnd === true);
    setDiscountNoPassPct(
      String((program.customerDiscountNoPassBps ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountNoPassBps) / 100),
    );
    setDiscountPassPct(
      String((program.customerDiscountPassBps ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountPassBps) / 100),
    );
    setDiscountNoPassOrdinals(
      (program.customerDiscountNoPassRideOrdinals ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountNoPassRideOrdinals).join(', '),
    );
    setDiscountPassAllRides(program.customerDiscountPassAllRides !== false);
    setDiscountNoPassPerRideCapRupees(
      String((program.customerDiscountNoPassPerRideCapPaise ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountNoPassPerRideCapPaise) / 100),
    );
    setDiscountNoPassMonthlyCapRupees(
      String((program.customerDiscountNoPassMonthlyCapPaise ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountNoPassMonthlyCapPaise) / 100),
    );
    setDiscountPassPerRideCapRupees(
      String((program.customerDiscountPassPerRideCapPaise ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountPassPerRideCapPaise) / 100),
    );
    setDiscountPassMonthlyCapRupees(
      String((program.customerDiscountPassMonthlyCapPaise ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountPassMonthlyCapPaise) / 100),
    );
    setParcelMinRupees(String((program.parcelMinValuePaise ?? 10000) / 100));
    setDescription(program.description ?? '');
    setActive(program.active !== false);
    setProgramErrors({});
  }, [program]);

  const loadRules = useCallback(async () => {
    setRulesLoading(true);
    try {
      const rows =
        scope === 'superadmin'
          ? await superadminRewardProgramApi.listRules(program.programId)
          : await rewardProgramAdminApi.listRules(program.programId);
      setRules(Array.isArray(rows) ? rows : []);
      setRulesError(null);
    } catch (err) {
      setRulesError(errorText(err));
    } finally {
      setRulesLoading(false);
    }
  }, [scope, program.programId]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const openCreate = (audience: RewardAudience) => {
    setDrawerAudience(audience);
    setEditingRule(null);
    setRuleServerError(null);
    setDrawerOpen(true);
  };

  const openEdit = (audience: RewardAudience, rule: RewardRule) => {
    setDrawerAudience(audience);
    setEditingRule(rule);
    setRuleServerError(null);
    setDrawerOpen(true);
  };

  const closeDrawer = () => {
    setDrawerOpen(false);
    setEditingRule(null);
    setRuleServerError(null);
  };

  const saveRule = async (input: RewardRuleInput) => {
    if (savingRule) return;
    setSavingRule(true);
    setRuleServerError(null);
    try {
      if (editingRule) {
        if (scope === 'superadmin') {
          await superadminRewardProgramApi.updateRule(
            program.programId,
            editingRule.ruleId,
            input,
            newRewardAdminKey('reward-rule'),
          );
        } else {
          await rewardProgramAdminApi.updateRule(
            program.programId,
            editingRule.ruleId,
            input,
            newRewardAdminKey('reward-rule'),
          );
        }
        toast(`Rule ${editingRule.code} updated`, 'ok');
      } else {
        if (scope === 'superadmin') {
          await superadminRewardProgramApi.createRule(
            program.programId,
            input,
            newRewardAdminKey('reward-rule'),
          );
        } else {
          await rewardProgramAdminApi.createRule(
            program.programId,
            input,
            newRewardAdminKey('reward-rule'),
          );
        }
        toast('Reward rule created', 'ok');
      }
      closeDrawer();
      await loadRules();
    } catch (err) {
      const message = errorText(err);
      setRuleServerError(message);
      toast(message, 'danger');
    } finally {
      setSavingRule(false);
    }
  };

  const saveProgram = async (event: FormEvent) => {
    event.preventDefault();
    if (savingProgram) return;
    const input: RewardProgramInput = {
      description: description.trim(),
      status,
      ...(effectiveFrom ? { effectiveFrom: new Date(effectiveFrom).toISOString() } : {}),
      ...(effectiveTo ? { effectiveTo: new Date(effectiveTo).toISOString() } : {}),
      monthlyBudgetCapPaise: Math.round(Number(budgetCapRupees) * 100),
      monthlyCashbackBudgetCapPaise: Math.round(Number(cashbackCapRupees) * 100),
      parcelMinValuePaise: Math.round(Number(parcelMinRupees) * 100),
      creditExpiryDays: Math.round(Number(creditExpiryDays)),
      settleRemainderAtMonthEnd,
      customerDiscountNoPassBps: Math.round(Number(discountNoPassPct) * 100),
      customerDiscountPassBps: Math.round(Number(discountPassPct) * 100),
      customerDiscountNoPassRideOrdinals: parseOrdinalInput(discountNoPassOrdinals),
      customerDiscountPassAllRides: discountPassAllRides,
      customerDiscountNoPassPerRideCapPaise: Math.round(Number(discountNoPassPerRideCapRupees) * 100),
      customerDiscountNoPassMonthlyCapPaise: Math.round(Number(discountNoPassMonthlyCapRupees) * 100),
      customerDiscountPassPerRideCapPaise: Math.round(Number(discountPassPerRideCapRupees) * 100),
      customerDiscountPassMonthlyCapPaise: Math.round(Number(discountPassMonthlyCapRupees) * 100),
      customerDiscountFunding: program.customerDiscountFunding ?? 'platform',
      customerDiscountBase: program.customerDiscountBase ?? 'fare_before_tax',
      active,
    };
    const validation = validateRewardProgramInput(input, { requireIdentity: false });
    setProgramErrors(validation.errors);
    if (!validation.ok || !validation.value) return;
    setSavingProgram(true);
    try {
      const updated =
        scope === 'superadmin'
          ? await superadminRewardProgramApi.updateProgram(
              program.programId,
              validation.value,
              newRewardAdminKey('reward-program'),
            )
          : await rewardProgramAdminApi.updateProgram(
              program.programId,
              validation.value,
              newRewardAdminKey('reward-program'),
            );
      toast(`Program ${updated.name} updated`, 'ok');
      onProgramUpdated?.(updated);
    } catch (err) {
      const message = errorText(err);
      setProgramErrors({ status: message });
      toast(message, 'danger');
    } finally {
      setSavingProgram(false);
    }
  };

  const renderRuleList = (audience: RewardAudience) => {
    const rows = rules
      .filter((rule) => rule.audience === audience)
      .slice()
      .sort((a, b) => a.displayOrder - b.displayOrder || a.code.localeCompare(b.code));
    return (
      <div className="space-y-3" data-testid={`reward-rules-${audience}`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>
              {audience === 'captain'
                ? 'Pilot milestone rules'
                : 'Legacy v2 customer cashback rules'}
            </CardTitle>
            <CardDescription>
              {audience === 'captain'
                ? 'Daily slab progress is configured in Commission slabs; these rules grant weekly, monthly and cumulative bonuses or free-day credits.'
                : 'Inactive legacy cashback tiers retained for audit/history. New rides use the instant customer discounts configured above; legacy cashback is read-only.'}
            </CardDescription>
          </div>
          {audience === 'captain' ? (
            <Button size="sm" onClick={() => openCreate(audience)} data-testid={`reward-rule-new-${audience}`}>
              Add rule
            </Button>
          ) : (
            <Badge tone="neutral">Legacy · read-only</Badge>
          )}
        </div>
        {rulesError && (
          <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {rulesError}
          </p>
        )}
        {rulesLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : rows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line p-4 text-sm text-ink-soft">
            No {audience} rules yet. Add the first rule to start configuring this program.
          </p>
        ) : (
          <ul className="space-y-2">
            {rows.map((rule) => (
              <li
                key={rule.ruleId}
                className="rounded-xl border border-line bg-surface p-3.5 text-xs"
                data-testid={`reward-rule-${rule.ruleId}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-ink">{rule.title}</span>
                      <Badge tone={rule.active ? 'ok' : 'neutral'}>{rule.active ? 'Active' : 'Inactive'}</Badge>
                      {audience === 'customer' ? <Badge tone="neutral">Legacy</Badge> : null}
                      {rule.requiresPass ? <Badge tone="brand">Pass required</Badge> : null}
                      {rule.minAcceptanceRateBps !== undefined ? (
                        <Badge tone="info">Acceptance ≥ {rule.minAcceptanceRateBps / 100}%</Badge>
                      ) : null}
                      {rule.maxCancelRateBps !== undefined ? (
                        <Badge tone="warn">Cancel ≤ {rule.maxCancelRateBps / 100}%</Badge>
                      ) : null}
                      {rule.rewardType === 'commission_free_day' && rule.creditExpiryDays !== undefined ? (
                        <Badge tone="neutral">Expires in {rule.creditExpiryDays} days</Badge>
                      ) : null}
                    </div>
                    <p className="mt-0.5 font-mono text-[11px] text-ink-mute">{rule.code} · v{rule.version}</p>
                    {rule.description ? <p className="mt-1 text-ink-soft">{rule.description}</p> : null}
                  </div>
                  {audience === 'captain' ? (
                    <Button size="sm" variant="secondary" onClick={() => openEdit(audience, rule)}>
                      Edit
                    </Button>
                  ) : null}
                </div>
                <dl className="mt-3 grid gap-2 sm:grid-cols-4">
                  <div className="rounded-lg bg-slate-50 p-2">
                    <dt className="text-[10px] font-bold uppercase tracking-wide text-ink-mute">Period</dt>
                    <dd className="mt-0.5 font-semibold text-ink">{REWARD_PERIOD_LABELS[rule.periodType] ?? rule.periodType}</dd>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2">
                    <dt className="text-[10px] font-bold uppercase tracking-wide text-ink-mute">Metric</dt>
                    <dd className="mt-0.5 font-semibold text-ink">{REWARD_METRIC_LABELS[rule.metric] ?? rule.metric}</dd>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2">
                    <dt className="text-[10px] font-bold uppercase tracking-wide text-ink-mute">Target</dt>
                    <dd className="mt-0.5 font-semibold text-ink">
                      {rule.metric === 'rating_avg'
                        ? `${rule.threshold}★ · min ${rule.minSample ?? 10} rated`
                        : `${rule.threshold}${rule.minRideFarePaise ? ` · fare ≥ ${formatPaiseToRupees(rule.minRideFarePaise)}` : ''}`}
                    </dd>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2">
                    <dt className="text-[10px] font-bold uppercase tracking-wide text-ink-mute">
                      {REWARD_TYPE_LABELS[rule.rewardType] ?? rule.rewardType}
                    </dt>
                    <dd className="mt-0.5 font-semibold text-brand-700">{ruleRewardText(rule)}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4" data-testid="reward-program-editor">
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Reward program sections">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            onClick={() => setTab(item.key)}
            data-testid={`reward-tab-${item.key}`}
            className={`min-h-11 rounded-full border px-4 text-sm font-semibold transition-colors ${
              tab === item.key
                ? 'border-brand-600 bg-brand-600 text-white'
                : 'border-line bg-surface text-ink-soft hover:border-brand-400 hover:text-brand-700'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'captain' && renderRuleList('captain')}
      {tab === 'cashback' && (
        <div className="space-y-4">
          <Card>
            <form onSubmit={saveProgram} className="space-y-4" data-testid="reward-discounts-form">
              <div>
                <CardTitle>Customer instant ride discounts (v3)</CardTitle>
                <CardDescription>
                  Platform-funded discount applied to the ride fare before tax/fees; captain commission stays
                  calculated on the original gross fare. No Pass: 5% on completed rides 1, 3, 5. With ₹99 Pass:
                  10% off every ride.
                </CardDescription>
              </div>
              {programErrors.status && (
                <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {programErrors.status}
                </p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="discount-no-pass-pct" className="mb-1 block text-xs font-semibold text-ink">
                    No-Pass discount (%)
                  </label>
                  <Input
                    id="discount-no-pass-pct"
                    type="number"
                    min={0}
                    max={100}
                    step="0.1"
                    value={discountNoPassPct}
                    onChange={(event) => setDiscountNoPassPct(event.target.value)}
                    error={programErrors.customerDiscountNoPassBps}
                    disabled={savingProgram}
                  />
                </div>
                <div>
                  <label htmlFor="discount-pass-pct" className="mb-1 block text-xs font-semibold text-ink">
                    Pass discount (%)
                  </label>
                  <Input
                    id="discount-pass-pct"
                    type="number"
                    min={0}
                    max={100}
                    step="0.1"
                    value={discountPassPct}
                    onChange={(event) => setDiscountPassPct(event.target.value)}
                    error={programErrors.customerDiscountPassBps}
                    disabled={savingProgram}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="discount-no-pass-ordinals" className="mb-1 block text-xs font-semibold text-ink">
                    No-Pass eligible ride numbers (comma separated, IST month)
                  </label>
                  <Input
                    id="discount-no-pass-ordinals"
                    value={discountNoPassOrdinals}
                    onChange={(event) => setDiscountNoPassOrdinals(event.target.value)}
                    placeholder="1, 3, 5"
                    error={programErrors.customerDiscountNoPassRideOrdinals}
                    disabled={savingProgram}
                  />
                </div>
                <div className="flex items-end pb-2">
                  <Checkbox
                    id="discount-pass-all-rides"
                    label="Pass discount applies on every ride"
                    checked={discountPassAllRides}
                    onChange={(event) => setDiscountPassAllRides(event.target.checked)}
                    disabled={savingProgram}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="discount-no-pass-per-ride" className="mb-1 block text-xs font-semibold text-ink">
                    No-Pass per-ride cap (₹)
                  </label>
                  <Input
                    id="discount-no-pass-per-ride"
                    type="number"
                    min={0}
                    step="1"
                    value={discountNoPassPerRideCapRupees}
                    onChange={(event) => setDiscountNoPassPerRideCapRupees(event.target.value)}
                    error={programErrors.customerDiscountNoPassPerRideCapPaise}
                    disabled={savingProgram}
                  />
                </div>
                <div>
                  <label htmlFor="discount-no-pass-monthly" className="mb-1 block text-xs font-semibold text-ink">
                    No-Pass monthly cap (₹)
                  </label>
                  <Input
                    id="discount-no-pass-monthly"
                    type="number"
                    min={0}
                    step="1"
                    value={discountNoPassMonthlyCapRupees}
                    onChange={(event) => setDiscountNoPassMonthlyCapRupees(event.target.value)}
                    error={programErrors.customerDiscountNoPassMonthlyCapPaise}
                    disabled={savingProgram}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="discount-pass-per-ride" className="mb-1 block text-xs font-semibold text-ink">
                    Pass per-ride cap (₹)
                  </label>
                  <Input
                    id="discount-pass-per-ride"
                    type="number"
                    min={0}
                    step="1"
                    value={discountPassPerRideCapRupees}
                    onChange={(event) => setDiscountPassPerRideCapRupees(event.target.value)}
                    error={programErrors.customerDiscountPassPerRideCapPaise}
                    disabled={savingProgram}
                  />
                </div>
                <div>
                  <label htmlFor="discount-pass-monthly" className="mb-1 block text-xs font-semibold text-ink">
                    Pass monthly cap (₹)
                  </label>
                  <Input
                    id="discount-pass-monthly"
                    type="number"
                    min={0}
                    step="1"
                    value={discountPassMonthlyCapRupees}
                    onChange={(event) => setDiscountPassMonthlyCapRupees(event.target.value)}
                    error={programErrors.customerDiscountPassMonthlyCapPaise}
                    disabled={savingProgram}
                  />
                </div>
              </div>
              <p className="rounded-lg bg-slate-50 p-3 text-[11px] leading-relaxed text-ink-soft">
                Funding: {program.customerDiscountFunding ?? 'platform'} · base:{' '}
                {program.customerDiscountBase ?? 'fare_before_tax'} · Pass price ₹99/month. Discounts are
                reserved at booking, applied on completion and reversed on cancel/refund; unused monthly cap
                simply expires.
              </p>
              <div className="flex items-center justify-between border-t border-line pt-3">
                <span className="text-[10px] text-ink-mute">Current version v{program.version}</span>
                <Button
                  type="submit"
                  loading={savingProgram}
                  data-testid="reward-discounts-save"
                >
                  Save discounts
                </Button>
              </div>
            </form>
          </Card>
          {renderRuleList('customer')}
        </div>
      )}
      {tab === 'slabs' && <CommissionSlabPanel scope={scope} companyId={program.companyId} />}
      {tab === 'simulator' && (
        <RewardSimulatorPanel scope={scope} companyId={program.companyId} programId={program.programId} />
      )}
      {tab === 'schedule' && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
          <Card>
            <form onSubmit={saveProgram} className="space-y-4" data-testid="reward-program-form">
              <div>
                <CardTitle>Program status, schedule &amp; budget cap</CardTitle>
                <CardDescription>
                  Changes are versioned and audited. Budget cap is the monthly maximum for all grants in this tenant.
                </CardDescription>
              </div>
              {programErrors.status && (
                <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {programErrors.status}
                </p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="program-status" className="mb-1 block text-xs font-semibold text-ink">
                    Status
                  </label>
                  <Select
                    id="program-status"
                    value={status}
                    onChange={(value) => setStatus(value as RewardProgramStatus)}
                    options={REWARD_PROGRAM_STATUS_OPTIONS}
                    disabled={savingProgram}
                  />
                </div>
                <div>
                  <label htmlFor="program-cap" className="mb-1 block text-xs font-semibold text-ink">
                    Monthly budget cap (₹)
                  </label>
                  <Input
                    id="program-cap"
                    type="number"
                    min={0}
                    step="1"
                    value={budgetCapRupees}
                    onChange={(event) => setBudgetCapRupees(event.target.value)}
                    error={programErrors.monthlyBudgetCapPaise}
                    disabled={savingProgram}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="program-cashback-cap" className="mb-1 block text-xs font-semibold text-ink">
                    Legacy cashback budget cap (₹, 0 = auto 35% of gross commission)
                  </label>
                  <Input
                    id="program-cashback-cap"
                    type="number"
                    min={0}
                    step="1"
                    value={cashbackCapRupees}
                    onChange={(event) => setCashbackCapRupees(event.target.value)}
                    error={programErrors.monthlyCashbackBudgetCapPaise}
                    disabled={savingProgram}
                  />
                </div>
                <div>
                  <label htmlFor="program-credit-expiry" className="mb-1 block text-xs font-semibold text-ink">
                    Free-day credit expiry (days, 0 = no expiry)
                  </label>
                  <Input
                    id="program-credit-expiry"
                    type="number"
                    min={0}
                    max={3650}
                    step="1"
                    value={creditExpiryDays}
                    onChange={(event) => setCreditExpiryDays(event.target.value)}
                    error={programErrors.creditExpiryDays}
                    disabled={savingProgram}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="program-from" className="mb-1 block text-xs font-semibold text-ink">
                    Effective from (optional)
                  </label>
                  <Input
                    id="program-from"
                    type="datetime-local"
                    value={effectiveFrom}
                    onChange={(event) => setEffectiveFrom(event.target.value)}
                    error={programErrors.effectiveFrom}
                    disabled={savingProgram}
                  />
                </div>
                <div>
                  <label htmlFor="program-to" className="mb-1 block text-xs font-semibold text-ink">
                    Effective to (optional)
                  </label>
                  <Input
                    id="program-to"
                    type="datetime-local"
                    value={effectiveTo}
                    onChange={(event) => setEffectiveTo(event.target.value)}
                    error={programErrors.effectiveTo}
                    disabled={savingProgram}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="program-parcel-min" className="mb-1 block text-xs font-semibold text-ink">
                  Parcel minimum booking value to count as a trip (₹)
                </label>
                <Input
                  id="program-parcel-min"
                  type="number"
                  min={0}
                  step="1"
                  value={parcelMinRupees}
                  onChange={(event) => setParcelMinRupees(event.target.value)}
                  error={programErrors.parcelMinValuePaise}
                  disabled={savingProgram}
                />
              </div>
              <div>
                <label htmlFor="program-description" className="mb-1 block text-xs font-semibold text-ink">
                  Description (optional)
                </label>
                <Textarea
                  id="program-description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={500}
                  error={programErrors.description}
                  disabled={savingProgram}
                />
              </div>
              <Checkbox
                id="program-settle-remainder"
                label="Legacy v2 cashback: settle unused remainder at month end as cash payout (default off: unused expires)"
                checked={settleRemainderAtMonthEnd}
                onChange={(event) => setSettleRemainderAtMonthEnd(event.target.checked)}
                disabled={savingProgram}
              />
              <Checkbox
                id="program-active"
                label="Program active"
                checked={active}
                onChange={(event) => setActive(event.target.checked)}
                disabled={savingProgram}
              />
              <div className="flex items-center justify-between border-t border-line pt-3">
                <span className="text-[10px] text-ink-mute">Current version v{program.version}</span>
                <Button type="submit" loading={savingProgram} data-testid="reward-program-save">
                  Save program
                </Button>
              </div>
            </form>
          </Card>
          <Card className="space-y-3">
            <CardTitle>Program summary</CardTitle>
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between gap-2 border-b border-line pb-2">
                <dt className="text-ink-mute">Code</dt>
                <dd className="font-mono font-semibold text-ink">{program.code}</dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line pb-2">
                <dt className="text-ink-mute">Tenant</dt>
                <dd className="font-mono font-semibold text-ink">{program.companyId}</dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line pb-2">
                <dt className="text-ink-mute">Audience</dt>
                <dd className="font-semibold text-ink">{program.audience}</dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line pb-2">
                <dt className="text-ink-mute">Rules configured</dt>
                <dd className="font-semibold text-ink">{rules.length}</dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line pb-2">
                <dt className="text-ink-mute">Monthly cap</dt>
                <dd className="font-semibold text-ink">{formatPaiseToRupees(program.monthlyBudgetCapPaise)}</dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line pb-2">
                <dt className="text-ink-mute">No-Pass discount</dt>
                <dd className="text-right font-semibold text-ink">
                  {(program.customerDiscountNoPassBps ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountNoPassBps) / 100}% on rides{' '}
                  {(program.customerDiscountNoPassRideOrdinals ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountNoPassRideOrdinals).join(', ')}
                  <div className="text-[10px] font-normal text-ink-mute">
                    cap {formatPaiseToRupees(program.customerDiscountNoPassPerRideCapPaise ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountNoPassPerRideCapPaise)}/ride ·{' '}
                    {formatPaiseToRupees(program.customerDiscountNoPassMonthlyCapPaise ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountNoPassMonthlyCapPaise)}/month
                  </div>
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line pb-2">
                <dt className="text-ink-mute">Pass discount</dt>
                <dd className="text-right font-semibold text-ink">
                  {(program.customerDiscountPassBps ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountPassBps) / 100}%{' '}
                  {program.customerDiscountPassAllRides === false ? 'on selected rides' : 'on every ride'}
                  <div className="text-[10px] font-normal text-ink-mute">
                    cap {formatPaiseToRupees(program.customerDiscountPassPerRideCapPaise ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountPassPerRideCapPaise)}/ride ·{' '}
                    {formatPaiseToRupees(program.customerDiscountPassMonthlyCapPaise ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountPassMonthlyCapPaise)}/month
                  </div>
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line pb-2">
                <dt className="text-ink-mute">Discount funding / base</dt>
                <dd className="font-semibold text-ink">
                  {program.customerDiscountFunding ?? 'platform'} · {program.customerDiscountBase ?? 'fare_before_tax'}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line pb-2">
                <dt className="text-ink-mute">Legacy cashback cap</dt>
                <dd className="font-semibold text-ink">
                  {program.monthlyCashbackBudgetCapPaise > 0
                    ? formatPaiseToRupees(program.monthlyCashbackBudgetCapPaise)
                    : 'Auto 35% of gross commission'}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line pb-2">
                <dt className="text-ink-mute">Credit expiry</dt>
                <dd className="font-semibold text-ink">
                  {program.creditExpiryDays > 0 ? `${program.creditExpiryDays} days` : 'No expiry'}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line pb-2">
                <dt className="text-ink-mute">Legacy cashback month-end</dt>
                <dd className="font-semibold text-ink">
                  {program.settleRemainderAtMonthEnd ? 'Cash payout' : 'Expires (no payout)'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-mute">Parcel threshold</dt>
                <dd className="font-semibold text-ink">{formatPaiseToRupees(program.parcelMinValuePaise)}</dd>
              </div>
            </dl>
            <p className="rounded-lg bg-slate-50 p-3 text-[11px] leading-relaxed text-ink-soft">
              Runtime grants are produced by the Phase 3/4 milestone engine. This screen only configures
              definitions; it never creates ledger credits or cashback balances by itself.
            </p>
          </Card>
        </div>
      )}

      <RewardRuleDrawer
        open={drawerOpen}
        audience={drawerAudience}
        editing={editingRule}
        saving={savingRule}
        serverError={ruleServerError}
        onClose={closeDrawer}
        onSubmit={(input) => void saveRule(input)}
      />
    </div>
  );
}
