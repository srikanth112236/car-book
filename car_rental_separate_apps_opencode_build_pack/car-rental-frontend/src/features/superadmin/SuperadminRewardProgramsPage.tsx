import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { useToast } from '@/shared/components/feedback/Toast';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import {
  REWARD_PROGRAM_STATUS_OPTIONS,
  currentIstMonthKey,
  formatPaiseToRupees,
  newRewardAdminKey,
  superadminRewardProgramApi,
  validateRewardProgramInput,
  type RewardProgram,
  type RewardProgramInput,
  type RewardProgramStatus,
  type SuperadminRewardBudgetOverview,
} from '@/features/reward-programs/api/reward-programs.api';
import { RewardProgramEditor } from '@/features/reward-programs/components/RewardProgramEditor';

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

export function SuperadminRewardProgramsPage() {
  const toast = useToast();
  const [programs, setPrograms] = useState<RewardProgram[]>([]);
  const [overview, setOverview] = useState<SuperadminRewardBudgetOverview | null>(null);
  const [monthKey, setMonthKey] = useState(() => currentIstMonthKey());
  const [appliedMonth, setAppliedMonth] = useState(() => currentIstMonthKey());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState({
    companyId: 'platform',
    code: '',
    name: '',
    status: 'active' as RewardProgramStatus,
    budgetCapRupees: '500000',
    active: true,
  });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rows, budget] = await Promise.all([
        superadminRewardProgramApi.listPrograms(),
        superadminRewardProgramApi.getBudgetOverview(appliedMonth),
      ]);
      const list = Array.isArray(rows) ? rows : [];
      setPrograms(list);
      setOverview(budget);
      setSelectedId((current) => {
        if (current && list.some((row) => row.programId === current)) return current;
        return list[0]?.programId ?? null;
      });
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [appliedMonth]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = programs.find((row) => row.programId === selectedId) ?? null;

  const openCreate = () => {
    setForm({
      companyId: 'platform',
      code: '',
      name: '',
      status: 'active',
      budgetCapRupees: '500000',
      active: true,
    });
    setFormErrors({});
    setDrawerOpen(true);
  };

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const companyId = form.companyId.trim();
    const input: RewardProgramInput = {
      code: form.code,
      name: form.name,
      status: form.status,
      monthlyBudgetCapPaise: Math.round(Number(form.budgetCapRupees) * 100),
      active: form.active,
    };
    const validation = validateRewardProgramInput(input);
    const errors = { ...validation.errors };
    if (companyId.length < 2 || companyId.length > 80) {
      errors.companyId = 'Company ID must be 2–80 characters (use "platform" for defaults)';
    }
    setFormErrors(errors);
    if (!validation.ok || !validation.value || Object.keys(errors).length) return;
    setSubmitting(true);
    try {
      const created = await superadminRewardProgramApi.createProgram(
        { ...validation.value, companyId },
        newRewardAdminKey('superadmin-reward-program'),
      );
      toast(`Program ${created.name} created for ${created.companyId}`, 'ok');
      setDrawerOpen(false);
      await load();
      setSelectedId(created.programId);
    } catch (err) {
      const message = errorText(err);
      setFormErrors({ code: message });
      toast(message, 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  const applyMonth = (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey.trim())) {
      toast('Month must be YYYY-MM', 'danger');
      return;
    }
    setAppliedMonth(monthKey.trim());
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 pb-16 md:p-6">
      <PageHeader
        title="Reward programs"
        description="Platform defaults and per-tenant overrides for pilot commission slabs, milestone rules and instant customer ride discounts (v3)."
        actions={
          <>
            <Button variant="secondary" loading={loading} onClick={() => void load()}>
              Refresh
            </Button>
            <Button onClick={openCreate} data-testid="superadmin-reward-program-new">
              New program / override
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

      <Card className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <CardTitle>Monthly reward budget by tenant</CardTitle>
            <CardDescription>
              {overview ? `${overview.companies.length} company program(s) · ${overview.monthKey}` : 'Loading budget overview…'}
            </CardDescription>
          </div>
          <form onSubmit={applyMonth} className="flex items-end gap-2">
            <div className="w-36">
              <label htmlFor="superadmin-reward-month" className="mb-1 block text-xs font-semibold text-ink">
                Month (YYYY-MM)
              </label>
              <Input
                id="superadmin-reward-month"
                value={monthKey}
                onChange={(event) => setMonthKey(event.target.value)}
                placeholder="2026-12"
                disabled={loading}
              />
            </div>
            <Button type="submit" variant="secondary" disabled={loading}>
              Apply
            </Button>
          </form>
        </div>
        {loading && !overview ? (
          <Skeleton className="h-24 w-full" />
        ) : overview && overview.companies.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead>
                <tr className="border-b border-line text-[10px] uppercase tracking-wide text-ink-mute">
                  <th className="py-2 pr-3 font-bold">Company</th>
                  <th className="py-2 pr-3 font-bold">Program</th>
                  <th className="py-2 pr-3 font-bold">Cap</th>
                  <th className="py-2 pr-3 font-bold">Granted</th>
                  <th className="py-2 pr-3 font-bold">Remaining</th>
                  <th className="py-2 pr-3 font-bold">Used</th>
                  <th className="py-2 pr-3 font-bold">Pilot Rewards %</th>
                  <th className="py-2 font-bold">Grants</th>
                </tr>
              </thead>
              <tbody>
                {overview.companies.map((row) => (
                  <tr key={row.companyId} className="border-b border-line last:border-0">
                    <td className="py-2.5 pr-3 font-mono text-[11px] font-semibold text-ink">{row.companyId}</td>
                    <td className="py-2.5 pr-3 text-ink-soft">{row.programCode ?? '—'}</td>
                    <td className="py-2.5 pr-3 font-semibold text-ink">{formatPaiseToRupees(row.capPaise)}</td>
                    <td className="py-2.5 pr-3 font-semibold text-ink">{formatPaiseToRupees(row.grantedPaise)}</td>
                    <td className="py-2.5 pr-3 font-semibold text-brand-700">{formatPaiseToRupees(row.remainingPaise)}</td>
                    <td className="py-2.5 pr-3">
                      <Badge tone={row.usedPct >= 100 ? 'danger' : row.usedPct >= 80 ? 'warn' : 'ok'}>
                        {row.usedPct}%
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-3">
                      {typeof row.captainRewardsPct === 'number' ? (
                        <Badge
                          tone={
                            row.captainRewardsAlert === 'red'
                              ? 'danger'
                              : row.captainRewardsAlert === 'yellow'
                                ? 'warn'
                                : 'ok'
                          }
                        >
                          {row.captainRewardsPct}%
                        </Badge>
                      ) : (
                        <span className="text-ink-mute">—</span>
                      )}
                    </td>
                    <td className="py-2.5 text-ink-soft">{row.grantsCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-line p-4 text-sm text-ink-soft">
            No reward programs exist yet. Create a platform default or a tenant override to get started.
          </p>
        )}
      </Card>

      {loading && programs.length === 0 ? (
        <Skeleton className="h-40 w-full" />
      ) : programs.length === 0 ? (
        <Card className="space-y-2 text-center">
          <CardTitle>No reward programs yet</CardTitle>
          <CardDescription>
            Create the platform default program or a tenant-specific override. Program editors support
            pilot rules, commission slabs, instant customer discounts, budget caps and simulation.
          </CardDescription>
          <div className="pt-2">
            <Button onClick={openCreate}>Create program</Button>
          </div>
        </Card>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="superadmin-reward-programs-list">
            {programs.map((program) => {
              const isSelected = program.programId === selectedId;
              return (
                <button
                  key={program.programId}
                  type="button"
                  onClick={() => setSelectedId(program.programId)}
                  aria-pressed={isSelected}
                  data-testid={`superadmin-reward-program-${program.programId}`}
                  className={`rounded-xl border p-4 text-left transition-colors ${
                    isSelected
                      ? 'border-brand-600 bg-brand-50/60 shadow-sm'
                      : 'border-line bg-surface hover:border-brand-400'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-ink">{program.name}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-ink-mute">
                        {program.code} · {program.companyId === 'platform' ? 'Platform default' : program.companyId}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge tone={program.status === 'active' ? 'ok' : program.status === 'draft' ? 'warn' : 'neutral'}>
                        {program.status}
                      </Badge>
                      <Badge tone="info">v{program.version}</Badge>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-ink-soft">
                    {program.ruleCount ?? 0} rule(s) · cap {formatPaiseToRupees(program.monthlyBudgetCapPaise)}/month
                  </p>
                </button>
              );
            })}
          </div>

          {selected && (
            <section className="space-y-3" aria-label={`Editing ${selected.name}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-ink">{selected.name}</h2>
                  <p className="text-xs text-ink-soft">
                    Editing tenant scope <span className="font-mono">{selected.companyId}</span> · {selected.code}
                  </p>
                </div>
              </div>
              <RewardProgramEditor
                key={selected.programId}
                program={selected}
                scope="superadmin"
                onProgramUpdated={(updated) => {
                  setPrograms((prev) =>
                    prev.map((row) => (row.programId === updated.programId ? updated : row)),
                  );
                  void load();
                }}
              />
            </section>
          )}
        </>
      )}

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="New reward program / override"
        className="max-w-xl"
      >
        <form onSubmit={submitCreate} className="space-y-4" data-testid="superadmin-reward-program-form">
          {formErrors.code && (
            <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {formErrors.code}
            </p>
          )}
          <div>
            <label htmlFor="super-program-company" className="mb-1 block text-xs font-semibold text-ink">
              Company ID (use &quot;platform&quot; for platform defaults)
            </label>
            <Input
              id="super-program-company"
              value={form.companyId}
              onChange={(event) => setForm((prev) => ({ ...prev, companyId: event.target.value }))}
              placeholder="platform"
              error={formErrors.companyId}
              disabled={submitting}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="super-program-code" className="mb-1 block text-xs font-semibold text-ink">
                Program code
              </label>
              <Input
                id="super-program-code"
                value={form.code}
                onChange={(event) => setForm((prev) => ({ ...prev, code: event.target.value.toUpperCase() }))}
                placeholder="WHEELHOUSE_REWARDS_V1"
                error={formErrors.code}
                disabled={submitting}
              />
            </div>
            <div>
              <label htmlFor="super-program-status" className="mb-1 block text-xs font-semibold text-ink">
                Status
              </label>
              <Select
                id="super-program-status"
                value={form.status}
                onChange={(value) => setForm((prev) => ({ ...prev, status: value as RewardProgramStatus }))}
                options={REWARD_PROGRAM_STATUS_OPTIONS}
                disabled={submitting}
              />
            </div>
          </div>
          <div>
            <label htmlFor="super-program-name" className="mb-1 block text-xs font-semibold text-ink">
              Program name
            </label>
            <Input
              id="super-program-name"
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              placeholder="Kwiqdo Pilot & Customer Rewards"
              error={formErrors.name}
              disabled={submitting}
            />
          </div>
          <div>
            <label htmlFor="super-program-cap" className="mb-1 block text-xs font-semibold text-ink">
              Monthly budget cap (₹)
            </label>
            <Input
              id="super-program-cap"
              type="number"
              min={0}
              value={form.budgetCapRupees}
              onChange={(event) => setForm((prev) => ({ ...prev, budgetCapRupees: event.target.value }))}
              error={formErrors.monthlyBudgetCapPaise}
              disabled={submitting}
            />
          </div>
          <Checkbox
            id="super-program-active"
            label="Program enabled"
            checked={form.active}
            onChange={(event) => setForm((prev) => ({ ...prev, active: event.target.checked }))}
            disabled={submitting}
          />
          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <Button type="button" variant="secondary" onClick={() => setDrawerOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting} data-testid="superadmin-reward-program-submit">
              Create program
            </Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
