import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/shared/components/ui/Button';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import {
  REWARD_AUDIENCE_OPTIONS,
  REWARD_METRIC_OPTIONS,
  REWARD_PERIOD_OPTIONS,
  REWARD_SCOPE_OPTIONS,
  REWARD_TYPE_OPTIONS,
  formatPaiseToRupees,
  validateRewardRuleInput,
  type RewardAudience,
  type RewardMetric,
  type RewardPeriodType,
  type RewardRule,
  type RewardRuleInput,
  type RewardServiceScope,
  type RewardType,
} from '../api/reward-programs.api';

interface RuleFormState {
  code: string;
  title: string;
  description: string;
  audience: RewardAudience;
  metric: RewardMetric;
  serviceScope: RewardServiceScope;
  periodType: RewardPeriodType;
  threshold: string;
  minSample: string;
  minRideFareRupees: string;
  rewardType: RewardType;
  rewardValueRupees: string;
  rewardDays: string;
  maxRides: string;
  requiresPass: boolean;
  minAcceptanceRateBps: string;
  maxCancelRateBps: string;
  creditExpiryDays: string;
  active: boolean;
  displayOrder: string;
}

function emptyForm(audience: RewardAudience): RuleFormState {
  if (audience === 'customer') {
    return {
      code: '',
      title: '',
      description: '',
      audience,
      metric: 'value_rides',
      serviceScope: 'rides',
      periodType: 'month',
      threshold: '10',
      minSample: '',
      minRideFareRupees: '130',
      rewardType: 'cashback_paise',
      rewardValueRupees: '250',
      rewardDays: '',
      maxRides: '5',
      requiresPass: true,
      minAcceptanceRateBps: '',
      maxCancelRateBps: '',
      creditExpiryDays: '',
      active: true,
      displayOrder: '100',
    };
  }
  return {
    code: '',
    title: '',
    description: '',
    audience,
    metric: 'completed_trips',
    serviceScope: 'all',
    periodType: 'week',
    threshold: '100',
    minSample: '',
    minRideFareRupees: '',
    rewardType: 'bonus_paise',
    rewardValueRupees: '200',
    rewardDays: '',
    maxRides: '',
    requiresPass: false,
    minAcceptanceRateBps: '7000',
    maxCancelRateBps: '1000',
    creditExpiryDays: '',
    active: true,
    displayOrder: '100',
  };
}

function formFromRule(rule: RewardRule): RuleFormState {
  return {
    code: rule.code,
    title: rule.title,
    description: rule.description ?? '',
    audience: rule.audience,
    metric: rule.metric,
    serviceScope: rule.serviceScope,
    periodType: rule.periodType,
    threshold: String(rule.threshold ?? ''),
    minSample: rule.minSample !== undefined ? String(rule.minSample) : '',
    minRideFareRupees:
      rule.minRideFarePaise !== undefined ? String(rule.minRideFarePaise / 100) : '',
    rewardType: rule.rewardType,
    rewardValueRupees:
      rule.rewardValuePaise !== undefined ? String(rule.rewardValuePaise / 100) : '',
    rewardDays: rule.rewardDays !== undefined ? String(rule.rewardDays) : '',
    maxRides: rule.maxRides !== undefined ? String(rule.maxRides) : '',
    requiresPass: rule.requiresPass === true,
    minAcceptanceRateBps:
      rule.minAcceptanceRateBps !== undefined ? String(rule.minAcceptanceRateBps) : '',
    maxCancelRateBps: rule.maxCancelRateBps !== undefined ? String(rule.maxCancelRateBps) : '',
    creditExpiryDays: rule.creditExpiryDays !== undefined ? String(rule.creditExpiryDays) : '',
    active: rule.active !== false,
    displayOrder: String(rule.displayOrder ?? 100),
  };
}

function toPaise(rupees: string): number | undefined {
  const value = String(rupees ?? '').trim();
  if (!value) return undefined;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return NaN;
  return Math.round(numeric * 100);
}

export function RewardRuleDrawer({
  open,
  audience,
  editing,
  saving,
  serverError,
  onClose,
  onSubmit,
}: {
  open: boolean;
  audience: RewardAudience;
  editing: RewardRule | null;
  saving: boolean;
  serverError: string | null;
  onClose: () => void;
  onSubmit: (input: RewardRuleInput) => void;
}) {
  const [form, setForm] = useState<RuleFormState>(() => emptyForm(audience));
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setForm(editing ? formFromRule(editing) : emptyForm(audience));
  }, [open, editing, audience]);

  const update = <K extends keyof RuleFormState>(key: K, value: RuleFormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const metricOptions = REWARD_METRIC_OPTIONS.filter((option) =>
    audience === 'captain'
      ? ['completed_trips', 'rated_trips', 'rating_avg', 'active_days', 'streak_days'].includes(option.value)
      : ['completed_rides', 'value_rides'].includes(option.value),
  );
  const rewardTypeOptions = REWARD_TYPE_OPTIONS.filter((option) =>
    audience === 'captain'
      ? ['bonus_paise', 'commission_free_day'].includes(option.value)
      : option.value === 'cashback_paise',
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const input: RewardRuleInput = {
      code: form.code,
      title: form.title,
      description: form.description,
      audience,
      metric: form.metric,
      serviceScope: form.serviceScope,
      periodType: form.periodType,
      threshold: Number(form.threshold),
      ...(form.metric === 'rating_avg' && form.minSample.trim() !== ''
        ? { minSample: Number(form.minSample) }
        : {}),
      ...(audience === 'customer' && form.minRideFareRupees.trim() !== ''
        ? { minRideFarePaise: toPaise(form.minRideFareRupees) as number }
        : {}),
      rewardType: form.rewardType,
      ...(form.rewardType === 'bonus_paise' || form.rewardType === 'cashback_paise'
        ? { rewardValuePaise: toPaise(form.rewardValueRupees) as number }
        : {}),
      ...(form.rewardType === 'commission_free_day'
        ? { rewardDays: Number(form.rewardDays || '1') }
        : {}),
      ...(audience === 'customer' && form.maxRides.trim() !== ''
        ? { maxRides: Number(form.maxRides) }
        : {}),
      ...(audience === 'customer' ? { requiresPass: form.requiresPass } : {}),
      ...(audience === 'captain' && form.minAcceptanceRateBps.trim() !== ''
        ? { minAcceptanceRateBps: Number(form.minAcceptanceRateBps) }
        : {}),
      ...(audience === 'captain' && form.maxCancelRateBps.trim() !== ''
        ? { maxCancelRateBps: Number(form.maxCancelRateBps) }
        : {}),
      ...(form.rewardType === 'commission_free_day' && form.creditExpiryDays.trim() !== ''
        ? { creditExpiryDays: Number(form.creditExpiryDays) }
        : {}),
      active: form.active,
      displayOrder: Number(form.displayOrder || '100'),
    };
    const validation = validateRewardRuleInput(input, { requireIdentity: !editing });
    setErrors(validation.errors);
    if (!validation.ok || !validation.value) return;
    onSubmit(validation.value);
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${editing.code}` : `New ${audience} rule`}
      className="max-w-xl"
    >
      <form onSubmit={submit} className="space-y-4" data-testid="reward-rule-form">
        {audience === 'customer' && (
          <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            Legacy v2 customer cashback rules are retained read-only for history. New rides use instant
            customer discounts configured in the Customer discounts tab.
          </p>
        )}
        {serverError && (
          <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {serverError}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="reward-rule-code" className="mb-1 block text-xs font-semibold text-ink">
              Rule code
            </label>
            <Input
              id="reward-rule-code"
              value={form.code}
              onChange={(event) => update('code', event.target.value.toUpperCase())}
              placeholder={audience === 'captain' ? 'WEEKLY_100_TRIPS' : 'CASHBACK_PASS_VALUE'}
              error={errors.code}
              disabled={saving || Boolean(editing)}
            />
          </div>
          <div>
            <label htmlFor="reward-rule-order" className="mb-1 block text-xs font-semibold text-ink">
              Display order
            </label>
            <Input
              id="reward-rule-order"
              type="number"
              min={0}
              value={form.displayOrder}
              onChange={(event) => update('displayOrder', event.target.value)}
              error={errors.displayOrder}
              disabled={saving}
            />
          </div>
        </div>
        <div>
          <label htmlFor="reward-rule-title" className="mb-1 block text-xs font-semibold text-ink">
            Title
          </label>
          <Input
            id="reward-rule-title"
            value={form.title}
            onChange={(event) => update('title', event.target.value)}
            placeholder={audience === 'captain' ? '100 trips in a week' : '₹250 legacy cashback with Pass'}
            error={errors.title}
            disabled={saving}
          />
        </div>
        <div>
          <label htmlFor="reward-rule-description" className="mb-1 block text-xs font-semibold text-ink">
            Description (optional)
          </label>
          <Textarea
            id="reward-rule-description"
            value={form.description}
            onChange={(event) => update('description', event.target.value)}
            maxLength={500}
            disabled={saving}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="reward-rule-metric" className="mb-1 block text-xs font-semibold text-ink">
              Metric
            </label>
            <Select
              id="reward-rule-metric"
              value={form.metric}
              onChange={(value) => update('metric', value as RewardMetric)}
              options={metricOptions}
              error={errors.metric}
              disabled={saving}
            />
          </div>
          <div>
            <label htmlFor="reward-rule-period" className="mb-1 block text-xs font-semibold text-ink">
              Period (IST)
            </label>
            <Select
              id="reward-rule-period"
              value={form.periodType}
              onChange={(value) => update('periodType', value as RewardPeriodType)}
              options={REWARD_PERIOD_OPTIONS}
              error={errors.periodType}
              disabled={saving}
            />
          </div>
        </div>
        {audience === 'captain' && (
          <div>
            <label htmlFor="reward-rule-scope" className="mb-1 block text-xs font-semibold text-ink">
              Service scope
            </label>
            <Select
              id="reward-rule-scope"
              value={form.serviceScope}
              onChange={(value) => update('serviceScope', value as RewardServiceScope)}
              options={REWARD_SCOPE_OPTIONS}
              disabled={saving}
            />
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="reward-rule-threshold" className="mb-1 block text-xs font-semibold text-ink">
              {form.metric === 'rating_avg'
                ? 'Minimum average rating (0–5)'
                : audience === 'customer'
                  ? 'Minimum rides in month'
                  : 'Threshold'}
            </label>
            <Input
              id="reward-rule-threshold"
              type="number"
              min={0}
              step={form.metric === 'rating_avg' ? '0.01' : '1'}
              value={form.threshold}
              onChange={(event) => update('threshold', event.target.value)}
              error={errors.threshold}
              disabled={saving}
            />
          </div>
          {form.metric === 'rating_avg' && (
            <div>
              <label htmlFor="reward-rule-minsample" className="mb-1 block text-xs font-semibold text-ink">
                Minimum rated trips
              </label>
              <Input
                id="reward-rule-minsample"
                type="number"
                min={1}
                value={form.minSample}
                onChange={(event) => update('minSample', event.target.value)}
                error={errors.minSample}
                disabled={saving}
              />
            </div>
          )}
          {audience === 'customer' && (
            <div>
              <label htmlFor="reward-rule-minfare" className="mb-1 block text-xs font-semibold text-ink">
                Min ride fare (₹, blank = any fare)
              </label>
              <Input
                id="reward-rule-minfare"
                type="number"
                min={0}
                step="1"
                value={form.minRideFareRupees}
                onChange={(event) => update('minRideFareRupees', event.target.value)}
                error={errors.minRideFarePaise}
                disabled={saving}
              />
            </div>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="reward-rule-rewardtype" className="mb-1 block text-xs font-semibold text-ink">
              Reward type
            </label>
            <Select
              id="reward-rule-rewardtype"
              value={form.rewardType}
              onChange={(value) => update('rewardType', value as RewardType)}
              options={rewardTypeOptions}
              error={errors.rewardType}
              disabled={saving}
            />
          </div>
          {form.rewardType === 'commission_free_day' ? (
            <div>
              <label htmlFor="reward-rule-days" className="mb-1 block text-xs font-semibold text-ink">
                Free-day credits
              </label>
              <Input
                id="reward-rule-days"
                type="number"
                min={1}
                max={365}
                value={form.rewardDays}
                onChange={(event) => update('rewardDays', event.target.value)}
                error={errors.rewardDays}
                disabled={saving}
              />
            </div>
          ) : (
            <div>
              <label htmlFor="reward-rule-value" className="mb-1 block text-xs font-semibold text-ink">
                Reward amount (₹)
              </label>
              <Input
                id="reward-rule-value"
                type="number"
                min={1}
                step="1"
                value={form.rewardValueRupees}
                onChange={(event) => update('rewardValueRupees', event.target.value)}
                error={errors.rewardValuePaise}
                disabled={saving}
              />
            </div>
          )}
        </div>
        {audience === 'customer' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="reward-rule-maxrides" className="mb-1 block text-xs font-semibold text-ink">
                Legacy: apply cashback on up to (rides)
              </label>
              <Input
                id="reward-rule-maxrides"
                type="number"
                min={1}
                max={100}
                value={form.maxRides}
                onChange={(event) => update('maxRides', event.target.value)}
                error={errors.maxRides}
                disabled={saving}
              />
            </div>
            <div className="flex items-end pb-2">
              <Checkbox
                id="reward-rule-requires-pass"
                label="Requires active Kwiqdo Pass (₹99)"
                checked={form.requiresPass}
                onChange={(event) => update('requiresPass', event.target.checked)}
                disabled={saving}
              />
            </div>
          </div>
        )}
        {audience === 'captain' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="reward-rule-min-acceptance" className="mb-1 block text-xs font-semibold text-ink">
                Min offer acceptance rate (bps, 7000 = 70%)
              </label>
              <Input
                id="reward-rule-min-acceptance"
                type="number"
                min={0}
                max={10000}
                step="100"
                value={form.minAcceptanceRateBps}
                onChange={(event) => update('minAcceptanceRateBps', event.target.value)}
                error={errors.minAcceptanceRateBps}
                disabled={saving}
              />
            </div>
            <div>
              <label htmlFor="reward-rule-max-cancel" className="mb-1 block text-xs font-semibold text-ink">
                Max captain cancel rate (bps, 1000 = 10%)
              </label>
              <Input
                id="reward-rule-max-cancel"
                type="number"
                min={0}
                max={10000}
                step="100"
                value={form.maxCancelRateBps}
                onChange={(event) => update('maxCancelRateBps', event.target.value)}
                error={errors.maxCancelRateBps}
                disabled={saving}
              />
            </div>
          </div>
        )}
        {audience === 'customer' && form.rewardType === 'cashback_paise' && (
          <p className="text-xs text-ink-mute">
            Preview: unlocks after {form.threshold || '10'} rides; {formatPaiseToRupees(toPaise(form.rewardValueRupees) ?? 0)}{' '}
            applied on rides {Number(form.threshold || 10) + 1}–
            {Number(form.threshold || 10) + Math.max(1, Number(form.maxRides) || 5)} ={' '}
            {formatPaiseToRupees(
              Math.floor((toPaise(form.rewardValueRupees) ?? 0) / Math.max(1, Number(form.maxRides) || 5)),
            )}{' '}
            per ride.
          </p>
        )}
        {form.rewardType === 'commission_free_day' && (
          <div>
            <label htmlFor="reward-rule-credit-expiry" className="mb-1 block text-xs font-semibold text-ink">
              Credit expiry override (days, blank = program default, 0 = no expiry)
            </label>
            <Input
              id="reward-rule-credit-expiry"
              type="number"
              min={0}
              max={3650}
              step="1"
              value={form.creditExpiryDays}
              onChange={(event) => update('creditExpiryDays', event.target.value)}
              error={errors.creditExpiryDays}
              disabled={saving}
            />
          </div>
        )}
        <div className="flex flex-wrap gap-4">
          <Checkbox
            id="reward-rule-active"
            label="Rule active"
            checked={form.active}
            onChange={(event) => update('active', event.target.checked)}
            disabled={saving}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <span className="text-[10px] text-ink-mute">
            {editing ? 'Updates are versioned and audited.' : 'Creation requires an Idempotency-Key.'}
          </span>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" loading={saving} data-testid="reward-rule-submit">
              {editing ? 'Save rule' : 'Create rule'}
            </Button>
          </div>
        </div>
      </form>
    </Drawer>
  );
}

export { REWARD_AUDIENCE_OPTIONS };
