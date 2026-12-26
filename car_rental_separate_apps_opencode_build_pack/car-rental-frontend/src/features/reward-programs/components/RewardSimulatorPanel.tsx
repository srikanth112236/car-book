import { useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import {
  REWARD_AUDIENCE_OPTIONS,
  REWARD_PERIOD_LABELS,
  REWARD_TYPE_LABELS,
  formatPaiseToRupees,
  rewardProgramAdminApi,
  superadminRewardProgramApi,
  type RewardAudience,
  type RewardSimulateInput,
  type RewardSimulation,
} from '../api/reward-programs.api';

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Simulation failed. Please try again.';
}

function toOptionalNumber(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function RewardSimulatorPanel({
  scope,
  companyId,
  programId,
}: {
  scope: 'admin' | 'superadmin';
  companyId: string;
  programId?: string;
}) {
  const [audience, setAudience] = useState<RewardAudience>('captain');
  const [completedRides, setCompletedRides] = useState('100');
  const [completedJobs, setCompletedJobs] = useState('0');
  const [ratedTrips, setRatedTrips] = useState('30');
  const [ratingAvg, setRatingAvg] = useState('4.85');
  const [activeDays, setActiveDays] = useState('22');
  const [streakDays, setStreakDays] = useState('5');
  const [valueRides, setValueRides] = useState('10');
  const [tripNumber, setTripNumber] = useState('11');
  const [commissionBaseRupees, setCommissionBaseRupees] = useState('100');
  const [freeDayActive, setFreeDayActive] = useState(false);
  const [passActive, setPassActive] = useState(true);
  const [rideOrdinal, setRideOrdinal] = useState('1');
  const [rideFareRupees, setRideFareRupees] = useState('150');
  const [monthlyDiscountUsedRupees, setMonthlyDiscountUsedRupees] = useState('0');
  const [acceptanceRateBps, setAcceptanceRateBps] = useState('10000');
  const [cancelRateBps, setCancelRateBps] = useState('0');
  const [grossCommissionRupees, setGrossCommissionRupees] = useState('100000');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RewardSimulation | null>(null);

  const run = async (event: FormEvent) => {
    event.preventDefault();
    if (running) return;
    setRunning(true);
    setError(null);
    const basePaise = toOptionalNumber(commissionBaseRupees);
    const grossCommissionRupeesValue = toOptionalNumber(grossCommissionRupees);
    const rideFareRupeesValue = toOptionalNumber(rideFareRupees);
    const monthlyUsedRupeesValue = toOptionalNumber(monthlyDiscountUsedRupees);
    const input: RewardSimulateInput = {
      audience,
      ...(programId ? { programId } : {}),
      ...(scope === 'superadmin' && companyId ? { companyId } : {}),
      completedRides: toOptionalNumber(completedRides) ?? 0,
      completedJobs: toOptionalNumber(completedJobs) ?? 0,
      ratedTrips: toOptionalNumber(ratedTrips) ?? 0,
      ratingAvg: toOptionalNumber(ratingAvg) ?? 0,
      activeDays: toOptionalNumber(activeDays) ?? 0,
      streakDays: toOptionalNumber(streakDays) ?? 0,
      valueRides: toOptionalNumber(valueRides) ?? 0,
      ...(audience === 'captain'
        ? {
            tripNumber: Math.max(1, toOptionalNumber(tripNumber) ?? 1),
            ...(basePaise !== undefined ? { commissionBasePaise: Math.round(basePaise * 100) } : {}),
            ...(toOptionalNumber(acceptanceRateBps) !== undefined
              ? { acceptanceRateBps: Math.round(toOptionalNumber(acceptanceRateBps) as number) }
              : {}),
            ...(toOptionalNumber(cancelRateBps) !== undefined
              ? { cancelRateBps: Math.round(toOptionalNumber(cancelRateBps) as number) }
              : {}),
            freeDayActive,
          }
        : {
            passActive,
            rideOrdinal: Math.max(1, Math.round(toOptionalNumber(rideOrdinal) ?? 1)),
            ...(rideFareRupeesValue !== undefined
              ? { rideFarePaise: Math.max(0, Math.round(rideFareRupeesValue * 100)) }
              : {}),
            ...(monthlyUsedRupeesValue !== undefined
              ? { monthlyDiscountUsedPaise: Math.max(0, Math.round(monthlyUsedRupeesValue * 100)) }
              : {}),
            ...(grossCommissionRupeesValue !== undefined
              ? { grossMonthlyCommissionPaise: Math.round(grossCommissionRupeesValue * 100) }
              : {}),
          }),
    };
    try {
      const response =
        scope === 'superadmin'
          ? await superadminRewardProgramApi.simulate(input)
          : await rewardProgramAdminApi.simulate(input);
      setResult(response);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]" data-testid="reward-simulator-panel">
      <Card>
        <form onSubmit={run} className="space-y-4">
          <div>
            <CardTitle>What-if simulator</CardTitle>
            <CardDescription>
              Runs the exact pure rules engine on sample metrics. Nothing is granted or written.
            </CardDescription>
          </div>
          {error && (
            <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {error}
            </p>
          )}
          <div>
            <label htmlFor="sim-audience" className="mb-1 block text-xs font-semibold text-ink">
              Audience
            </label>
            <Select
              id="sim-audience"
              value={audience}
              onChange={(value) => setAudience(value as RewardAudience)}
              options={REWARD_AUDIENCE_OPTIONS}
              disabled={running}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="sim-rides" className="mb-1 block text-xs font-semibold text-ink">
                Completed rides
              </label>
              <Input
                id="sim-rides"
                type="number"
                min={0}
                value={completedRides}
                onChange={(event) => setCompletedRides(event.target.value)}
                disabled={running}
              />
            </div>
            {audience === 'captain' ? (
              <div>
                <label htmlFor="sim-jobs" className="mb-1 block text-xs font-semibold text-ink">
                  Completed ₹100+ parcels
                </label>
                <Input
                  id="sim-jobs"
                  type="number"
                  min={0}
                  value={completedJobs}
                  onChange={(event) => setCompletedJobs(event.target.value)}
                  disabled={running}
                />
              </div>
            ) : (
              <div>
                <label htmlFor="sim-value-rides" className="mb-1 block text-xs font-semibold text-ink">
                  Rides ≥ ₹130
                </label>
                <Input
                  id="sim-value-rides"
                  type="number"
                  min={0}
                  value={valueRides}
                  onChange={(event) => setValueRides(event.target.value)}
                  disabled={running}
                />
              </div>
            )}
          </div>
          {audience === 'captain' && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="sim-rated" className="mb-1 block text-xs font-semibold text-ink">
                    Rated trips
                  </label>
                  <Input
                    id="sim-rated"
                    type="number"
                    min={0}
                    value={ratedTrips}
                    onChange={(event) => setRatedTrips(event.target.value)}
                    disabled={running}
                  />
                </div>
                <div>
                  <label htmlFor="sim-rating" className="mb-1 block text-xs font-semibold text-ink">
                    Average rating
                  </label>
                  <Input
                    id="sim-rating"
                    type="number"
                    min={0}
                    max={5}
                    step="0.01"
                    value={ratingAvg}
                    onChange={(event) => setRatingAvg(event.target.value)}
                    disabled={running}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="sim-active-days" className="mb-1 block text-xs font-semibold text-ink">
                    Active days
                  </label>
                  <Input
                    id="sim-active-days"
                    type="number"
                    min={0}
                    value={activeDays}
                    onChange={(event) => setActiveDays(event.target.value)}
                    disabled={running}
                  />
                </div>
                <div>
                  <label htmlFor="sim-streak" className="mb-1 block text-xs font-semibold text-ink">
                    Streak days
                  </label>
                  <Input
                    id="sim-streak"
                    type="number"
                    min={0}
                    value={streakDays}
                    onChange={(event) => setStreakDays(event.target.value)}
                    disabled={running}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="sim-trip-number" className="mb-1 block text-xs font-semibold text-ink">
                    Trip # today (slab check)
                  </label>
                  <Input
                    id="sim-trip-number"
                    type="number"
                    min={1}
                    value={tripNumber}
                    onChange={(event) => setTripNumber(event.target.value)}
                    disabled={running}
                  />
                </div>
                <div>
                  <label htmlFor="sim-base" className="mb-1 block text-xs font-semibold text-ink">
                    Commission base (₹)
                  </label>
                  <Input
                    id="sim-base"
                    type="number"
                    min={0}
                    value={commissionBaseRupees}
                    onChange={(event) => setCommissionBaseRupees(event.target.value)}
                    disabled={running}
                  />
                </div>
              </div>
              <Checkbox
                id="sim-free-day"
                label="Commission-free day active today"
                checked={freeDayActive}
                onChange={(event) => setFreeDayActive(event.target.checked)}
                disabled={running}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="sim-acceptance" className="mb-1 block text-xs font-semibold text-ink">
                    Offer acceptance rate (bps, 7000 = 70%)
                  </label>
                  <Input
                    id="sim-acceptance"
                    type="number"
                    min={0}
                    max={10000}
                    step="100"
                    value={acceptanceRateBps}
                    onChange={(event) => setAcceptanceRateBps(event.target.value)}
                    disabled={running}
                  />
                </div>
                <div>
                  <label htmlFor="sim-cancel-rate" className="mb-1 block text-xs font-semibold text-ink">
                    Captain cancel rate (bps, 1000 = 10%)
                  </label>
                  <Input
                    id="sim-cancel-rate"
                    type="number"
                    min={0}
                    max={10000}
                    step="100"
                    value={cancelRateBps}
                    onChange={(event) => setCancelRateBps(event.target.value)}
                    disabled={running}
                  />
                </div>
              </div>
            </>
          )}
          {audience === 'customer' && (
            <>
              <Checkbox
                id="sim-pass"
                label="Customer has active ₹99 Kwiqdo Pass"
                checked={passActive}
                onChange={(event) => setPassActive(event.target.checked)}
                disabled={running}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="sim-ride-ordinal" className="mb-1 block text-xs font-semibold text-ink">
                    Completed ride ordinal in IST month
                  </label>
                  <Input
                    id="sim-ride-ordinal"
                    type="number"
                    min={1}
                    value={rideOrdinal}
                    onChange={(event) => setRideOrdinal(event.target.value)}
                    disabled={running}
                  />
                </div>
                <div>
                  <label htmlFor="sim-ride-fare" className="mb-1 block text-xs font-semibold text-ink">
                    Ride fare before tax (₹)
                  </label>
                  <Input
                    id="sim-ride-fare"
                    type="number"
                    min={0}
                    value={rideFareRupees}
                    onChange={(event) => setRideFareRupees(event.target.value)}
                    disabled={running}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="sim-discount-used" className="mb-1 block text-xs font-semibold text-ink">
                  Discount already used this month (₹)
                </label>
                <Input
                  id="sim-discount-used"
                  type="number"
                  min={0}
                  value={monthlyDiscountUsedRupees}
                  onChange={(event) => setMonthlyDiscountUsedRupees(event.target.value)}
                  disabled={running}
                />
              </div>
              <div>
                <label htmlFor="sim-gross-commission" className="mb-1 block text-xs font-semibold text-ink">
                  Gross monthly commission (₹, for legacy 35% cashback cap)
                </label>
                <Input
                  id="sim-gross-commission"
                  type="number"
                  min={0}
                  value={grossCommissionRupees}
                  onChange={(event) => setGrossCommissionRupees(event.target.value)}
                  disabled={running}
                />
              </div>
            </>
          )}
          <Button type="submit" loading={running} className="w-full" data-testid="reward-simulate-run">
            Run simulation
          </Button>
        </form>
      </Card>

      <div className="space-y-4">
        {!result ? (
          <Card>
            <p className="text-sm text-ink-soft">
              Enter sample metrics and run the simulator to preview rule progress, bonuses, free-day
              credits, slab commission and customer discounts before publishing changes.
            </p>
          </Card>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <Card>
                <p className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">Bonus / legacy cashback</p>
                <p className="mt-1 text-xl font-bold text-ink" data-testid="sim-total-payout">
                  {formatPaiseToRupees(
                    result.summary.estimatedBonusPaise + result.summary.estimatedCashbackPaise,
                  )}
                </p>
                <p className="mt-1 text-[11px] text-ink-mute">
                  {result.summary.achievedRules}/{result.summary.totalRules} rules achieved
                </p>
              </Card>
              <Card>
                <p className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">Free-day credits</p>
                <p className="mt-1 text-xl font-bold text-ink">{result.summary.estimatedFreeDayCredits}</p>
                <p className="mt-1 text-[11px] text-ink-mute">Not date-locked</p>
              </Card>
              <Card>
                <p className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">Monthly budget</p>
                <p className="mt-1 text-xl font-bold text-ink">
                  {result.budget.capPaise > 0 ? formatPaiseToRupees(result.budget.remainingPaise) : '—'}
                </p>
                <p className="mt-1 text-[11px] text-ink-mute">
                  remaining of {formatPaiseToRupees(result.budget.capPaise)} · {result.budget.monthKey}
                </p>
              </Card>
            </div>

            {result.slab && (
              <Card>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>Commission slab preview</CardTitle>
                  <Badge tone={result.slab.freeDayActive ? 'ok' : 'info'}>
                    {result.slab.freeDayActive ? '0% free day' : `${result.slab.rateBps / 100}% commission`}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-ink-soft">
                  Trip #{result.slab.tripNumber} · mode {result.slab.mode}
                  {result.slab.configVersion ? ` · slab v${result.slab.configVersion}` : ' · default slabs'}
                  {result.slab.estimatedCommissionPaise !== undefined
                    ? ` · commission ${formatPaiseToRupees(result.slab.estimatedCommissionPaise)}`
                    : ''}
                </p>
              </Card>
            )}

            {result.discount && (
              <Card data-testid="sim-discount-preview">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>Customer ride discount preview</CardTitle>
                  <Badge tone={result.discount.appliedPaise > 0 ? 'ok' : 'neutral'}>
                    {result.discount.eligible
                      ? `${formatPaiseToRupees(result.discount.appliedPaise)} applied`
                      : 'Not eligible'}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-ink-soft">
                  {result.discount.passActive ? 'Pass active' : 'No Pass'} · ride #{result.discount.rideOrdinal} ·{' '}
                  fare {formatPaiseToRupees(result.discount.farePaise)} · {result.discount.ruleLabel}
                </p>
                <p className="mt-1 text-[11px] text-ink-mute">
                  Rate {result.discount.rateBps / 100}% · per-ride cap{' '}
                  {formatPaiseToRupees(result.discount.perRideCapPaise)} · monthly cap{' '}
                  {formatPaiseToRupees(result.discount.monthlyCapPaise)} · used{' '}
                  {formatPaiseToRupees(result.discount.monthlyUsedPaise)} · reserved{' '}
                  {formatPaiseToRupees(result.discount.monthlyReservedPaise)} · remaining{' '}
                  {formatPaiseToRupees(result.discount.monthlyRemainingPaise)} →{' '}
                  {formatPaiseToRupees(result.discount.monthlyRemainingAfterPaise)} after this ride
                </p>
                <p className="mt-1 text-[11px] text-ink-mute">
                  Funding: {result.discount.funding} · base: {result.discount.base}
                </p>
              </Card>
            )}

            {result.cashback && (
              <Card>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>Legacy v2 cashback preview</CardTitle>
                  <Badge tone={result.cashback.totalCashbackPaise > 0 ? 'ok' : 'neutral'}>
                    {result.cashback.eligibleTierCode ?? 'Not unlocked yet'}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-ink-soft">
                  {result.cashback.rideCount} rides · {result.cashback.valueRideCount} worth ₹130+ ·{' '}
                  {result.cashback.passActive ? 'Pass active' : 'No Pass'} · total{' '}
                  {formatPaiseToRupees(result.cashback.totalCashbackPaise)}
                  {result.cashback.installmentsPaise.length
                    ? ` · installments ${result.cashback.installmentsPaise.map((value) => formatPaiseToRupees(value)).join(' / ')}`
                    : ''}
                </p>
                <p className="mt-1 text-[11px] text-ink-mute">
                  {result.cashback.unlockAfterRides !== undefined
                    ? `Unlocks after ${result.cashback.unlockAfterRides} rides`
                    : 'Unlock threshold from tier'}
                  {result.cashback.redemptionWindowStartRide !== undefined &&
                  result.cashback.redemptionWindowEndRide !== undefined
                    ? ` · applied on rides ${result.cashback.redemptionWindowStartRide}–${result.cashback.redemptionWindowEndRide}`
                    : ''}
                  {result.cashback.monthlyCashbackBudgetCapPaise !== undefined
                    ? ` · cashback cap ${formatPaiseToRupees(result.cashback.monthlyCashbackBudgetCapPaise)}`
                    : ''}
                </p>
              </Card>
            )}

            <Card>
              <CardTitle>Rule results</CardTitle>
              <div className="mt-3 space-y-2" data-testid="sim-rule-results">
                {result.rules.map((rule) => (
                  <div key={rule.code} className="rounded-xl border border-line p-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-ink">{rule.title}</p>
                        <p className="mt-0.5 text-[11px] text-ink-mute">
                          {rule.code} · {REWARD_PERIOD_LABELS[rule.periodType] ?? rule.periodType} ·{' '}
                          {REWARD_TYPE_LABELS[rule.rewardType] ?? rule.rewardType}
                        </p>
                      </div>
                      <Badge tone={rule.achieved ? 'ok' : 'warn'}>
                        {rule.achieved ? 'Achieved' : `${rule.progressPct}%`}
                      </Badge>
                    </div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full ${rule.achieved ? 'bg-brand-600' : 'bg-amber-500'}`}
                        style={{ width: `${Math.max(0, Math.min(100, rule.progressPct))}%` }}
                      />
                    </div>
                    <p className="mt-1.5 text-[11px] text-ink-soft">
                      {rule.metric === 'rating_avg'
                        ? `${rule.current}★ with ${result.metrics.ratedTrips}/${rule.minSample ?? 10} rated trips`
                        : `${rule.current} / ${rule.target}`}
                      {rule.achieved
                        ? ` · ${rule.estimatedFreeDayCredits > 0 ? `${rule.estimatedFreeDayCredits} free-day credit(s)` : formatPaiseToRupees(rule.estimatedPayoutPaise)}`
                        : ''}
                    </p>
                    {rule.gateMet === false && (
                      <p className="mt-1 text-[11px] font-semibold text-rose-700" data-testid={`sim-gate-failed-${rule.code}`}>
                        Anti-gaming gate failed
                        {rule.gateFailureReason ? `: ${rule.gateFailureReason.replace(/_/g, ' ')}` : ''}
                        {rule.acceptanceRateBps !== undefined && rule.minAcceptanceRateBps !== undefined
                          ? ` · acceptance ${rule.acceptanceRateBps / 100}% (min ${rule.minAcceptanceRateBps / 100}%)`
                          : ''}
                        {rule.cancelRateBps !== undefined && rule.maxCancelRateBps !== undefined
                          ? ` · cancel ${rule.cancelRateBps / 100}% (max ${rule.maxCancelRateBps / 100}%)`
                          : ''}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
