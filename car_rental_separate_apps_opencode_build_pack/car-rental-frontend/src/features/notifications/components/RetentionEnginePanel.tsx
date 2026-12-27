import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { useToast } from '@/shared/components/feedback/Toast';
import {
  retentionEngineApi,
  type RetentionSimulateInput,
  type RetentionSimulateResult,
} from '../api/ops.api';

const SEGMENT_TONES: Record<string, 'ok' | 'info' | 'warn' | 'danger' | 'neutral'> = {
  vip: 'ok',
  habitual: 'info',
  new: 'info',
  cooling: 'warn',
  at_risk: 'danger',
  dormant: 'danger',
};

function fmtDate(value?: string | null): string {
  if (!value) return 'Never';
  const d = new Date(value);
  return Number.isFinite(d.getTime())
    ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'Never';
}

export function RetentionEnginePanel() {
  const toast = useToast();
  const qc = useQueryClient();

  const overview = useQuery({
    queryKey: ['superadmin', 'retention-overview'],
    queryFn: () => retentionEngineApi.overview(),
    retry: false,
  });

  const [enabled, setEnabled] = useState(false);
  const [dryRun, setDryRun] = useState(true);
  const [rolloutPct, setRolloutPct] = useState(100);
  const [weeklyBudgetCapRs, setWeeklyBudgetCapRs] = useState(5000);
  const [cronIntervalMinutes, setCronIntervalMinutes] = useState(30);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);

  // Simulator state
  const [sim, setSim] = useState<RetentionSimulateInput>({
    audience: 'customer',
    accountAgeDays: 45,
    daysSinceLastActivity: 5,
    tripsLast30Days: 4,
    valueLast30Days: 1800,
    online: false,
    inActiveRide: false,
    idleMinutes: 25,
    dailyTargetRs: 1500,
    earnedTodayRs: 1150,
    zeroCancelStreakDays: 4,
    priceSensitive: true,
    ignoredLast7Days: 1,
    dismissedLast7Days: 0,
    appNotificationsMuted: false,
    promoChannelMuted: false,
    weeklyPromoSpentRs: 1200,
    weeklyBudgetCapRs: 5000,
    appForeground: false,
    socketConnected: false,
    whatsappOptedIn: true,
    localHour: 18,
  });
  const [simResult, setSimResult] = useState<RetentionSimulateResult | null>(null);
  const [simulating, setSimulating] = useState(false);

  useEffect(() => {
    const cfg = overview.data?.config;
    if (!cfg) return;
    setEnabled(Boolean(cfg.enabled));
    setDryRun(Boolean(cfg.dryRun));
    setRolloutPct(Number(cfg.rolloutPct ?? 100));
    setWeeklyBudgetCapRs(Number(cfg.weeklyBudgetCapRs ?? 5000));
    setCronIntervalMinutes(Number(cfg.cronIntervalMinutes ?? 30));
  }, [overview.data?.config]);

  async function saveConfig() {
    setSaving(true);
    try {
      await retentionEngineApi.updateConfig({
        enabled,
        dryRun,
        rolloutPct: Number(rolloutPct),
        weeklyBudgetCapRs: Number(weeklyBudgetCapRs),
        cronIntervalMinutes: Number(cronIntervalMinutes),
      });
      toast('Retention engine settings saved', 'ok');
      await qc.invalidateQueries({ queryKey: ['superadmin', 'retention-overview'] });
    } catch (e: any) {
      toast(e?.message || 'Failed to save settings', 'danger');
    } finally {
      setSaving(false);
    }
  }

  async function runSweep(forceDryRun?: boolean) {
    setRunning(true);
    try {
      const res = await retentionEngineApi.runNow({
        dryRun: typeof forceDryRun === 'boolean' ? forceDryRun : dryRun,
        limit: 50,
      });
      if (!res.success) {
        toast(res.message || 'Sweep did not run', 'danger');
      } else {
        const s = res.summary || {};
        toast(
          `Sweep complete (${s.dryRun ? 'Dry Run' : 'Live'}): scanned ${s.scanned ?? 0}, matched ${s.matched ?? 0}, sent ${s.dispatched ?? 0}`,
          'ok',
        );
      }
      await qc.invalidateQueries({ queryKey: ['superadmin', 'retention-overview'] });
    } catch (e: any) {
      toast(e?.message || 'Failed to run sweep', 'danger');
    } finally {
      setRunning(false);
    }
  }

  async function runSimulation() {
    setSimulating(true);
    try {
      const res = await retentionEngineApi.simulate(sim);
      setSimResult(res);
    } catch (e: any) {
      toast(e?.message || 'Simulation failed', 'danger');
    } finally {
      setSimulating(false);
    }
  }

  if (overview.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (overview.isError) {
    return (
      <ErrorState
        error={overview.error}
        onRetry={() => overview.refetch()}
      />
    );
  }

  const data = overview.data!;
  const funnel = data.funnel;
  const segments = Object.entries(data.segments || {}).sort((a, b) => b[1] - a[1]);

  return (
    <div className="space-y-6">
      {/* Control Card */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <CardTitle>Retention & Growth Engine (R1–R7)</CardTitle>
            <p className="mt-1 text-xs text-neutral-500">
              Last run: {fmtDate(data.config.lastRunAt)} · Weekly promo spent: ₹
              {Math.round(data.config.weeklyPromoSpentRs || 0)} / ₹
              {Math.round(data.config.weeklyBudgetCapRs || 0)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={data.config.enabled ? 'ok' : 'neutral'}>
              {data.config.enabled ? 'Cron Active' : 'Cron Paused'}
            </Badge>
            <Badge tone={data.config.dryRun ? 'warn' : 'info'}>
              {data.config.dryRun ? 'Dry Run' : 'Live Dispatch'}
            </Badge>
          </div>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-5">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded"
            />
            <span>Enable Cron</span>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={dryRun}
              onChange={(e) => setDryRun(e.target.checked)}
              className="h-4 w-4 rounded"
            />
            <span>Dry Run (safe)</span>
          </label>
          <label className="text-xs">
            <span className="text-neutral-500">Rollout %</span>
            <input
              type="number"
              min={0}
              max={100}
              value={rolloutPct}
              onChange={(e) => setRolloutPct(Number(e.target.value))}
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1 text-sm"
            />
          </label>
          <label className="text-xs">
            <span className="text-neutral-500">Weekly Budget (₹)</span>
            <input
              type="number"
              min={0}
              value={weeklyBudgetCapRs}
              onChange={(e) => setWeeklyBudgetCapRs(Number(e.target.value))}
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1 text-sm"
            />
          </label>
          <label className="text-xs">
            <span className="text-neutral-500">Interval (min)</span>
            <input
              type="number"
              min={5}
              max={1440}
              value={cronIntervalMinutes}
              onChange={(e) => setCronIntervalMinutes(Number(e.target.value))}
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1 text-sm"
            />
          </label>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={saveConfig} disabled={saving}>
            {saving ? 'Saving...' : 'Save Settings'}
          </Button>
          <Button variant="secondary" onClick={() => runSweep(true)} disabled={running}>
            {running ? 'Running...' : 'Test Dry-Run Sweep'}
          </Button>
          <Button variant="secondary" onClick={() => runSweep()} disabled={running}>
            Run Sweep Now
          </Button>
        </div>
      </Card>

      {/* Funnel KPIs */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {[
          { label: 'Eligible (7d)', value: funnel.eligible },
          { label: 'Sent', value: funnel.sent },
          { label: 'Delivered %', value: `${funnel.deliveryRate}%` },
          { label: 'Opened %', value: `${funnel.openRate}%` },
          { label: 'Booking %', value: `${funnel.bookingRate}%` },
          { label: 'Net ROI', value: `₹${funnel.netRoiRs}` },
        ].map((item) => (
          <Card key={item.label}>
            <div className="text-xs text-neutral-500">{item.label}</div>
            <div className="mt-1 text-xl font-semibold tabular-nums">{item.value}</div>
          </Card>
        ))}
      </div>

      {/* Segments */}
      <Card>
        <CardTitle>R1 Lifecycle Segments (Last 7 Days)</CardTitle>
        <div className="mt-3 flex flex-wrap gap-2">
          {segments.length === 0 ? (
            <span className="text-sm text-neutral-500">
              No decisions logged yet. Click &ldquo;Test Dry-Run Sweep&rdquo; above.
            </span>
          ) : (
            segments.map(([seg, count]) => (
              <Badge key={seg} tone={SEGMENT_TONES[seg] || 'neutral'}>
                {seg}: {count}
              </Badge>
            ))
          )}
        </div>
      </Card>

      {/* Interactive R1-R7 Simulator */}
      <Card>
        <CardTitle>Interactive R1–R7 Simulator</CardTitle>
        <p className="mt-1 text-xs text-neutral-500">
          Test any customer or pilot profile through all 7 phases without sending a real push.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs">
            <span className="text-neutral-500">Audience</span>
            <select
              value={sim.audience}
              onChange={(e) =>
                setSim({ ...sim, audience: e.target.value as 'customer' | 'captain' })
              }
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1.5 text-sm"
            >
              <option value="customer">Customer</option>
              <option value="captain">Pilot (Captain)</option>
            </select>
          </label>
          <label className="text-xs">
            <span className="text-neutral-500">Days Inactive</span>
            <input
              type="number"
              min={0}
              value={sim.daysSinceLastActivity}
              onChange={(e) =>
                setSim({ ...sim, daysSinceLastActivity: Number(e.target.value) })
              }
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1 text-sm"
            />
          </label>
          <label className="text-xs">
            <span className="text-neutral-500">Trips (30d)</span>
            <input
              type="number"
              min={0}
              value={sim.tripsLast30Days}
              onChange={(e) => setSim({ ...sim, tripsLast30Days: Number(e.target.value) })}
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1 text-sm"
            />
          </label>
          <label className="text-xs">
            <span className="text-neutral-500">Spend / Earnings (₹)</span>
            <input
              type="number"
              min={0}
              value={sim.valueLast30Days}
              onChange={(e) => setSim({ ...sim, valueLast30Days: Number(e.target.value) })}
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1 text-sm"
            />
          </label>
          <label className="text-xs">
            <span className="text-neutral-500">Ignored (7d)</span>
            <input
              type="number"
              min={0}
              value={sim.ignoredLast7Days ?? 0}
              onChange={(e) => setSim({ ...sim, ignoredLast7Days: Number(e.target.value) })}
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1 text-sm"
            />
          </label>
          <label className="text-xs">
            <span className="text-neutral-500">Dismissed (7d)</span>
            <input
              type="number"
              min={0}
              value={sim.dismissedLast7Days ?? 0}
              onChange={(e) => setSim({ ...sim, dismissedLast7Days: Number(e.target.value) })}
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1 text-sm"
            />
          </label>
          <label className="flex items-center gap-2 pt-4 text-xs">
            <input
              type="checkbox"
              checked={Boolean(sim.promoChannelMuted)}
              onChange={(e) => setSim({ ...sim, promoChannelMuted: e.target.checked })}
            />
            Promo Channel Muted
          </label>
          <label className="flex items-center gap-2 pt-4 text-xs">
            <input
              type="checkbox"
              checked={Boolean(sim.inActiveRide)}
              onChange={(e) => setSim({ ...sim, inActiveRide: e.target.checked })}
            />
            In Active Ride
          </label>
        </div>

        <div className="mt-4">
          <Button onClick={runSimulation} disabled={simulating}>
            {simulating ? 'Simulating...' : 'Simulate R1–R7'}
          </Button>
        </div>

        {simResult && (
          <div className="mt-4 grid gap-3 rounded-lg border border-neutral-200 bg-neutral-50 p-4 text-xs md:grid-cols-2 lg:grid-cols-3">
            <div>
              <div className="font-semibold text-neutral-700">R1 Lifecycle</div>
              <div>Segment: <strong>{simResult.phases.r1Lifecycle.segment}</strong></div>
              <div>RFM: {simResult.phases.r1Lifecycle.rfmScore} · Risk: {simResult.phases.r1Lifecycle.churnRisk}</div>
            </div>
            <div>
              <div className="font-semibold text-neutral-700">R2 Send-Time</div>
              <div>Best Hour: {simResult.phases.r2SendTime.bestHour}:00 ({simResult.phases.r2SendTime.confidence})</div>
              <div>In Window: {simResult.phases.r2SendTime.inStoWindow ? 'Yes' : 'No'}</div>
            </div>
            <div>
              <div className="font-semibold text-neutral-700">R3 Bandit Arm</div>
              <div>Arm: {simResult.phases.r3Bandit?.armId || 'none'}</div>
              <div>Sound: {simResult.phases.r3Bandit?.sound || '-'}</div>
            </div>
            <div>
              <div className="font-semibold text-neutral-700">R4 Channel Waterfall</div>
              <div>Channel: <strong>{simResult.phases.r4Waterfall.channel}</strong></div>
              <div>Reason: {simResult.phases.r4Waterfall.reason}</div>
            </div>
            <div>
              <div className="font-semibold text-neutral-700">R5 / R6 Top Trigger</div>
              <div><strong>{simResult.summary.trigger}</strong></div>
              <div className="text-neutral-600">{simResult.summary.title}</div>
            </div>
            <div>
              <div className="font-semibold text-neutral-700">R7 Guard & Budget</div>
              <div>Action: <strong>{simResult.phases.r7Guard.action}</strong></div>
              <div>Fatigue: {simResult.phases.r7Guard.fatigueScore}/100 · Incentive: ₹{simResult.phases.r7Guard.allowedIncentiveRs}</div>
            </div>
          </div>
        )}
      </Card>

      {/* Decision Logs */}
      <Card>
        <CardTitle>Recent Retention Decisions</CardTitle>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-200 text-neutral-500">
              <tr>
                <th className="py-2 pr-3">Time</th>
                <th className="py-2 pr-3">Audience</th>
                <th className="py-2 pr-3">Segment</th>
                <th className="py-2 pr-3">Trigger</th>
                <th className="py-2 pr-3">Channel</th>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2 pr-3">₹</th>
                <th className="py-2">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {data.recentLogs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-neutral-500">
                    No decisions logged yet.
                  </td>
                </tr>
              ) : (
                data.recentLogs.map((row) => (
                  <tr key={row._id} className="border-b border-neutral-100">
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(row.createdAt)}</td>
                    <td className="py-2 pr-3">{row.audience}</td>
                    <td className="py-2 pr-3">
                      <Badge tone={SEGMENT_TONES[row.segment] || 'neutral'}>{row.segment}</Badge>
                    </td>
                    <td className="py-2 pr-3">{row.trigger}</td>
                    <td className="py-2 pr-3">{row.channel}</td>
                    <td className="py-2 pr-3">{row.action}</td>
                    <td className="py-2 pr-3 tabular-nums">₹{row.incentiveRs}</td>
                    <td className="py-2">
                      <Badge tone={row.outcome === 'sent' ? 'ok' : row.outcome === 'dry_run' ? 'warn' : 'neutral'}>
                        {row.outcome}
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
