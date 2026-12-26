import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import {
  CAPTAIN_REWARDS_ALERT_RED_PCT,
  CAPTAIN_REWARDS_ALERT_YELLOW_PCT,
  currentIstMonthKey,
  formatPaiseToRupees,
  newRewardAdminKey,
  rewardProgramAdminApi,
  type RewardBudget,
  type RewardGrant,
  type RewardGrantList,
} from '../api/reward-programs.api';

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

const AUDIENCE_OPTIONS = [
  { value: '', label: 'All audiences' },
  { value: 'captain', label: 'Captain' },
  { value: 'customer', label: 'Customer' },
];

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'pending', label: 'Pending' },
  { value: 'credited', label: 'Credited' },
  { value: 'issued', label: 'Issued' },
  { value: 'used', label: 'Used' },
  { value: 'expired', label: 'Expired' },
  { value: 'revoked', label: 'Revoked' },
  { value: 'capped', label: 'Capped' },
];

const STATUS_TONES: Record<string, 'ok' | 'warn' | 'danger' | 'neutral'> = {
  credited: 'ok',
  issued: 'ok',
  used: 'ok',
  pending: 'warn',
  revoked: 'danger',
  expired: 'neutral',
  capped: 'neutral',
};

function rewardText(grant: RewardGrant): string {
  if (grant.rewardType === 'commission_free_day') {
    return `${grant.rewardDays ?? 1} free-day credit${(grant.rewardDays ?? 1) === 1 ? '' : 's'}`;
  }
  return formatPaiseToRupees(grant.rewardValuePaise ?? 0);
}

function toCsv(rows: RewardGrant[]): string {
  const header = [
    'grantId',
    'audience',
    'subjectId',
    'ruleCode',
    'periodKey',
    'monthKey',
    'rewardType',
    'rewardValuePaise',
    'rewardDays',
    'status',
    'createdAt',
    'revokedAt',
    'revokeReason',
  ];
  const escape = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map((grant) =>
    [
      grant.grantId,
      grant.audience,
      grant.subjectId,
      grant.ruleCode,
      grant.periodKey,
      grant.monthKey,
      grant.rewardType,
      grant.rewardValuePaise ?? '',
      grant.rewardDays ?? '',
      grant.status,
      grant.createdAt ?? '',
      grant.revokedAt ?? '',
      grant.revokeReason ?? '',
    ]
      .map(escape)
      .join(','),
  );
  return [header.join(','), ...lines].join('\r\n');
}

export function RewardGrantsBudgetPage() {
  const toast = useToast();
  const [monthKey, setMonthKey] = useState(() => currentIstMonthKey());
  const [appliedMonth, setAppliedMonth] = useState(() => currentIstMonthKey());
  const [audience, setAudience] = useState('');
  const [status, setStatus] = useState('');
  const [budget, setBudget] = useState<RewardBudget | null>(null);
  const [grants, setGrants] = useState<RewardGrantList>({ items: [], total: 0, page: 1, limit: 50 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<RewardGrant | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [submittingRevoke, setSubmittingRevoke] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [budgetRes, grantsRes] = await Promise.all([
        rewardProgramAdminApi.getBudget(appliedMonth),
        rewardProgramAdminApi.listGrants({
          monthKey: appliedMonth,
          page: 1,
          limit: 50,
          ...(audience ? { audience } : {}),
          ...(status ? { status } : {}),
        }),
      ]);
      setBudget(budgetRes);
      setGrants(
        grantsRes && Array.isArray(grantsRes.items)
          ? grantsRes
          : { items: [], total: 0, page: 1, limit: 50 },
      );
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [appliedMonth, audience, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const applyMonth = (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey.trim())) {
      toast('Month must be YYYY-MM', 'danger');
      return;
    }
    setAppliedMonth(monthKey.trim());
  };

  const exportCsv = () => {
    if (!grants.items.length) {
      toast('No grants to export for these filters', 'info');
      return;
    }
    const blob = new Blob([toCsv(grants.items)], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `reward-grants-${appliedMonth}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast(`Exported ${grants.items.length} grant(s) to CSV`, 'ok');
  };

  const openRevoke = (grant: RewardGrant) => {
    setRevoking(grant);
    setRevokeReason('');
    setRevokeError(null);
  };

  const submitRevoke = async (event: FormEvent) => {
    event.preventDefault();
    if (!revoking || submittingRevoke) return;
    const reason = revokeReason.trim();
    if (reason.length < 3) {
      setRevokeError('Reason must be at least 3 characters');
      return;
    }
    setSubmittingRevoke(true);
    try {
      await rewardProgramAdminApi.revokeGrant(
        revoking.grantId,
        reason,
        newRewardAdminKey('reward-revoke'),
      );
      toast(`Grant ${revoking.grantId} revoked`, 'ok');
      setRevoking(null);
      await load();
    } catch (err) {
      const message = errorText(err);
      setRevokeError(message);
      toast(message, 'danger');
    } finally {
      setSubmittingRevoke(false);
    }
  };

  const budgetCards = useMemo(() => {
    if (!budget) return [];
    return [
      { label: 'Monthly cap', value: formatPaiseToRupees(budget.capPaise), hint: budget.monthKey },
      { label: 'Granted', value: formatPaiseToRupees(budget.grantedPaise), hint: `${budget.grantsCount} active grant(s)` },
      { label: 'Remaining', value: formatPaiseToRupees(budget.remainingPaise), hint: `${budget.usedPct}% used` },
      { label: 'Pending', value: formatPaiseToRupees(budget.pendingPaise), hint: 'Awaiting credit' },
    ];
  }, [budget]);

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 pb-16 md:p-6">
      <PageHeader
        title="Reward grants & budget"
        description="Track monthly reward spend against the tenant budget cap, inspect grant records and revoke pending/credited/issued grants with an audited reason."
        actions={
          <>
            <Link
              to="/admin/reward-programs"
              className="inline-flex h-11 items-center rounded-md border border-line bg-surface px-4 text-sm font-semibold text-ink hover:border-brand-500 hover:text-brand-700"
            >
              All programs
            </Link>
            <Button variant="secondary" loading={loading} onClick={() => void load()}>
              Refresh
            </Button>
            <Button variant="secondary" onClick={exportCsv} disabled={!grants.items.length}>
              Export CSV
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

      <Card>
        <form onSubmit={applyMonth} className="flex flex-wrap items-end gap-3" data-testid="reward-grants-filters">
          <div className="w-40">
            <label htmlFor="grants-month" className="mb-1 block text-xs font-semibold text-ink">
              Month (IST, YYYY-MM)
            </label>
            <Input
              id="grants-month"
              value={monthKey}
              onChange={(event) => setMonthKey(event.target.value)}
              placeholder="2026-12"
              disabled={loading}
            />
          </div>
          <div className="w-44">
            <label htmlFor="grants-audience" className="mb-1 block text-xs font-semibold text-ink">
              Audience
            </label>
            <Select
              id="grants-audience"
              value={audience}
              onChange={setAudience}
              options={AUDIENCE_OPTIONS}
              disabled={loading}
            />
          </div>
          <div className="w-44">
            <label htmlFor="grants-status" className="mb-1 block text-xs font-semibold text-ink">
              Status
            </label>
            <Select
              id="grants-status"
              value={status}
              onChange={setStatus}
              options={STATUS_OPTIONS}
              disabled={loading}
            />
          </div>
          <Button type="submit" variant="secondary" disabled={loading}>
            Apply month
          </Button>
        </form>
      </Card>

      {loading ? (
        <div className="grid gap-3 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Card key={index}>
              <Skeleton className="h-4 w-24" />
              <Skeleton className="mt-3 h-8 w-32" />
            </Card>
          ))}
        </div>
      ) : budget ? (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="reward-budget-cards">
            {budgetCards.map((card) => (
              <Card key={card.label}>
                <p className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">{card.label}</p>
                <p className="mt-1 text-xl font-bold text-ink">{card.value}</p>
                <p className="mt-1 text-[11px] text-ink-mute">{card.hint}</p>
              </Card>
            ))}
          </div>
          {typeof budget.captainRewardsPct === 'number' && (
            <Card
              data-testid="captain-rewards-alert-card"
              className={
                budget.captainRewardsAlert === 'red'
                  ? 'border-danger/40 bg-rose-50/70'
                  : budget.captainRewardsAlert === 'yellow'
                    ? 'border-amber-400/60 bg-amber-50/70'
                    : undefined
              }
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Pilot Rewards % of gross commission</CardTitle>
                  <CardDescription>
                    Alert thresholds: yellow at ≥{CAPTAIN_REWARDS_ALERT_YELLOW_PCT}%, red at ≥
                    {CAPTAIN_REWARDS_ALERT_RED_PCT}% of monthly gross commission.
                  </CardDescription>
                </div>
                <Badge
                  tone={
                    budget.captainRewardsAlert === 'red'
                      ? 'danger'
                      : budget.captainRewardsAlert === 'yellow'
                        ? 'warn'
                        : 'ok'
                  }
                >
                  {budget.captainRewardsPct}%
                  {budget.captainRewardsAlert === 'red'
                    ? ' · RED'
                    : budget.captainRewardsAlert === 'yellow'
                      ? ' · YELLOW'
                      : ' · OK'}
                </Badge>
              </div>
              <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-3">
                <div className="rounded-lg border border-line bg-surface p-2.5">
                  <dt className="text-ink-mute">Gross commission</dt>
                  <dd className="mt-0.5 font-bold text-ink">
                    {formatPaiseToRupees(budget.grossCommissionPaise ?? 0)}
                  </dd>
                </div>
                <div className="rounded-lg border border-line bg-surface p-2.5">
                  <dt className="text-ink-mute">Pilot rewards cost</dt>
                  <dd className="mt-0.5 font-bold text-ink">
                    {formatPaiseToRupees(budget.captainRewardsPaise ?? 0)}
                  </dd>
                </div>
                <div className="rounded-lg border border-line bg-surface p-2.5">
                  <dt className="text-ink-mute">Rewards %</dt>
                  <dd className="mt-0.5 font-bold text-ink">{budget.captainRewardsPct}%</dd>
                </div>
              </dl>
            </Card>
          )}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Budget usage</CardTitle>
                <CardDescription>
                  {budget.withinCap ? 'Within monthly cap' : 'Cap exceeded — new grants should be capped by the engine.'}
                </CardDescription>
              </div>
              <Badge tone={budget.withinCap ? 'ok' : 'danger'}>{budget.usedPct}% used</Badge>
            </div>
            <div
              role="progressbar"
              aria-label="Monthly reward budget used"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={budget.usedPct}
              className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-100"
            >
              <div
                className={`h-full rounded-full ${budget.withinCap ? 'bg-brand-600' : 'bg-danger'}`}
                style={{ width: `${Math.max(0, Math.min(100, budget.usedPct))}%` }}
              />
            </div>
          </Card>
        </div>
      ) : null}

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Grants ({grants.total})</CardTitle>
            <CardDescription>
              Issued pilot and customer grants for the selected month. Pending, credited or issued grants can be
              revoked with an audited reason; revoked grants are retained for history.
            </CardDescription>
          </div>
        </div>
        {loading ? (
          <Skeleton className="h-32 w-full" />
        ) : grants.items.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-ink-soft">
            No reward grants for {appliedMonth} with these filters.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-xs">
              <thead>
                <tr className="border-b border-line text-[10px] uppercase tracking-wide text-ink-mute">
                  <th className="py-2 pr-3 font-bold">Subject</th>
                  <th className="py-2 pr-3 font-bold">Audience</th>
                  <th className="py-2 pr-3 font-bold">Rule</th>
                  <th className="py-2 pr-3 font-bold">Period</th>
                  <th className="py-2 pr-3 font-bold">Reward</th>
                  <th className="py-2 pr-3 font-bold">Status</th>
                  <th className="py-2 pr-3 font-bold">Created</th>
                  <th className="py-2 font-bold">Action</th>
                </tr>
              </thead>
              <tbody>
                {grants.items.map((grant) => (
                  <tr key={grant.grantId} className="border-b border-line last:border-0" data-testid={`reward-grant-${grant.grantId}`}>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-ink">{grant.subjectId}</td>
                    <td className="py-2.5 pr-3 capitalize text-ink-soft">{grant.audience}</td>
                    <td className="py-2.5 pr-3">
                      <span className="font-semibold text-ink">{grant.ruleCode}</span>
                      <div className="font-mono text-[10px] text-ink-mute">{grant.ruleId}</div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-ink-soft">{grant.periodKey}</td>
                    <td className="py-2.5 pr-3 font-semibold text-brand-700">{rewardText(grant)}</td>
                    <td className="py-2.5 pr-3">
                      <Badge tone={STATUS_TONES[grant.status] ?? 'neutral'}>{grant.status}</Badge>
                    </td>
                    <td className="py-2.5 pr-3 text-ink-mute">
                      {grant.createdAt ? new Date(grant.createdAt).toLocaleDateString('en-IN') : '—'}
                    </td>
                    <td className="py-2.5">
                      {['pending', 'credited', 'issued'].includes(grant.status) ? (
                        <Button size="sm" variant="danger" onClick={() => openRevoke(grant)}>
                          Revoke
                        </Button>
                      ) : (
                        <span className="text-[11px] text-ink-mute">
                          {grant.status === 'revoked' ? grant.revokeReason || 'Revoked' : '—'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Drawer
        open={Boolean(revoking)}
        onClose={() => setRevoking(null)}
        title="Revoke reward grant"
        className="max-w-md"
      >
        {revoking && (
          <form onSubmit={submitRevoke} className="space-y-4" data-testid="reward-revoke-form">
            <p className="text-sm text-ink-soft">
              Revoke <span className="font-mono font-semibold text-ink">{revoking.grantId}</span> for{' '}
              <span className="font-semibold text-ink">{revoking.subjectId}</span>? The grant is marked revoked
              (never deleted) and the action is audited.
            </p>
            {revokeError && (
              <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {revokeError}
              </p>
            )}
            <div>
              <label htmlFor="revoke-reason" className="mb-1 block text-xs font-semibold text-ink">
                Reason
              </label>
              <Textarea
                id="revoke-reason"
                value={revokeReason}
                onChange={(event) => setRevokeReason(event.target.value)}
                maxLength={500}
                placeholder="Duplicate grant detected during reconciliation"
                error={revokeError ? undefined : undefined}
                disabled={submittingRevoke}
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <Button type="button" variant="secondary" onClick={() => setRevoking(null)} disabled={submittingRevoke}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" loading={submittingRevoke}>
                Revoke grant
              </Button>
            </div>
          </form>
        )}
      </Drawer>
    </div>
  );
}
