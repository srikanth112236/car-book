import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import {
  DEFAULT_CUSTOMER_DISCOUNT_CONFIG,
  REWARD_PROGRAM_AUDIENCE_OPTIONS,
  REWARD_PROGRAM_STATUS_OPTIONS,
  formatPaiseToRupees,
  newRewardAdminKey,
  rewardProgramAdminApi,
  validateRewardProgramInput,
  type RewardProgram,
  type RewardProgramAudience,
  type RewardProgramInput,
  type RewardProgramStatus,
} from '../api/reward-programs.api';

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

const STATUS_TONES: Record<string, 'ok' | 'warn' | 'danger' | 'neutral' | 'info'> = {
  active: 'ok',
  draft: 'warn',
  paused: 'info',
  archived: 'neutral',
};

export function RewardProgramsAdminPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const [programs, setPrograms] = useState<RewardProgram[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState({
    code: '',
    name: '',
    description: '',
    audience: 'both' as RewardProgramAudience,
    status: 'draft' as RewardProgramStatus,
    budgetCapRupees: '500000',
    cashbackCapRupees: '0',
    creditExpiryDays: '90',
    settleRemainderAtMonthEnd: false,
    discountNoPassPct: '5',
    discountPassPct: '10',
    discountNoPassOrdinals: '1, 3, 5',
    discountPassAllRides: true,
    discountNoPassPerRideCapRupees: '30',
    discountNoPassMonthlyCapRupees: '199',
    discountPassPerRideCapRupees: '50',
    discountPassMonthlyCapRupees: '399',
    parcelMinRupees: '100',
    active: true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await rewardProgramAdminApi.listPrograms();
      setPrograms(Array.isArray(rows) ? rows : []);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setForm({
      code: '',
      name: '',
      description: '',
      audience: 'both',
      status: 'draft',
      budgetCapRupees: '500000',
      cashbackCapRupees: '0',
      creditExpiryDays: '90',
      settleRemainderAtMonthEnd: false,
      discountNoPassPct: '5',
      discountPassPct: '10',
      discountNoPassOrdinals: '1, 3, 5',
      discountPassAllRides: true,
      discountNoPassPerRideCapRupees: '30',
      discountNoPassMonthlyCapRupees: '199',
      discountPassPerRideCapRupees: '50',
      discountPassMonthlyCapRupees: '399',
      parcelMinRupees: '100',
      active: true,
    });
    setErrors({});
    setDrawerOpen(true);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const input: RewardProgramInput = {
      code: form.code,
      name: form.name,
      description: form.description,
      audience: form.audience,
      status: form.status,
      monthlyBudgetCapPaise: Math.round(Number(form.budgetCapRupees) * 100),
      monthlyCashbackBudgetCapPaise: Math.round(Number(form.cashbackCapRupees) * 100),
      parcelMinValuePaise: Math.round(Number(form.parcelMinRupees) * 100),
      creditExpiryDays: Math.round(Number(form.creditExpiryDays)),
      settleRemainderAtMonthEnd: form.settleRemainderAtMonthEnd,
      customerDiscountNoPassBps: Math.round(Number(form.discountNoPassPct) * 100),
      customerDiscountPassBps: Math.round(Number(form.discountPassPct) * 100),
      customerDiscountNoPassRideOrdinals: parseOrdinalInput(form.discountNoPassOrdinals),
      customerDiscountPassAllRides: form.discountPassAllRides,
      customerDiscountNoPassPerRideCapPaise: Math.round(Number(form.discountNoPassPerRideCapRupees) * 100),
      customerDiscountNoPassMonthlyCapPaise: Math.round(Number(form.discountNoPassMonthlyCapRupees) * 100),
      customerDiscountPassPerRideCapPaise: Math.round(Number(form.discountPassPerRideCapRupees) * 100),
      customerDiscountPassMonthlyCapPaise: Math.round(Number(form.discountPassMonthlyCapRupees) * 100),
      customerDiscountFunding: DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountFunding,
      customerDiscountBase: DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountBase,
      active: form.active,
    };
    const validation = validateRewardProgramInput(input);
    setErrors(validation.errors);
    if (!validation.ok || !validation.value) return;
    setSubmitting(true);
    try {
      const created = await rewardProgramAdminApi.createProgram(
        validation.value,
        newRewardAdminKey('reward-program'),
      );
      toast(`Program ${created.name} created`, 'ok');
      setDrawerOpen(false);
      await load();
      navigate(`/admin/reward-programs/${encodeURIComponent(created.programId)}`);
    } catch (err) {
      const message = errorText(err);
      setErrors({ code: message });
      toast(message, 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 pb-16 md:p-6">
      <PageHeader
        title="Reward programs"
        description="Configure pilot commission slabs, weekly/cumulative milestone rules and instant customer ride discounts (v3). All rules are server-evaluated and audited."
        actions={
          <>
            <Link
              to="/admin/reward-programs/grants"
              className="inline-flex h-11 items-center rounded-md border border-line bg-surface px-4 text-sm font-semibold text-ink hover:border-brand-500 hover:text-brand-700"
            >
              Grants &amp; budget
            </Link>
            <Button variant="secondary" loading={loading} onClick={() => void load()} data-testid="reward-programs-refresh">
              Refresh
            </Button>
            <Button onClick={openCreate} data-testid="reward-program-new">
              New program
            </Button>
          </>
        }
      />

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/30 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <span>{error}</span>
          <Button size="sm" variant="secondary" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}

      {loading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label="Loading reward programs">
          {Array.from({ length: 3 }).map((_, index) => (
            <Card key={index}>
              <Skeleton className="h-5 w-40" />
              <Skeleton className="mt-3 h-20 w-full" />
            </Card>
          ))}
        </div>
      ) : programs.length === 0 && !error ? (
        <Card className="space-y-2 text-center">
          <CardTitle>No reward program configured yet</CardTitle>
          <CardDescription>
            Create the Kwiqdo Captain &amp; Customer Rewards program, then add the locked v3 slab and rule
            defaults (monthly 400 / quarterly 1,300 free-day thresholds + instant customer discounts). The
            simulator tab lets you preview payouts before enabling it.
          </CardDescription>
          <div className="pt-2">
            <Button onClick={openCreate}>Create first program</Button>
          </div>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="reward-programs-list">
          {programs.map((program) => (
            <Card key={program.programId} className="flex h-full flex-col justify-between gap-4" data-testid={`reward-program-row-${program.programId}`}>
              <div>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <CardTitle>{program.name}</CardTitle>
                    <CardDescription>
                      <span className="font-mono">{program.code}</span> · {program.audience} · v{program.version}
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={STATUS_TONES[program.status] ?? 'neutral'}>{program.status}</Badge>
                    {program.active ? <Badge tone="ok">Enabled</Badge> : <Badge tone="neutral">Disabled</Badge>}
                  </div>
                </div>
                {program.description ? (
                  <p className="mt-2 line-clamp-2 text-xs text-ink-soft">{program.description}</p>
                ) : null}
                <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg border border-line p-2.5">
                    <dt className="text-ink-mute">Monthly cap</dt>
                    <dd className="font-bold text-ink">{formatPaiseToRupees(program.monthlyBudgetCapPaise)}</dd>
                  </div>
                  <div className="rounded-lg border border-line p-2.5">
                    <dt className="text-ink-mute">Rules</dt>
                    <dd className="font-bold text-ink">{program.ruleCount ?? 0} configured</dd>
                  </div>
                  <div className="rounded-lg border border-line p-2.5">
                    <dt className="text-ink-mute">Customer discounts</dt>
                    <dd className="font-bold text-ink">
                      {(program.customerDiscountNoPassBps ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountNoPassBps) / 100}% /{' '}
                      {(program.customerDiscountPassBps ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.customerDiscountPassBps) / 100}%
                    </dd>
                  </div>
                  <div className="rounded-lg border border-line p-2.5">
                    <dt className="text-ink-mute">Legacy cashback cap</dt>
                    <dd className="font-bold text-ink">
                      {program.monthlyCashbackBudgetCapPaise > 0
                        ? formatPaiseToRupees(program.monthlyCashbackBudgetCapPaise)
                        : 'Auto 35%'}
                    </dd>
                  </div>
                  <div className="rounded-lg border border-line p-2.5">
                    <dt className="text-ink-mute">Credit expiry</dt>
                    <dd className="font-bold text-ink">
                      {program.creditExpiryDays > 0 ? `${program.creditExpiryDays} days` : 'No expiry'}
                    </dd>
                  </div>
                  <div className="rounded-lg border border-line p-2.5">
                    <dt className="text-ink-mute">Parcel counts from</dt>
                    <dd className="font-bold text-ink">{formatPaiseToRupees(program.parcelMinValuePaise)}</dd>
                  </div>
                  <div className="rounded-lg border border-line p-2.5">
                    <dt className="text-ink-mute">Effective</dt>
                    <dd className="font-bold text-ink">
                      {program.effectiveFrom ? new Date(program.effectiveFrom).toLocaleDateString('en-IN') : 'Immediate'}
                    </dd>
                  </div>
                </dl>
              </div>
              <div className="flex items-center justify-between border-t border-line pt-3">
                <span className="text-[11px] text-ink-mute">
                  {program.effectiveTo ? `Ends ${new Date(program.effectiveTo).toLocaleDateString('en-IN')}` : 'No end date'}
                </span>
                <Link
                  to={`/admin/reward-programs/${encodeURIComponent(program.programId)}`}
                  className="inline-flex h-11 items-center rounded-md border border-line bg-surface px-3 text-sm font-semibold text-ink hover:border-brand-500 hover:text-brand-700"
                  data-testid={`reward-program-open-${program.programId}`}
                >
                  Open editor
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title="New reward program" className="max-w-xl">
        <form onSubmit={submit} className="space-y-4" data-testid="reward-program-create-form">
          {errors.code && (
            <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {errors.code}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="new-program-code" className="mb-1 block text-xs font-semibold text-ink">
                Program code
              </label>
              <Input
                id="new-program-code"
                value={form.code}
                onChange={(event) => setForm((prev) => ({ ...prev, code: event.target.value.toUpperCase() }))}
                placeholder="WHEELHOUSE_REWARDS_V1"
                error={errors.code}
                disabled={submitting}
              />
            </div>
            <div>
              <label htmlFor="new-program-status" className="mb-1 block text-xs font-semibold text-ink">
                Initial status
              </label>
              <Select
                id="new-program-status"
                value={form.status}
                onChange={(value) => setForm((prev) => ({ ...prev, status: value as RewardProgramStatus }))}
                options={REWARD_PROGRAM_STATUS_OPTIONS}
                disabled={submitting}
              />
            </div>
          </div>
          <div>
            <label htmlFor="new-program-name" className="mb-1 block text-xs font-semibold text-ink">
              Program name
            </label>
            <Input
              id="new-program-name"
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              placeholder="Kwiqdo Pilot & Customer Rewards"
              error={errors.name}
              disabled={submitting}
            />
          </div>
          <div>
            <label htmlFor="new-program-audience" className="mb-1 block text-xs font-semibold text-ink">
              Audience
            </label>
            <Select
              id="new-program-audience"
              value={form.audience}
              onChange={(value) => setForm((prev) => ({ ...prev, audience: value as RewardProgramAudience }))}
              options={REWARD_PROGRAM_AUDIENCE_OPTIONS}
              disabled={submitting}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="new-program-cap" className="mb-1 block text-xs font-semibold text-ink">
                Monthly budget cap (₹)
              </label>
              <Input
                id="new-program-cap"
                type="number"
                min={0}
                value={form.budgetCapRupees}
                onChange={(event) => setForm((prev) => ({ ...prev, budgetCapRupees: event.target.value }))}
                error={errors.monthlyBudgetCapPaise}
                disabled={submitting}
              />
            </div>
            <div>
              <label htmlFor="new-program-parcel" className="mb-1 block text-xs font-semibold text-ink">
                Parcel counts from (₹)
              </label>
              <Input
                id="new-program-parcel"
                type="number"
                min={0}
                value={form.parcelMinRupees}
                onChange={(event) => setForm((prev) => ({ ...prev, parcelMinRupees: event.target.value }))}
                error={errors.parcelMinValuePaise}
                disabled={submitting}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="new-program-cashback-cap" className="mb-1 block text-xs font-semibold text-ink">
                Legacy cashback cap (₹, 0 = auto 35% of gross commission)
              </label>
              <Input
                id="new-program-cashback-cap"
                type="number"
                min={0}
                value={form.cashbackCapRupees}
                onChange={(event) => setForm((prev) => ({ ...prev, cashbackCapRupees: event.target.value }))}
                error={errors.monthlyCashbackBudgetCapPaise}
                disabled={submitting}
              />
            </div>
            <div>
              <label htmlFor="new-program-credit-expiry" className="mb-1 block text-xs font-semibold text-ink">
                Free-day credit expiry (days, 0 = no expiry)
              </label>
              <Input
                id="new-program-credit-expiry"
                type="number"
                min={0}
                max={3650}
                value={form.creditExpiryDays}
                onChange={(event) => setForm((prev) => ({ ...prev, creditExpiryDays: event.target.value }))}
                error={errors.creditExpiryDays}
                disabled={submitting}
              />
            </div>
          </div>
          <Checkbox
            id="new-program-settle-remainder"
            label="Legacy v2 cashback: settle unused remainder at month end as cash payout (default off: unused cashback expires)"
            checked={form.settleRemainderAtMonthEnd}
            onChange={(event) =>
              setForm((prev) => ({ ...prev, settleRemainderAtMonthEnd: event.target.checked }))
            }
            disabled={submitting}
          />
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div>
              <p className="text-xs font-bold text-ink">Customer instant discounts (v3)</p>
              <p className="text-[11px] text-ink-mute">
                Platform-funded, applied to fare before tax/fees. No Pass: 5% on rides 1, 3, 5; Pass: 10% every ride.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="new-program-no-pass-pct" className="mb-1 block text-xs font-semibold text-ink">
                  No-Pass discount (%)
                </label>
                <Input
                  id="new-program-no-pass-pct"
                  type="number"
                  min={0}
                  max={100}
                  step="0.1"
                  value={form.discountNoPassPct}
                  onChange={(event) => setForm((prev) => ({ ...prev, discountNoPassPct: event.target.value }))}
                  error={errors.customerDiscountNoPassBps}
                  disabled={submitting}
                />
              </div>
              <div>
                <label htmlFor="new-program-pass-pct" className="mb-1 block text-xs font-semibold text-ink">
                  Pass discount (%)
                </label>
                <Input
                  id="new-program-pass-pct"
                  type="number"
                  min={0}
                  max={100}
                  step="0.1"
                  value={form.discountPassPct}
                  onChange={(event) => setForm((prev) => ({ ...prev, discountPassPct: event.target.value }))}
                  error={errors.customerDiscountPassBps}
                  disabled={submitting}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="new-program-no-pass-ordinals" className="mb-1 block text-xs font-semibold text-ink">
                  No-Pass eligible ride numbers (comma separated)
                </label>
                <Input
                  id="new-program-no-pass-ordinals"
                  value={form.discountNoPassOrdinals}
                  onChange={(event) => setForm((prev) => ({ ...prev, discountNoPassOrdinals: event.target.value }))}
                  placeholder="1, 3, 5"
                  error={errors.customerDiscountNoPassRideOrdinals}
                  disabled={submitting}
                />
              </div>
              <div className="flex items-end pb-2">
                <Checkbox
                  id="new-program-pass-all-rides"
                  label="Pass discount applies on every ride"
                  checked={form.discountPassAllRides}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, discountPassAllRides: event.target.checked }))
                  }
                  disabled={submitting}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="new-program-no-pass-per-ride" className="mb-1 block text-xs font-semibold text-ink">
                  No-Pass per-ride cap (₹)
                </label>
                <Input
                  id="new-program-no-pass-per-ride"
                  type="number"
                  min={0}
                  value={form.discountNoPassPerRideCapRupees}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, discountNoPassPerRideCapRupees: event.target.value }))
                  }
                  error={errors.customerDiscountNoPassPerRideCapPaise}
                  disabled={submitting}
                />
              </div>
              <div>
                <label htmlFor="new-program-no-pass-monthly" className="mb-1 block text-xs font-semibold text-ink">
                  No-Pass monthly cap (₹)
                </label>
                <Input
                  id="new-program-no-pass-monthly"
                  type="number"
                  min={0}
                  value={form.discountNoPassMonthlyCapRupees}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, discountNoPassMonthlyCapRupees: event.target.value }))
                  }
                  error={errors.customerDiscountNoPassMonthlyCapPaise}
                  disabled={submitting}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="new-program-pass-per-ride" className="mb-1 block text-xs font-semibold text-ink">
                  Pass per-ride cap (₹)
                </label>
                <Input
                  id="new-program-pass-per-ride"
                  type="number"
                  min={0}
                  value={form.discountPassPerRideCapRupees}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, discountPassPerRideCapRupees: event.target.value }))
                  }
                  error={errors.customerDiscountPassPerRideCapPaise}
                  disabled={submitting}
                />
              </div>
              <div>
                <label htmlFor="new-program-pass-monthly" className="mb-1 block text-xs font-semibold text-ink">
                  Pass monthly cap (₹)
                </label>
                <Input
                  id="new-program-pass-monthly"
                  type="number"
                  min={0}
                  value={form.discountPassMonthlyCapRupees}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, discountPassMonthlyCapRupees: event.target.value }))
                  }
                  error={errors.customerDiscountPassMonthlyCapPaise}
                  disabled={submitting}
                />
              </div>
            </div>
          </div>
          <div>
            <label htmlFor="new-program-description" className="mb-1 block text-xs font-semibold text-ink">
              Description (optional)
            </label>
            <Textarea
              id="new-program-description"
              value={form.description}
              onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
              maxLength={500}
              error={errors.description}
              disabled={submitting}
            />
          </div>
          <Checkbox
            id="new-program-active"
            label="Program enabled"
            checked={form.active}
            onChange={(event) => setForm((prev) => ({ ...prev, active: event.target.checked }))}
            disabled={submitting}
          />
          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <Button type="button" variant="secondary" onClick={() => setDrawerOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting} data-testid="reward-program-create-submit">
              Create program
            </Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
