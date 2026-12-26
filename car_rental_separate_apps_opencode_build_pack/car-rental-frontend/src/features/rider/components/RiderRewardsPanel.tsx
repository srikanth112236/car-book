import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Clock,
  Gift,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import {
  RiderApiError,
  newRiderIdempotencyKey,
  riderAppApi,
  type RiderCommissionCurrentView,
  type RiderFreeDayActivationResultView,
  type RiderFreeDayWalletView,
  type RiderRewardGrantView,
  type RiderRewardRuleProgressView,
  type RiderRewardsSnapshotView,
} from '../api/rider-app.api';
import { formatRiderDate } from '../lib/rider-app-view';

type TabKey = 'daily' | 'weekly' | 'monthly' | 'long_term' | 'wallet';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'long_term', label: 'Long-term' },
  { key: 'wallet', label: 'Wallet' },
];

const POLL_MS = 60_000;
const EMPTY_RULES: RiderRewardRuleProgressView[] = [];

function formatPaise(paise: unknown): string {
  const safe = Number.isFinite(Number(paise)) ? Math.round(Number(paise)) : 0;
  const hasFraction = safe % 100 !== 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: hasFraction ? 2 : 0,
  }).format(safe / 100);
}

function formatRate(rateBps: unknown): string {
  const pct = Math.round((Number(rateBps || 0) / 100) * 10) / 10;
  return `${pct}%`;
}

function formatReward(input: { rewardType?: string; rewardValuePaise?: number; rewardDays?: number }): string {
  if (String(input.rewardType ?? '') === 'commission_free_day') {
    const days = Math.max(1, Math.floor(Number(input.rewardDays || 1)));
    return `${days} free-day credit${days === 1 ? '' : 's'}`;
  }
  return formatPaise(input.rewardValuePaise ?? 0);
}

function categoryForPeriod(periodType: unknown): TabKey {
  const value = String(periodType ?? '').toLowerCase();
  if (value === 'week') return 'weekly';
  if (value === 'month') return 'monthly';
  if (value === 'quarter' || value === 'half_year' || value === 'year') return 'long_term';
  return 'daily';
}

function ruleProgressText(rule: RiderRewardRuleProgressView): string {
  const metric = String(rule.metric ?? '').toLowerCase();
  const current = Number(rule.current || 0);
  const target = Number(rule.target || 0);
  if (metric === 'rating_avg') {
    const minSample = Math.max(0, Math.floor(Number(rule.minSample || 0)));
    return `${current.toFixed(2)} stars · ${
      minSample > 0
        ? rule.sampleMet
          ? `${minSample} rated trips met`
          : `needs ${minSample} rated trips`
        : 'rated trips'
    }`;
  }
  if (metric === 'completed_trips') return `${Math.floor(current)} / ${Math.floor(target)} trips`;
  if (metric === 'active_days') return `${Math.floor(current)} / ${Math.floor(target)} active days`;
  if (metric === 'streak_days') return `${Math.floor(current)} / ${Math.floor(target)} streak days`;
  return `${Math.floor(current)} / ${Math.floor(target)}`;
}

function freeDayExpiryLabel(expiresAt: unknown, nowMs: number = Date.now()): string {
  const raw = String(expiresAt ?? '').trim();
  if (!raw) return 'No expiry';
  const target = new Date(raw).getTime();
  if (!Number.isFinite(target)) return 'No expiry';
  const diff = target - nowMs;
  if (diff <= 0) return 'Expired';
  if (diff >= 86_400_000) {
    const days = Math.ceil(diff / 86_400_000);
    return `Expires in ${days} day${days === 1 ? '' : 's'}`;
  }
  return `Expires in ${Math.max(1, Math.ceil(diff / 3_600_000))}h`;
}

function ruleGateView(rule: RiderRewardRuleProgressView): {
  met: boolean;
  acceptance?: string;
  cancel?: string;
  failure?: string;
} | null {
  const hasAcceptance =
    rule.minAcceptanceRateBps !== undefined || rule.acceptanceRateBps !== undefined;
  const hasCancel = rule.maxCancelRateBps !== undefined || rule.cancelRateBps !== undefined;
  if (!hasAcceptance && !hasCancel) return null;
  const acceptanceRateBps = Number(rule.acceptanceRateBps ?? 10_000);
  const cancelRateBps = Number(rule.cancelRateBps ?? 0);
  const met =
    rule.gateMet !== undefined
      ? rule.gateMet === true
      : (rule.minAcceptanceRateBps === undefined ||
          acceptanceRateBps >= Number(rule.minAcceptanceRateBps)) &&
        (rule.maxCancelRateBps === undefined || cancelRateBps <= Number(rule.maxCancelRateBps));
  const acceptance =
    rule.minAcceptanceRateBps !== undefined
      ? `Acceptance ${formatRate(acceptanceRateBps)} (min ${formatRate(rule.minAcceptanceRateBps)})`
      : undefined;
  const cancel =
    rule.maxCancelRateBps !== undefined
      ? `Cancels ${formatRate(cancelRateBps)} (max ${formatRate(rule.maxCancelRateBps)})`
      : undefined;
  const failure = met
    ? undefined
    : rule.gateFailureReason === 'acceptance_rate_below_min'
      ? 'Acceptance below minimum'
      : rule.gateFailureReason === 'cancel_rate_above_max'
        ? 'Cancel rate above maximum'
        : 'Anti-gaming gate not met';
  return { met, acceptance, cancel, failure };
}

function resetLabel(resetsAt: unknown, countdownSeconds: unknown): string {
  const target = new Date(String(resetsAt ?? '')).getTime();
  const seconds = Number.isFinite(target)
    ? Math.max(0, Math.floor((target - Date.now()) / 1000))
    : Math.max(0, Math.floor(Number(countdownSeconds || 0)));
  if (seconds <= 0) return 'Resets now';
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return `Resets in ${days}d ${hours}h`;
  if (hours > 0) return `Resets in ${hours}h ${minutes}m`;
  if (minutes > 0) return `Resets in ${minutes}m`;
  return 'Resets in <1m';
}

function slabProgress(commission: RiderCommissionCurrentView | undefined) {
  const slabs = Array.isArray(commission?.slabs) ? commission!.slabs! : [];
  const currentSlab =
    slabs.find((tier) => tier.current) ??
    slabs.find((tier) => Number(tier.slab) === Number(commission?.slabNumber));
  if (!currentSlab) return { pct: 0, hint: 'Slab data unavailable' };
  const nextSlab = slabs.find((tier) => Number(tier.slab) === Number(currentSlab.slab) + 1);
  if (!nextSlab) {
    return {
      pct: 100,
      hint: commission?.freeDayActive
        ? 'Free day active — 0% commission today'
        : 'Lowest marginal slab active today',
    };
  }
  const ridesToNextSlab =
    commission?.ridesToNextSlab !== undefined && commission?.ridesToNextSlab !== null
      ? Math.max(0, Math.floor(Number(commission.ridesToNextSlab)))
      : undefined;
  const span = Math.max(1, Number(nextSlab.fromRide) - Number(currentSlab.fromRide));
  const completed =
    ridesToNextSlab !== undefined
      ? Math.max(0, span - ridesToNextSlab)
      : Math.max(0, Number(commission?.todayCount || 0) - (Number(currentSlab.fromRide) - 1));
  const pct = Math.max(0, Math.min(100, Math.round((Math.min(span, completed) / span) * 100)));
  if (commission?.freeDayActive) {
    return { pct, hint: 'Free day active — 0% commission today' };
  }
  const nextRate = formatRate(nextSlab.rateBps);
  const hint =
    ridesToNextSlab !== undefined && ridesToNextSlab > 0
      ? `${ridesToNextSlab} more trip${ridesToNextSlab === 1 ? '' : 's'} to ${nextRate} slab`
      : ridesToNextSlab === 0
        ? `Next trip moves to the ${nextRate} slab`
        : `Next slab at ${nextRate}`;
  return { pct, hint };
}

function usedDaysFromWallet(wallet: RiderFreeDayWalletView | null) {
  const map = new Map<string, number>();
  for (const activation of Array.isArray(wallet?.activations) ? wallet!.activations! : []) {
    if (String(activation.status ?? '').toLowerCase() !== 'closed') continue;
    const date = String(activation.istDate ?? '').trim();
    if (!date) continue;
    map.set(date, Math.max(Number(activation.commissionSavedPaise || 0), map.get(date) ?? 0));
  }
  for (const credit of Array.isArray(wallet?.history) ? wallet!.history! : []) {
    if (String(credit.status ?? '').toLowerCase() !== 'used') continue;
    const date = String(credit.usedIstDate ?? '').trim();
    if (!date) continue;
    map.set(date, Math.max(Number(credit.commissionSavedPaise || 0), map.get(date) ?? 0));
  }
  return [...map.entries()]
    .map(([istDate, savedPaise]) => ({ istDate, savedPaise }))
    .sort((a, b) => b.istDate.localeCompare(a.istDate));
}

function grantTitle(grant: RiderRewardGrantView, rules: RiderRewardRuleProgressView[]): string {
  const match = rules.find((rule) => rule.ruleId === grant.ruleId);
  if (match?.title) return match.title;
  const raw = String(grant.ruleCode ?? '').trim();
  if (!raw) return 'Reward unlocked';
  return raw
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function RiderRewardsPanel({
  token,
  onActivated,
}: {
  token: string | null;
  onActivated?: () => void;
}) {
  const [snapshot, setSnapshot] = useState<RiderRewardsSnapshotView | null>(null);
  const [wallet, setWallet] = useState<RiderFreeDayWalletView | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    if (typeof window === 'undefined') return 'daily';
    const requested = new URLSearchParams(window.location.search).get('tab');
    return requested === 'wallet' ? 'wallet' : 'daily';
  });
  const [confirmActivate, setConfirmActivate] = useState(false);
  const [activating, setActivating] = useState(false);
  const [activationResult, setActivationResult] = useState<RiderFreeDayActivationResultView | null>(
    null,
  );
  const [activationError, setActivationError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const activationKeyRef = useRef<string | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!token) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [nextSnapshot, nextWallet] = await Promise.all([
          riderAppApi.getRewardsSnapshot(token).catch(() => null),
          riderAppApi.getFreeDayWallet(token).catch(() => null),
        ]);
        if (nextSnapshot) setSnapshot(nextSnapshot);
        if (nextWallet) setWallet(nextWallet);
        setError(
          nextSnapshot
            ? null
            : 'Rewards programme is not available for your account yet. Legacy milestones below still work.',
        );
      } catch (err) {
        setError(err instanceof RiderApiError ? err.message : 'Could not load rewards snapshot.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // 60s poll + foreground refetch while the rewards page is visible.
  useEffect(() => {
    if (!token) return undefined;
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, POLL_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void load(true);
    };
    const onFocus = () => void load(true);
    const onRewardsPush = (event: Event) => {
      const payload = (event as CustomEvent)?.detail as Record<string, unknown> | undefined;
      const name = String(payload?.event ?? payload?.type ?? '').toLowerCase();
      const isRewardsEvent =
        !name ||
        name.startsWith('milestone.') ||
        name.startsWith('commission.') ||
        name.startsWith('savings.') ||
        name.includes('free_day') ||
        name.includes('reward');
      if (isRewardsEvent && document.visibilityState === 'visible') void load(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('wh:ride-push-received', onRewardsPush);
    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('wh:ride-push-received', onRewardsPush);
    };
  }, [load, token]);

  useEffect(() => {
    const id = window.setInterval(() => setTick((value) => value + 1), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const commission = snapshot?.commission ?? undefined;
  const rules = snapshot?.rules ?? EMPTY_RULES;
  const grouped = useMemo(() => {
    const groups: Record<TabKey, RiderRewardRuleProgressView[]> = {
      daily: [],
      weekly: [],
      monthly: [],
      long_term: [],
      wallet: [],
    };
    for (const rule of rules) {
      const category = categoryForPeriod(rule.periodType);
      if (category !== 'wallet') groups[category].push(rule);
    }
    return groups;
  }, [rules]);

  const freeDays = wallet ?? snapshot?.freeDays ?? null;
  const availableCount = Math.max(
    Number(freeDays?.availableCount ?? 0),
    Array.isArray(freeDays?.availableCredits) ? freeDays!.availableCredits!.length : 0,
  );
  const freeDayActive = Boolean(freeDays?.activeToday) || Boolean(commission?.freeDayActive);
  const savedTodayPaise = Number(freeDays?.activeToday?.commissionSavedPaise ?? 0);
  const usedDays = useMemo(() => usedDaysFromWallet(freeDays), [freeDays]);
  const availableCredits = Array.isArray(freeDays?.availableCredits) ? freeDays!.availableCredits! : [];
  const nextExpiresAt = availableCredits
    .map((credit) => credit.expiresAt)
    .filter((value): value is string => Boolean(value) && Number.isFinite(new Date(String(value)).getTime()))
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0];
  const expiringSoonCount = availableCredits.filter((credit) => {
    const at = new Date(String(credit.expiresAt ?? '')).getTime();
    return Number.isFinite(at) && at - Date.now() <= 14 * 86_400_000;
  }).length;
  const progress = slabProgress(commission);
  const grants = Array.isArray(snapshot?.recentGrants) ? snapshot!.recentGrants! : [];

  const openActivate = () => {
    activationKeyRef.current = newRiderIdempotencyKey();
    setActivationError(null);
    setActivationResult(null);
    setConfirmActivate(true);
  };

  const cancelActivate = () => {
    if (activating) return;
    activationKeyRef.current = null;
    setActivationError(null);
    setConfirmActivate(false);
  };

  const confirmActivation = async () => {
    if (!token || activating) return;
    if (!activationKeyRef.current) activationKeyRef.current = newRiderIdempotencyKey();
    setActivating(true);
    setActivationError(null);
    try {
      const result = await riderAppApi.activateFreeDay(token, activationKeyRef.current);
      setActivationResult(result ?? { ok: true });
      setConfirmActivate(false);
      activationKeyRef.current = null;
      await load(true);
      onActivated?.();
    } catch (err) {
      setActivationError(
        err instanceof RiderApiError ? err.message : 'Could not activate free day. Please retry.',
      );
    } finally {
      setActivating(false);
    }
  };

  const renderRuleCards = (list: RiderRewardRuleProgressView[], emptyLabel: string) => {
    if (list.length === 0) {
      return (
        <p data-testid="rider-rewards-rules-empty" className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3 text-xs text-[#6c655c]">
          {emptyLabel}
        </p>
      );
    }
    return (
      <div data-testid="rider-rewards-rules-list" className="grid gap-2">
        {list.map((rule) => {
          const pct = Math.max(0, Math.min(100, Math.round(Number(rule.progressPct || 0))));
          const gate = ruleGateView(rule);
          return (
            <article
              key={rule.ruleId || rule.code}
              data-testid={`rider-reward-rule-${rule.code}`}
              className={`rounded-xl border p-3 text-xs ${
                rule.achieved ? 'border-[#b9dfc6] bg-[#eef8f1]' : 'border-[#e5e2dc] bg-white'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold text-[#12201c]">{rule.title}</p>
                  {rule.description ? (
                    <p className="mt-0.5 text-[11px] text-[#6c655c]">{rule.description}</p>
                  ) : null}
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    rule.achieved
                      ? 'bg-[#1f6b3a] text-white'
                      : 'border border-[#e5e2dc] bg-[#faf9f6] text-[#555]'
                  }`}
                >
                  {rule.achieved ? 'Achieved' : `${pct}%`}
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[#6c655c]">
                <span>{ruleProgressText(rule)}</span>
                <span className="font-extrabold text-[#1f6b3a]">{formatReward(rule)}</span>
              </div>
              <div
                role="progressbar"
                aria-label={`${rule.title} progress`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
                className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#efede8]"
              >
                <div
                  className="h-full rounded-full bg-[#0f5e4f]"
                  style={{ width: `${pct}%` }}
                />
              </div>
              {gate ? (
                <div
                  data-testid={`rider-reward-gate-${rule.code}`}
                  className={`mt-2 rounded-lg border px-2 py-1.5 text-[10.5px] ${
                    gate.met
                      ? 'border-[#b9dfc6] bg-[#eef8f1] text-[#1f6b3a]'
                      : 'border-[#e6c9c4] bg-[#fbeeeb] text-[#8a2f25]'
                  }`}
                >
                  <p className="font-bold">
                    {gate.met ? 'Anti-gaming gates eligible' : gate.failure ?? 'Anti-gaming gate not met'}
                  </p>
                  {gate.acceptance ? <p className="mt-0.5">{gate.acceptance}</p> : null}
                  {gate.cancel ? <p>{gate.cancel}</p> : null}
                </div>
              ) : null}
              <div className="mt-2 flex items-center justify-between gap-2 text-[10.5px] text-[#837b6f]">
                <span className="flex items-center gap-1">
                  <Clock size={11} aria-hidden />
                  {resetLabel(rule.resetsAt, rule.countdownSeconds)}
                </span>
                {rule.grantStatus ? (
                  <span className="font-bold text-[#1f6b3a]">
                    {rule.grantStatus.charAt(0).toUpperCase() + rule.grantStatus.slice(1)}
                  </span>
                ) : rule.achieved ? (
                  <span>Credit after verification</span>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    );
  };

  return (
    <section
      data-testid="rider-rewards-panel"
      className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
            <Award size={12} aria-hidden /> Kwiqdo rewards
          </p>
          <h2 className="mt-0.5 text-lg font-extrabold">Slabs, bonuses &amp; free days</h2>
          <p className="mt-1 text-[11px] leading-relaxed text-[#6c655c]">
            Server-tracked commission slabs, milestone progress and commission-free day credits.
            {snapshot?.asOf ? ` As of ${formatRiderDate(snapshot.asOf, true)}.` : ''}
          </p>
        </div>
        <button
          type="button"
          data-testid="rider-rewards-refresh"
          onClick={() => void load(true)}
          disabled={refreshing}
          className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[#e5e2dc] px-3 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-45"
        >
          <RefreshCw size={13} aria-hidden /> Refresh
        </button>
      </div>

      {loading && !snapshot ? (
        <p data-testid="rider-rewards-loading" className="mt-4 text-xs font-semibold text-[#6c655c]">
          Loading rewards snapshot...
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          data-testid="rider-rewards-error"
          className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
        >
          <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}

      {activationResult?.ok ? (
        <p
          data-testid="rider-rewards-activation-success"
          className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs text-[#1f6b3a]"
        >
          <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>
            Free day activated for today (IST) — 0% commission.
            {Number(activationResult.retroRefundPaise || 0) > 0
              ? ` ${formatPaise(activationResult.retroRefundPaise)} refunded for earlier trips today.`
              : ''}
          </span>
        </p>
      ) : null}

      {snapshot ? (
        <>
          <div className="mt-4 grid gap-2 sm:grid-cols-3">
            <div className="rounded-xl border border-[#b9dfc6] bg-[#eef8f1] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#1f6b3a]">
                Total rewards earned
              </p>
              <p
                data-testid="rider-rewards-total-earned"
                className="mt-1 text-xl font-extrabold tabular-nums text-[#12201c]"
              >
                {formatPaise(snapshot.totalEarnedPaise ?? 0)}
              </p>
              <p className="mt-1 text-[10.5px] text-[#555]">
                {formatPaise(snapshot.bonusEarnedPaise ?? 0)} bonuses ·{' '}
                {formatPaise(snapshot.commissionSavedPaise ?? 0)} free-day saved
              </p>
            </div>
            <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">
                Trips today
              </p>
              <p className="mt-1 text-xl font-extrabold tabular-nums">
                {Number(commission?.todayCount ?? 0)}
              </p>
              <p className="mt-1 text-[10.5px] text-[#555]">
                {commission?.freeDayActive
                  ? '0% free day active'
                  : `Next trip #${Number(commission?.nextTripNumber ?? 1)} → ${formatRate(
                      commission?.rateBps,
                    )}`}
              </p>
            </div>
            <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">
                Free-day credits
              </p>
              <p
                data-testid="rider-rewards-free-day-credits"
                className="mt-1 text-xl font-extrabold tabular-nums"
              >
                {availableCount}
              </p>
              <p className="mt-1 text-[10.5px] text-[#555]">
                {freeDayActive
                  ? `Active today${savedTodayPaise > 0 ? ` · ${formatPaise(savedTodayPaise)} saved` : ''}`
                  : availableCount > 0
                    ? `${freeDayExpiryLabel(nextExpiresAt)} · activate anytime`
                    : 'Earn at 400 monthly trips'}
              </p>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Rewards categories"
            className="mt-4 flex gap-1.5 overflow-x-auto pb-1"
          >
            {TABS.map((tab) => {
              const selected = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={`rider-rewards-tab-${tab.key}`}
                  onClick={() => setActiveTab(tab.key)}
                  className={`min-h-[44px] shrink-0 rounded-full px-4 text-xs font-extrabold ${
                    selected
                      ? 'bg-[#0f5e4f] text-white'
                      : 'border border-[#e5e2dc] bg-white text-[#555]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="mt-3 space-y-3">
            {activeTab === 'daily' ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-[#12201c]">Today&apos;s commission slabs</p>
                    <span className="rounded-full bg-[#fef3c7] px-2 py-0.5 text-[10px] font-extrabold text-[#92400e]">
                      {commission?.freeDayActive ? '0% free day' : `${formatRate(commission?.rateBps)} next trip`}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="Daily commission slab progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progress.pct}
                    className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#efede8]"
                  >
                    <div
                      className="h-full rounded-full bg-[#0f5e4f]"
                      style={{ width: `${progress.pct}%` }}
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] font-semibold text-[#555]">{progress.hint}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(commission?.slabs ?? []).map((tier) => (
                      <span
                        key={tier.slab}
                        className={`rounded-lg border px-2 py-1 text-[10.5px] font-bold ${
                          tier.current
                            ? 'border-[#071A14] bg-[#071A14] text-white'
                            : 'border-[#e5e2dc] bg-white text-[#555]'
                        }`}
                      >
                        {tier.toRide === null || tier.toRide === undefined
                          ? `${tier.fromRide}+`
                          : `${tier.fromRide}–${tier.toRide}`}{' '}
                        → {formatRate(tier.rateBps)}
                      </span>
                    ))}
                  </div>
                  <p className="mt-2 flex items-center gap-1 text-[10.5px] text-[#837b6f]">
                    <Clock size={11} aria-hidden />
                    {resetLabel(snapshot.nextResetAt, undefined) || 'Resets at IST midnight'} ·
                    Marginal per trip (trip #11 pays 12%, earlier trips keep 15%).
                  </p>
                </div>

                {freeDayActive ? (
                  <div className="flex items-start gap-2 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] p-3 text-xs text-[#1f6b3a]">
                    <CheckCircle2 size={16} aria-hidden className="mt-0.5 shrink-0" />
                    <div>
                      <p className="font-bold">Commission-free day active</p>
                      <p className="mt-0.5 text-[11px]">
                        0% commission on every trip today
                        {savedTodayPaise > 0 ? ` · ${formatPaise(savedTodayPaise)} saved so far` : ''}.
                      </p>
                    </div>
                  </div>
                ) : confirmActivate ? (
                  <div
                    data-testid="rider-rewards-activation-confirm"
                    className="rounded-xl border border-[#e5e2dc] bg-[#fffdf9] p-3 text-xs"
                  >
                    <p className="font-bold text-[#12201c]">Activate a commission-free day?</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-[#6c655c]">
                      Every trip you complete today (IST) will have 0% commission. Trips already
                      completed today are refunded automatically. {availableCount} credit
                      {availableCount === 1 ? '' : 's'} available
                      {nextExpiresAt ? ` · ${freeDayExpiryLabel(nextExpiresAt)}` : ''}. Credits expire
                      90 days after they are granted.
                    </p>
                    {activationError ? (
                      <p role="alert" className="mt-2 text-[11px] font-semibold text-[#b91c1c]">
                        {activationError}
                      </p>
                    ) : null}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        data-testid="rider-rewards-activation-confirm-button"
                        onClick={() => void confirmActivation()}
                        disabled={activating || availableCount <= 0}
                        className="min-h-[44px] rounded-full bg-[#0f5e4f] px-4 text-xs font-extrabold text-white disabled:opacity-45"
                      >
                        {activating ? 'Activating...' : 'Activate today → 0% commission'}
                      </button>
                      <button
                        type="button"
                        onClick={cancelActivate}
                        disabled={activating}
                        className="min-h-[44px] rounded-full border border-[#e5e2dc] px-4 text-xs font-bold text-[#555] disabled:opacity-45"
                      >
                        Not now
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-[#e5e2dc] bg-white p-3 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-[#12201c]">Activate a commission-free day</p>
                        <p className="mt-0.5 text-[11px] text-[#6c655c]">
                          Covers every completed trip today at 0% · earlier trips refunded
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-[#eef8f1] px-2 py-0.5 text-[10px] font-extrabold text-[#1f6b3a]">
                        {availableCount} left
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid="rider-rewards-activate-button"
                      onClick={openActivate}
                      disabled={availableCount <= 0}
                      className="mt-3 min-h-[44px] w-full rounded-full bg-[#0f5e4f] px-4 text-xs font-extrabold text-white disabled:opacity-45"
                    >
                      {availableCount > 0
                        ? 'Activate today → 0% commission'
                        : 'No credits available yet'}
                    </button>
                  </div>
                )}
              </div>
            ) : activeTab === 'weekly' ? (
              renderRuleCards(grouped.weekly, 'No weekly targets are active for your company programme.')
            ) : activeTab === 'monthly' ? (
              renderRuleCards(grouped.monthly, 'No monthly targets are active for your company programme.')
            ) : activeTab === 'long_term' ? (
              renderRuleCards(grouped.long_term, 'No long-term targets are active for your company programme.')
            ) : (
              <div className="space-y-3 text-xs">
                <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 font-bold text-[#12201c]">
                      <Gift size={14} aria-hidden className="text-[#0f5e4f]" /> Free-day wallet
                    </p>
                    <span className="rounded-full bg-[#eef8f1] px-2 py-0.5 text-[10px] font-extrabold text-[#1f6b3a]">
                      {availableCount} available
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#6c655c]">
                    {formatPaise(freeDays?.totalCommissionSavedPaise ?? 0)} saved with free days so far.
                  </p>
                  <p className="mt-1 text-[11px] text-[#6c655c]">
                    {availableCount > 0
                      ? `${availableCount} credit${availableCount === 1 ? '' : 's'} available · ${freeDayExpiryLabel(nextExpiresAt)}${
                          expiringSoonCount > 0 ? ` · ${expiringSoonCount} expiring soon` : ''
                        }. Credits expire 90 days after grant.`
                      : 'No free-day credits available yet. Earn at 400 trips in a month (or 1,300 in a quarter).'}
                  </p>
                  {usedDays.length > 0 ? (
                    <ul className="mt-2 divide-y divide-[#efede8]">
                      {usedDays.slice(0, 5).map((day) => (
                        <li key={day.istDate} className="flex items-center justify-between py-1.5">
                          <span className="font-semibold text-[#12201c]">{day.istDate}</span>
                          <span className="font-bold text-[#1f6b3a]">
                            {formatPaise(day.savedPaise)} saved
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-[11px] text-[#837b6f]">No free days used yet.</p>
                  )}
                </div>

                <div className="rounded-xl border border-[#e5e2dc] bg-white p-3">
                  <p className="flex items-center gap-1.5 font-bold text-[#12201c]">
                    <Wallet size={14} aria-hidden className="text-[#0f5e4f]" /> Unlocked rewards
                  </p>
                  {grants.length === 0 ? (
                    <p className="mt-2 text-[11px] text-[#837b6f]">
                      No rewards unlocked yet. Progress updates automatically after every completed
                      trip.
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-[#efede8]">
                      {grants.slice(0, 10).map((grant) => (
                        <li
                          key={grant.grantId}
                          className="flex items-start justify-between gap-2 py-2"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-[#12201c]">{grantTitle(grant, rules)}</p>
                            <p className="mt-0.5 text-[10.5px] text-[#837b6f]">
                              {grant.periodKey || grant.periodType || ''}
                              {grant.grantedAt || grant.createdAt
                                ? ` · ${formatRiderDate(grant.grantedAt || grant.createdAt)}`
                                : ''}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="font-extrabold text-[#1f6b3a]">{formatReward(grant)}</p>
                            <p className="text-[10px] font-semibold text-[#837b6f]">
                              {String(grant.status ?? 'recorded')}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
