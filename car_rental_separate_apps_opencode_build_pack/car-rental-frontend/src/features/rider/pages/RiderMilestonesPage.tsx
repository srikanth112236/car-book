import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  RefreshCw,
  Target,
  Wallet,
} from 'lucide-react';
import {
  RiderApiError,
  riderAppApi,
} from '../api/rider-app.api';
import { RiderRewardsPanel } from '../components/RiderRewardsPanel';
import {
  formatRiderDate,
  formatRiderMoney,
  ledgerTypeLabel,
  milestoneCategoryLabel,
  readRiderToken,
  type RiderLedgerEntryView,
  type RiderMilestoneView,
  type RiderMilestonesView,
} from '../lib/rider-app-view';

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Could not load rider milestones.';
}

function milestoneProgressText(milestone: RiderMilestoneView): string {
  if (milestone.metric === 'rating') {
    const stars = Number(milestone.currentRating ?? milestone.current ?? 0);
    return `${stars} stars · ${Number(milestone.ratingCount ?? 0)}/${Number(milestone.ratingsRequired ?? 10)} ratings`;
  }
  return `${milestone.current} / ${milestone.target} ${milestone.unit}`;
}

/**
 * Rider milestones + incentives (Four-gaps Phase 3).
 *
 * Progress/badges are computed server-side from real completed-job counters,
 * the current IST week's real job_earning ledger entries and the rider's
 * rating counters. The incentives list shows only real admin-credited
 * `type:'incentive'` ledger entries; milestones never fabricate rewards.
 */
export function RiderMilestonesPage() {
  const [token] = useState(() => readRiderToken());
  const [data, setData] = useState<RiderMilestonesView | null>(null);
  const [incentives, setIncentives] = useState<RiderLedgerEntryView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const [milestones, nextIncentives] = await Promise.all([
        riderAppApi.getMilestones(token),
        riderAppApi.listIncentives(token, 1, 20).catch(() => []),
      ]);
      setData(milestones ?? null);
      setIncentives(Array.isArray(nextIncentives) ? nextIncentives : []);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const summary = data?.summary;
  const milestones = Array.isArray(data?.milestones) ? data!.milestones : [];
  const nextMilestone =
    milestones.find((item) => item.id === summary?.nextMilestoneId) ?? null;

  return (
    <div data-testid="rider-milestones-page" className="space-y-4">
      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
              <Award size={12} aria-hidden /> Milestones &amp; incentives
            </p>
            <h1 className="mt-0.5 text-lg font-extrabold">Your delivery milestones</h1>
            <p className="mt-1 text-[11px] leading-relaxed text-[#6c655c]">
              Progress comes from real completed deliveries, this week&apos;s job earnings and your
              customer rating. Badges are recognition only; incentives are real credits from your ledger.
            </p>
          </div>
          <button
            type="button"
            data-testid="rider-milestones-refresh"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-xl border border-[#e5e2dc] px-2.5 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-45"
          >
            <RefreshCw size={13} aria-hidden />
            Refresh
          </button>
        </div>

        {error ? (
          <p
            role="alert"
            data-testid="rider-milestones-error"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
          >
            <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </p>
        ) : null}

        {loading && !data ? (
          <p data-testid="rider-milestones-loading" className="mt-4 text-xs font-semibold text-[#6c655c]">
            Loading milestones and incentives...
          </p>
        ) : null}

        {data && summary ? (
          <>
            <div data-testid="rider-milestones-summary" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">
                  Completed jobs
                </p>
                <p data-testid="rider-milestones-completed-jobs" className="mt-1 font-extrabold">
                  {summary.completedJobs}
                </p>
              </div>
              <div className="rounded-xl border border-[#b9dfc6] bg-[#eef8f1] p-3">
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#1f6b3a]">
                  Achieved
                </p>
                <p data-testid="rider-milestones-achieved" className="mt-1 font-extrabold text-[#1f6b3a]">
                  {summary.achieved}/{summary.total}
                </p>
              </div>
              <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">
                  This week
                </p>
                <p data-testid="rider-milestones-weekly-jobs" className="mt-1 font-extrabold">
                  {summary.weeklyJobs} deliveries
                </p>
              </div>
              <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">
                  Rating
                </p>
                <p data-testid="rider-milestones-rating" className="mt-1 font-extrabold">
                  {summary.rating !== undefined ? `${summary.rating} ★` : 'Not rated yet'}
                </p>
              </div>
            </div>

            <div
              data-testid="rider-milestone-next"
              className="mt-3 rounded-xl border border-[#e5e2dc] bg-[#fffdf9] p-3 text-xs"
            >
              {nextMilestone ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 font-bold text-[#12201c]">
                      <Target size={14} aria-hidden className="text-[#0f5e4f]" />
                      Next milestone: {nextMilestone.title}
                    </p>
                    <span className="rounded-full border border-[#e5e2dc] px-2 py-0.5 text-[10px] font-bold">
                      {nextMilestone.progressPct}%
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#6c655c]">
                    {nextMilestone.description} {milestoneProgressText(nextMilestone)}
                  </p>
                  <div
                    role="progressbar"
                    aria-label={`Next milestone progress: ${nextMilestone.title}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={nextMilestone.progressPct}
                    data-testid="rider-milestone-next-progress"
                    className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#efede8]"
                  >
                    <div
                      className="h-full rounded-full bg-[#0f5e4f]"
                      style={{ width: `${Math.max(0, Math.min(100, nextMilestone.progressPct))}%` }}
                    />
                  </div>
                </>
              ) : (
                <p className="flex items-center gap-1.5 font-bold text-[#1f6b3a]">
                  <CheckCircle2 size={14} aria-hidden /> All current milestones achieved. New targets
                  will appear here as the programme expands.
                </p>
              )}
            </div>
          </>
        ) : null}
      </section>

      <RiderRewardsPanel token={token} onActivated={() => void load()} />

      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <h2 className="flex items-center gap-1.5 text-sm font-bold">
          <Award size={15} aria-hidden /> Milestones
        </h2>
        {!loading && data && milestones.length === 0 ? (
          <p data-testid="rider-milestones-empty" className="mt-2 text-xs text-[#6c655c]">
            No milestones are available for your account yet.
          </p>
        ) : (
          <div data-testid="rider-milestones-list" className="mt-3 space-y-2">
            {milestones.map((milestone) => (
              <article
                key={milestone.id}
                data-testid="rider-milestone-item"
                data-milestone-id={milestone.id}
                data-achieved={milestone.achieved ? 'true' : 'false'}
                data-progress-pct={String(milestone.progressPct)}
                className={`rounded-xl border p-3 text-xs ${
                  milestone.achieved
                    ? 'border-[#b9dfc6] bg-[#eef8f1]'
                    : 'border-[#e5e2dc] bg-white'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#837b6f]">
                      {milestoneCategoryLabel(milestone.category)}
                    </p>
                    <p className="mt-0.5 font-bold text-[#12201c]">{milestone.title}</p>
                    <p className="mt-0.5 text-[11px] text-[#6c655c]">{milestone.description}</p>
                  </div>
                  <span
                    data-testid={`rider-milestone-badge-${milestone.id}`}
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                      milestone.achieved
                        ? 'border-[#1f6b3a] bg-white text-[#1f6b3a]'
                        : 'border-[#e5e2dc] text-[#6c655c]'
                    }`}
                  >
                    {milestone.achieved ? `Achieved · ${milestone.badge}` : milestone.badge}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[#6c655c]">
                  <span data-testid={`rider-milestone-progress-text-${milestone.id}`}>
                    {milestoneProgressText(milestone)}
                  </span>
                  <span className="font-bold">{milestone.progressPct}%</span>
                </div>
                <div
                  role="progressbar"
                  aria-label={`${milestone.title} progress`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={milestone.progressPct}
                  data-testid={`rider-milestone-progress-${milestone.id}`}
                  className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#efede8]"
                >
                  <div
                    className={`h-full rounded-full ${
                      milestone.achieved ? 'bg-[#1f6b3a]' : 'bg-[#b78a2e]'
                    }`}
                    style={{ width: `${Math.max(0, Math.min(100, milestone.progressPct))}%` }}
                  />
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <h2 className="flex items-center gap-1.5 text-sm font-bold">
          <Wallet size={15} aria-hidden /> Incentives earned
        </h2>
        <p className="mt-1 text-[11px] leading-relaxed text-[#6c655c]">
          Only real admin-credited incentives from your append-only ledger appear here. Milestone
          badges do not create automatic payouts or credits.
        </p>
        {incentives.length === 0 ? (
          <p data-testid="rider-incentives-empty" className="mt-3 text-xs text-[#6c655c]">
            No incentives credited yet.
          </p>
        ) : (
          <ul data-testid="rider-incentives-list" className="mt-3 divide-y divide-[#efede8]">
            {incentives.map((entry) => {
              const amount = Number(entry.amount) || 0;
              return (
                <li
                  key={entry.entryId}
                  data-testid="rider-incentive-item"
                  data-entry-id={entry.entryId}
                  className="flex items-start justify-between gap-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold">{ledgerTypeLabel(entry.type)}</p>
                    <p className="text-[11px] text-[#555]">
                      {entry.description || 'Incentive credited'}
                    </p>
                    <p className="mt-0.5 text-[10px] text-[#837b6f]">
                      {formatRiderDate(entry.createdAt, true)}
                      {entry.snapshot?.incentiveType
                        ? ` · ${String(entry.snapshot.incentiveType)}`
                        : ''}
                    </p>
                  </div>
                  <p className="shrink-0 font-extrabold text-[#1f6b3a]">
                    +{formatRiderMoney(Math.abs(amount))}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-[11px] font-semibold">
          <Link
            to="/rider/earnings"
            data-testid="rider-milestones-earnings-link"
            className="text-[#1f6b3a] underline underline-offset-2"
          >
            View full earnings &amp; ledger
          </Link>
        </p>
      </section>
    </div>
  );
}
