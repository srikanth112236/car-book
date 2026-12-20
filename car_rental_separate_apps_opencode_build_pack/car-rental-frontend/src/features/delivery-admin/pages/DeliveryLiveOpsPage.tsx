import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import { inr } from '@/lib/format';
import {
  deliveryOpsApi,
  formatOpsDuration,
  isReassignableStatus,
  newOpsIdempotencyKey,
  slaTimerView,
  staleReasonLabel,
  validateReassignInput,
  type OpsJobDetailResponse,
  type OpsLiveResponse,
  type OpsPendingJob,
  type OpsRiderView,
  type OpsStaleGpsAlert,
  type OpsZoneHeatmapEntry,
} from '@/features/delivery-admin/api/delivery-ops.api';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { Skeleton } from '@/shared/components/feedback/Skeleton';

const RIDER_COLUMNS: Array<{ state: 'online' | 'idle' | 'busy' | 'paused'; label: string }> = [
  { state: 'online', label: 'Online' },
  { state: 'idle', label: 'Idle' },
  { state: 'busy', label: 'Busy' },
  { state: 'paused', label: 'Paused' },
];

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    return `${err.code ? `${err.code}: ` : ''}${err.message}${
      err.correlationId ? ` (ref ${err.correlationId})` : ''
    }`;
  }
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

function riderState(state: unknown): 'online' | 'idle' | 'busy' | 'paused' {
  const value = String(state ?? '').toLowerCase();
  if (value === 'idle' || value === 'busy' || value === 'paused') return value;
  return 'online';
}

function addressLabel(address: unknown): string {
  if (!address || typeof address !== 'object') return '—';
  const row = address as Record<string, any>;
  const parts = [row.locality || row.area, row.city, row.pincode]
    .map((part) => (part ? String(part).trim() : ''))
    .filter(Boolean);
  return parts.length ? parts.join(', ') : '—';
}

function demandClasses(level: OpsZoneHeatmapEntry['demandLevel']): string {
  if (level === 'high') return 'border-rose-300 bg-rose-50';
  if (level === 'medium') return 'border-amber-300 bg-amber-50';
  return 'border-line bg-surface';
}

function demandTone(level: OpsZoneHeatmapEntry['demandLevel']): 'danger' | 'warn' | 'ok' {
  if (level === 'high') return 'danger';
  if (level === 'medium') return 'warn';
  return 'ok';
}

function slaTone(breached: boolean): 'danger' | 'warn' | 'ok' {
  if (breached) return 'danger';
  return 'ok';
}

function riderInitials(rider: OpsRiderView): string {
  const source = rider.name || rider.riderId;
  return String(source).slice(0, 2).toUpperCase();
}

function MetricCard({
  label,
  value,
  hint,
  testId,
}: {
  label: string;
  value: string | number;
  hint?: string;
  testId?: string;
}) {
  return (
    <div data-testid={testId}>
      <Card className="h-full">
        <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">{label}</div>
        <div className="mt-1 text-2xl font-bold text-ink">{value}</div>
        {hint && <div className="mt-1 text-xs text-ink-soft">{hint}</div>}
      </Card>
    </div>
  );
}

function StaleAlertsPanel({ alerts }: { alerts: OpsStaleGpsAlert[] }) {
  return (
    <div data-testid="ops-stale-alerts">
      <Card className={alerts.length ? 'border-amber-300' : undefined}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle>Stale GPS &amp; heartbeat alerts</CardTitle>
            <CardDescription>
              Riders whose heartbeat, location freshness, accuracy or mock-GPS flag breached policy.
            </CardDescription>
          </div>
          <Badge tone={alerts.length ? 'warn' : 'ok'}>{alerts.length} alert{alerts.length === 1 ? '' : 's'}</Badge>
        </div>
        {alerts.length === 0 ? (
          <p className="mt-3 text-sm text-ink-soft">No stale GPS alerts in this tenant right now.</p>
        ) : (
          <ul className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label="Stale GPS alerts">
            {alerts.map((alert) => (
              <li
                key={alert.riderId}
                data-testid={`ops-stale-${alert.riderId}`}
                className="rounded-lg border border-amber-200 bg-amber-50/60 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-ink">{alert.name || alert.riderId}</div>
                  <Badge tone="danger">{staleReasonLabel(alert.primaryReason)}</Badge>
                </div>
                <div className="mt-1 text-xs text-ink-soft">
                  {alert.riderId}
                  {alert.phoneMasked ? ` · ${alert.phoneMasked}` : ''}
                  {alert.activeJobId ? ` · job ${alert.activeJobId}` : ''}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {alert.reasonCodes.map((code) => (
                    <Badge key={code} tone="warn">
                      {staleReasonLabel(code)}
                    </Badge>
                  ))}
                </div>
                <div className="mt-2 text-xs text-ink-mute">
                  {alert.heartbeatAgeSec !== undefined && (
                    <span>Heartbeat age {formatOpsDuration(alert.heartbeatAgeSec)} (limit {alert.staleAfterSec}s) · </span>
                  )}
                  {alert.locationAgeSec !== undefined && (
                    <span>Location age {formatOpsDuration(alert.locationAgeSec)} · </span>
                  )}
                  {alert.accuracyM !== undefined && (
                    <span>Accuracy {Math.round(alert.accuracyM)}m / {alert.maxAccuracyM}m</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function ZoneHeatmapPanel({ zones }: { zones: OpsZoneHeatmapEntry[] }) {
  return (
    <div data-testid="ops-zone-heatmap">
      <Card>
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle>Zone demand heatmap</CardTitle>
            <CardDescription>
              Pending demand, SLA breaches and supply mix by service zone. High-demand zones are highlighted.
            </CardDescription>
          </div>
          <Badge tone="info">{zones.length} zone{zones.length === 1 ? '' : 's'}</Badge>
        </div>
        {zones.length === 0 ? (
          <p className="mt-3 text-sm text-ink-soft">No delivery zones or pending jobs for this tenant.</p>
        ) : (
          <ul className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label="Zone demand heatmap">
            {zones.map((zone) => (
              <li
                key={zone.zoneId}
                data-testid={`ops-zone-${zone.zoneId}`}
                data-demand={zone.demandLevel}
                className={`rounded-xl border p-4 ${demandClasses(zone.demandLevel)}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-ink">{zone.name || zone.zoneId}</h3>
                    <p className="text-xs text-ink-soft">
                      {zone.city || zone.zoneId}
                      {zone.pincodeCount ? ` · ${zone.pincodeCount} PINs` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!zone.active && <Badge tone="neutral">Inactive</Badge>}
                    <Badge tone={demandTone(zone.demandLevel)}>
                      {zone.demandLevel} demand · {zone.demandScore}
                    </Badge>
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                  <div className="rounded-md bg-white/70 p-2">
                    <dt className="text-ink-mute">Pending jobs</dt>
                    <dd className="text-base font-bold text-ink">{zone.pendingJobs}</dd>
                  </div>
                  <div className="rounded-md bg-white/70 p-2">
                    <dt className="text-ink-mute">SLA breached</dt>
                    <dd className="text-base font-bold text-danger">{zone.slaBreachedJobs}</dd>
                  </div>
                  <div className="rounded-md bg-white/70 p-2">
                    <dt className="text-ink-mute">Stale GPS</dt>
                    <dd className="text-base font-bold text-ink">{zone.staleRiders}</dd>
                  </div>
                </dl>
                <div className="mt-3 grid grid-cols-4 gap-1.5 text-center text-[11px]">
                  <div className="rounded bg-emerald-50 px-1 py-1.5 text-emerald-800">
                    Online <span className="font-bold">{zone.onlineRiders}</span>
                  </div>
                  <div className="rounded bg-blue-50 px-1 py-1.5 text-blue-800">
                    Idle <span className="font-bold">{zone.idleRiders}</span>
                  </div>
                  <div className="rounded bg-amber-100 px-1 py-1.5 text-amber-900">
                    Busy <span className="font-bold">{zone.busyRiders}</span>
                  </div>
                  <div className="rounded bg-slate-100 px-1 py-1.5 text-slate-700">
                    Paused <span className="font-bold">{zone.pausedRiders}</span>
                  </div>
                </div>
                {zone.center && (
                  <p className="mt-2 font-mono text-[11px] text-ink-mute">
                    {zone.center.lat.toFixed(4)}, {zone.center.lng.toFixed(4)}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function RidersBoard({ riders }: { riders: OpsRiderView[] }) {
  const grouped = useMemo(() => {
    const map: Record<'online' | 'idle' | 'busy' | 'paused', OpsRiderView[]> = {
      online: [],
      idle: [],
      busy: [],
      paused: [],
    };
    for (const rider of riders) {
      map[riderState(rider.state)].push(rider);
    }
    return map;
  }, [riders]);

  return (
    <div data-testid="ops-riders-board">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Riders on shift</CardTitle>
            <CardDescription>Online, idle, busy and paused rider presence with stale GPS markers.</CardDescription>
          </div>
          <Badge tone="info">{riders.length} active</Badge>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {RIDER_COLUMNS.map((column) => {
            const list = grouped[column.state];
            return (
              <section
                key={column.state}
                aria-label={`${column.label} riders`}
                data-testid={`ops-riders-${column.state}`}
                className="rounded-xl border border-line bg-canvas/40 p-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-ink">{column.label}</h3>
                  <Badge tone={column.state === 'busy' ? 'warn' : column.state === 'paused' ? 'neutral' : 'ok'}>
                    {list.length}
                  </Badge>
                </div>
                {list.length === 0 ? (
                  <p className="mt-3 text-xs text-ink-mute">No riders in this state.</p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {list.map((rider) => (
                      <li
                        key={rider.riderId}
                        data-testid={`ops-rider-${rider.riderId}`}
                        className="rounded-lg border border-line bg-surface p-2.5"
                      >
                        <div className="flex items-start gap-2">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">
                            {riderInitials(rider)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="truncate text-xs font-bold text-ink">
                                {rider.name || rider.riderId}
                              </span>
                              {rider.stale && <Badge tone="danger">Stale GPS</Badge>}
                            </div>
                            <div className="text-[11px] text-ink-soft">
                              {rider.riderId}
                              {rider.phoneMasked ? ` · ${rider.phoneMasked}` : ''}
                            </div>
                            {rider.activeJobId && (
                              <div className="mt-1 text-[11px] text-ink-soft">Active job: {rider.activeJobId}</div>
                            )}
                            {rider.stale && (rider.staleReasons?.length ?? 0) > 0 && (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {rider.staleReasons!.map((code) => (
                                  <span
                                    key={code}
                                    className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700"
                                  >
                                    {staleReasonLabel(code)}
                                  </span>
                                ))}
                              </div>
                            )}
                            {(rider.heartbeatAgeSec !== undefined || rider.locationAgeSec !== undefined) && (
                              <div className="mt-1 text-[10px] text-ink-mute">
                                {rider.heartbeatAgeSec !== undefined && (
                                  <span>HB {formatOpsDuration(rider.heartbeatAgeSec)}</span>
                                )}
                                {rider.locationAgeSec !== undefined && (
                                  <span>
                                    {rider.heartbeatAgeSec !== undefined ? ' · ' : ''}
                                    GPS {formatOpsDuration(rider.locationAgeSec)}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      </Card>
    </div>
  );
}

function PendingJobsPanel({
  jobs,
  nowMs,
  onOpenJob,
}: {
  jobs: OpsPendingJob[];
  nowMs: number;
  onOpenJob: (jobId: string) => void;
}) {
  return (
    <div data-testid="ops-job-list">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Pending delivery jobs</CardTitle>
            <CardDescription>
              SLA breached jobs first, then oldest pending. Open a job for timeline, assignment history and manual reassign.
            </CardDescription>
          </div>
          <Badge tone={jobs.some((job) => job.slaBreached) ? 'danger' : 'info'}>
            {jobs.length} pending
          </Badge>
        </div>
        {jobs.length === 0 ? (
          <p className="mt-3 text-sm text-ink-soft">No pending delivery jobs.</p>
        ) : (
          <ul className="mt-4 space-y-2" aria-label="Pending delivery jobs">
            {jobs.map((job) => {
              const timer = slaTimerView(job, nowMs);
              return (
                <li key={job.jobId}>
                  <button
                    type="button"
                    data-testid={`ops-job-${job.jobId}`}
                    onClick={() => onOpenJob(job.jobId)}
                    className="w-full rounded-xl border border-line bg-surface p-3 text-left transition hover:border-brand-400 hover:bg-brand-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                    aria-label={`Open job ${job.jobNumber}, status ${job.status}, ${timer.label}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-ink">{job.jobNumber}</span>
                          <Badge tone={job.slaBreached ? 'danger' : 'info'}>{job.status.replace(/_/g, ' ')}</Badge>
                          <Badge tone="neutral">{job.vehicleClass}</Badge>
                          {job.waitingTimerActive && <Badge tone="warn">Waiting timer</Badge>}
                        </div>
                        <div className="mt-1 text-xs text-ink-soft">
                          {job.pickupLocality || 'Pickup'} → {job.dropLocality || 'Drop'}
                          {job.pickupZoneId ? ` · zone ${job.pickupZoneId}` : ''}
                        </div>
                        <div className="mt-1 text-[11px] text-ink-mute">
                          {job.riderId ? `Rider ${job.riderName || job.riderId} (${job.riderId})` : 'Awaiting rider assignment'}
                          {job.dispatchWave ? ` · wave ${job.dispatchWave}` : ''}
                          {job.redispatchCount ? ` · ${job.redispatchCount} redispatch${job.redispatchCount === 1 ? '' : 'es'}` : ''}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <Badge tone={slaTone(timer.breached)}>
                          {job.slaStage} SLA · {timer.label}
                        </Badge>
                        <span className="text-xs font-semibold text-ink">{inr(Number(job.total || 0))}</span>
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

export function DeliveryLiveOpsPage() {
  const toast = useToast();
  const [live, setLive] = useState<OpsLiveResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [detail, setDetail] = useState<OpsJobDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [riderId, setRiderId] = useState('');
  const [reason, setReason] = useState('');
  const [revokeOldLease, setRevokeOldLease] = useState(true);
  const [fieldErrors, setFieldErrors] = useState<{ riderId?: string; reason?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [reassignNotice, setReassignNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [reassignKey, setReassignKey] = useState(() => newOpsIdempotencyKey());

  const loadLive = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const data = await deliveryOpsApi.live();
      setLive(data);
      setError(null);
      setNowMs(Date.now());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadLive();
    const refreshTimer = window.setInterval(() => void loadLive(true), 20_000);
    const clockTimer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => {
      window.clearInterval(refreshTimer);
      window.clearInterval(clockTimer);
    };
  }, [loadLive]);

  const fetchDetail = useCallback(async (jobId: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const data = await deliveryOpsApi.getJob(jobId);
      setDetail(data);
    } catch (err) {
      setDetailError(errorText(err));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openJob = useCallback(
    (jobId: string) => {
      setSelectedJobId(jobId);
      setDetail(null);
      setDetailError(null);
      setFieldErrors({});
      setFormError(null);
      setReassignNotice(null);
      setRiderId('');
      setReason('');
      setRevokeOldLease(true);
      setReassignKey(newOpsIdempotencyKey());
      void fetchDetail(jobId);
    },
    [fetchDetail],
  );

  const closeDetail = useCallback(() => {
    setSelectedJobId(null);
    setDetail(null);
    setDetailError(null);
    setFieldErrors({});
    setFormError(null);
    setReassignNotice(null);
  }, []);

  const submitReassign = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedJobId || submitting) return;
    const validation = validateReassignInput({ riderId, reason });
    setFieldErrors(validation.errors);
    if (!validation.ok) return;
    setSubmitting(true);
    setFormError(null);
    setReassignNotice(null);
    try {
      const updated = await deliveryOpsApi.reassignJob(
        selectedJobId,
        {
          riderId: riderId.trim(),
          reason: reason.trim(),
          revokeOldLease,
        },
        reassignKey,
      );
      setDetail(updated);
      setReassignNotice(`Reassigned ${updated.jobNumber || selectedJobId} to ${updated.riderId || riderId.trim()}`);
      toast(`Job ${updated.jobNumber || selectedJobId} reassigned`, 'ok');
      setRiderId('');
      setReason('');
      setReassignKey(newOpsIdempotencyKey());
      void loadLive(true);
    } catch (err) {
      const message = errorText(err);
      setFormError(message);
      toast(message, 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  const summary = live?.summary;
  const thresholds = live?.thresholds;
  const reassignable = detail ? isReassignableStatus(detail.status) : false;

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 pb-16 md:p-6">
      <PageHeader
        title="Delivery live ops"
        description="Monitor rider presence, zone demand heatmap, SLA timers and stale-GPS alerts. Open any pending job to inspect it and manually reassign."
        actions={
          <Button
            variant="secondary"
            loading={refreshing}
            onClick={() => void loadLive()}
            data-testid="ops-refresh"
          >
            Refresh live board
          </Button>
        }
      />

      {error && (
        <div role="alert" className="rounded-lg border border-danger/30 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button size="sm" variant="secondary" onClick={() => void loadLive()}>
              Retry
            </Button>
          </div>
        </div>
      )}

      {loading && !live ? (
        <div className="space-y-4" aria-label="Loading live ops">
          <div className="grid gap-3 md:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <Card key={index}>
                <Skeleton className="h-4 w-24" />
                <Skeleton className="mt-3 h-7 w-16" />
              </Card>
            ))}
          </div>
          <Card>
            <Skeleton className="h-4 w-48" />
            <Skeleton className="mt-3 h-24 w-full" />
          </Card>
        </div>
      ) : !live ? (
        <ErrorState error={new Error(error || 'Live ops board unavailable')} onRetry={() => void loadLive()} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="ops-summary">
            <MetricCard
              label="Active riders"
              value={summary?.totalActiveRiders ?? live.onlineRiders.length}
              hint={`Online ${summary?.online ?? 0} · Idle ${summary?.idle ?? 0} · Busy ${summary?.busy ?? 0} · Paused ${summary?.paused ?? 0}`}
              testId="ops-metric-riders"
            />
            <MetricCard
              label="Pending jobs"
              value={summary?.pendingJobs ?? live.pendingJobs.length}
              hint={`${summary?.slaBreachedJobs ?? 0} breach${(summary?.slaBreachedJobs ?? 0) === 1 ? '' : 'es'} · dispatch ${thresholds?.dispatchSlaMinutes ?? '—'}m / pickup ${thresholds?.pickupSlaMinutes ?? '—'}m / delivery ${thresholds?.deliverySlaMinutes ?? '—'}m SLA`}
              testId="ops-metric-jobs"
            />
            <MetricCard
              label="Stale GPS alerts"
              value={summary?.staleGpsAlerts ?? live.staleGpsAlerts.length}
              hint={`Heartbeat freshness ≤ ${thresholds?.staleAfterSec ?? '—'}s · GPS accuracy ≤ ${thresholds?.maxLocationAccuracyM ?? '—'}m`}
              testId="ops-metric-stale"
            />
            <MetricCard
              label="High demand zones"
              value={summary?.highDemandZones ?? 0}
              hint={`${summary?.zones ?? live.zoneHeatmap.length} zones · demand score ${summary?.demandScoreTotal ?? 0}`}
              testId="ops-metric-zones"
            />
          </div>

          <StaleAlertsPanel alerts={live.staleGpsAlerts || []} />
          <ZoneHeatmapPanel zones={live.zoneHeatmap || []} />
          <RidersBoard riders={live.onlineRiders || []} />
          <PendingJobsPanel jobs={live.pendingJobs || []} nowMs={nowMs} onOpenJob={openJob} />

          <p className="text-xs text-ink-mute" data-testid="ops-generated-at">
            Live snapshot generated {new Date(live.generatedAt).toLocaleTimeString()}. Auto-refreshes every 20 seconds.
          </p>
        </>
      )}

      <Drawer
        open={Boolean(selectedJobId)}
        onClose={closeDetail}
        title={detail ? `Job ${detail.jobNumber}` : 'Delivery job detail'}
        className="max-w-xl"
      >
        {detailLoading ? (
          <div className="space-y-3" aria-label="Loading job detail">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : detailError ? (
          <ErrorState
            error={new Error(detailError)}
            onRetry={selectedJobId ? () => void fetchDetail(selectedJobId) : undefined}
          />
        ) : detail ? (
          <div className="space-y-5" data-testid="ops-job-detail">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-bold text-ink">{detail.jobNumber}</span>
              <Badge tone="info">{detail.status.replace(/_/g, ' ')}</Badge>
              {detail.vehicleClass && <Badge tone="neutral">{detail.vehicleClass}</Badge>}
              {detail.riderId && <Badge tone="ok">Rider {detail.riderId}</Badge>}
            </div>

            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <div className="rounded-lg border border-line p-3">
                <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">Pickup</div>
                <div className="mt-1 text-ink">{addressLabel(detail.pickup)}</div>
              </div>
              <div className="rounded-lg border border-line p-3">
                <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">Drop</div>
                <div className="mt-1 text-ink">{addressLabel(detail.drop)}</div>
              </div>
            </div>

            <section aria-label="Manual reassign" className="rounded-xl border border-line p-4">
              <h3 className="text-sm font-bold text-ink">Manual reassign</h3>
              <p className="mt-1 text-xs text-ink-soft">
                Move this job to an eligible online/idle rider. Old lease is revoked, open offers are cancelled and the
                change is audited.
              </p>
              {reassignNotice && (
                <p role="status" data-testid="ops-reassign-success" className="mt-3 rounded-md bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                  {reassignNotice}
                </p>
              )}
              {!reassignable ? (
                <p className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-xs text-ink-soft" data-testid="ops-reassign-unavailable">
                  Reassignment is unavailable for status &apos;{detail.status}&apos;. It is allowed only before pickup
                  (searching rider, rider assigned, en route pickup or arrived at pickup).
                </p>
              ) : (
                <form className="mt-3 space-y-3" onSubmit={submitReassign} data-testid="ops-reassign-form">
                  {formError && (
                    <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                      {formError}
                    </p>
                  )}
                  <div>
                    <label htmlFor="ops-reassign-rider" className="mb-1 block text-xs font-semibold text-ink">
                      Target rider ID
                    </label>
                    <Input
                      id="ops-reassign-rider"
                      value={riderId}
                      onChange={(event) => setRiderId(event.target.value)}
                      placeholder="e.g. rider_new"
                      error={fieldErrors.riderId}
                      disabled={submitting}
                      autoComplete="off"
                    />
                  </div>
                  <div>
                    <label htmlFor="ops-reassign-reason" className="mb-1 block text-xs font-semibold text-ink">
                      Reassignment reason
                    </label>
                    <Textarea
                      id="ops-reassign-reason"
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="Rider unreachable / stale GPS / customer waiting"
                      maxLength={500}
                      error={fieldErrors.reason}
                      disabled={submitting}
                    />
                  </div>
                  <Checkbox
                    id="ops-reassign-revoke"
                    label="Revoke old rider lease"
                    checked={revokeOldLease}
                    onChange={(event) => setRevokeOldLease(event.target.checked)}
                    disabled={submitting}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[10px] text-ink-mute">Idempotency-Key: {reassignKey.slice(0, 24)}…</span>
                    <Button type="submit" loading={submitting} data-testid="ops-reassign-submit">
                      Reassign job
                    </Button>
                  </div>
                </form>
              )}
            </section>

            <section aria-label="Timeline">
              <h3 className="text-sm font-bold text-ink">Timeline</h3>
              {(detail.timeline || []).length === 0 ? (
                <p className="mt-2 text-xs text-ink-soft">No timeline entries yet.</p>
              ) : (
                <ol className="mt-2 space-y-2 border-l border-line pl-3">
                  {(detail.timeline || []).map((entry, index) => (
                    <li key={`${entry.status || 'entry'}-${index}`} className="relative text-xs">
                      <span className="absolute -left-[17px] top-1.5 h-2 w-2 rounded-full bg-brand-500" />
                      <div className="font-semibold text-ink">{String(entry.status || '').replace(/_/g, ' ')}</div>
                      <div className="text-ink-mute">
                        {entry.at ? new Date(entry.at).toLocaleString() : '—'}
                        {entry.reason ? ` · ${String(entry.reason).replace(/_/g, ' ')}` : ''}
                        {entry.note ? ` · ${entry.note}` : ''}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section aria-label="Assignments">
              <h3 className="text-sm font-bold text-ink">Assignments &amp; lease</h3>
              {(detail.assignments || []).length === 0 ? (
                <p className="mt-2 text-xs text-ink-soft">No assignments yet.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {(detail.assignments || []).map((assignment) => (
                    <li key={String(assignment.assignmentId)} className="rounded-lg border border-line p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-ink">{String(assignment.assignmentId)}</span>
                        <Badge tone={assignment.isActive ? 'ok' : 'neutral'}>
                          {String(assignment.status)} {assignment.isActive ? '· active' : ''}
                        </Badge>
                      </div>
                      <div className="mt-1 text-ink-soft">
                        Rider {String(assignment.riderId || '—')}
                        {assignment.assignedAt ? ` · assigned ${new Date(assignment.assignedAt).toLocaleString()}` : ''}
                        {assignment.leaseExpiresAt ? ` · lease expires ${new Date(assignment.leaseExpiresAt).toLocaleString()}` : ''}
                      </div>
                      {assignment.reassignmentReason && (
                        <div className="mt-1 text-ink-soft">Reason: {String(assignment.reassignmentReason)}</div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Offers">
              <h3 className="text-sm font-bold text-ink">Dispatch offers</h3>
              {(detail.offers || []).length === 0 ? (
                <p className="mt-2 text-xs text-ink-soft">No offers sent yet.</p>
              ) : (
                <ul className="mt-2 space-y-1.5">
                  {(detail.offers || []).map((offer) => (
                    <li key={String(offer.offerId)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-2.5 py-2 text-xs">
                      <span className="font-mono text-ink">{String(offer.offerId)}</span>
                      <span className="text-ink-soft">Rider {String(offer.riderId || '—')}</span>
                      <Badge tone="neutral">wave {Number(offer.wave ?? 1)}</Badge>
                      <Badge tone="info">{String(offer.status)}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Proof summary">
              <h3 className="text-sm font-bold text-ink">Proof</h3>
              {(detail.proof || []).length === 0 ? (
                <p className="mt-2 text-xs text-ink-soft">No handover proof captured yet.</p>
              ) : (
                <ul className="mt-2 space-y-1.5 text-xs">
                  {(detail.proof || []).map((proof, index) => (
                    <li key={`${proof.stage || 'proof'}-${index}`} className="rounded-lg border border-line px-2.5 py-2">
                      <span className="font-semibold text-ink">{String(proof.stage || 'proof')}</span>
                      <span className="ml-2 text-ink-soft">
                        Photo refs: {Array.isArray(proof.photoRefs) ? proof.photoRefs.length : 0}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : (
          <p className="text-sm text-ink-soft">Select a pending job to view detail.</p>
        )}
      </Drawer>
    </div>
  );
}
