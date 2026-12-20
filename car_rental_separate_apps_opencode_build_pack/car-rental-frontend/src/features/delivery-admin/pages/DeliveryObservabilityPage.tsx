import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import {
  alertCounts,
  deliveryObservabilityApi,
  findRunbook,
  formatObsDuration,
  formatObsRatio,
  formatObsValue,
  observabilityTone,
  sloCounts,
  type DeliveryObservabilityResponse,
  type ObservabilityAlert,
  type ObservabilityRunbook,
  type ObservabilitySlo,
  type ObservabilityTraceSpan,
} from '@/features/delivery-admin/api/delivery-observability.api';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { Skeleton } from '@/shared/components/feedback/Skeleton';

const REFRESH_INTERVAL_MS = 20_000;

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    return `${err.code ? `${err.code}: ` : ''}${err.message}${
      err.correlationId ? ` (ref ${err.correlationId})` : ''
    }`;
  }
  return err instanceof Error && err.message ? err.message : 'Observability request failed. Please try again.';
}

function displayTime(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '—';
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) return raw;
  return date.toLocaleString();
}

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-3">
      <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">{label}</div>
      <div className="mt-1 text-lg font-bold text-ink">{value}</div>
      {hint && <div className="mt-0.5 text-[11px] text-ink-soft">{hint}</div>}
    </div>
  );
}

function SloCard({ slo }: { slo: ObservabilitySlo }) {
  const tone = observabilityTone(slo.status);
  return (
    <div data-testid={`obs-slo-${slo.key}`} className="rounded-xl border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-ink">{slo.title}</h3>
          <p className="mt-0.5 text-xs text-ink-soft">{slo.description}</p>
        </div>
        <Badge tone={tone}>{slo.status}</Badge>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div>
          <dt className="text-ink-mute">Current</dt>
          <dd className="text-base font-bold text-ink">{formatObsValue(slo.current, slo.currentUnit)}</dd>
        </div>
        <div>
          <dt className="text-ink-mute">Target</dt>
          <dd className="text-base font-bold text-ink">{formatObsValue(slo.target, slo.targetUnit)}</dd>
        </div>
      </dl>
    </div>
  );
}

function AlertRow({
  alert,
  runbooks,
}: {
  alert: ObservabilityAlert;
  runbooks: ObservabilityRunbook[];
}) {
  const runbook = findRunbook(runbooks, alert.runbookId);
  const tone = observabilityTone(alert.severity);
  return (
    <li
      data-testid={`obs-alert-${alert.code}`}
      className={`rounded-xl border p-4 ${
        alert.severity === 'critical' ? 'border-rose-300 bg-rose-50/70' : 'border-amber-300 bg-amber-50/70'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={tone}>{alert.severity}</Badge>
            <h3 className="text-sm font-bold text-ink">{alert.title}</h3>
          </div>
          <p className="mt-1 text-sm text-ink-soft">{alert.message}</p>
        </div>
        <span className="text-xs text-ink-mute" data-testid={`obs-alert-time-${alert.code}`}>
          {displayTime(alert.detectedAt)}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-mute">
        <span>Metric: {alert.metric}</span>
        <span>Value: {alert.value}</span>
        <span>Threshold: {alert.threshold}</span>
        {runbook && <span>Runbook: {runbook.title}</span>}
      </div>
      {runbook && (
        <details className="mt-2 text-xs text-ink-soft">
          <summary className="cursor-pointer font-semibold text-ink">Runbook steps</summary>
          <ol className="mt-1 list-decimal space-y-1 pl-5">
            {runbook.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </details>
      )}
    </li>
  );
}

function TraceRow({ trace }: { trace: ObservabilityTraceSpan }) {
  const attributes = trace.attributes ?? {};
  return (
    <li data-testid={`obs-trace-${trace.spanId}`} className="rounded-lg border border-line bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-ink">{trace.operation || trace.name}</div>
          <div className="mt-0.5 text-xs text-ink-mute">
            trace <span className="font-mono">{trace.traceId}</span> · span <span className="font-mono">{trace.spanId}</span>
            {attributes.scope ? ` · ${String(attributes.scope)}` : ''}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={observabilityTone(trace.status)}>{trace.status}</Badge>
          <span className="text-xs font-semibold text-ink">{formatObsDuration(trace.durationMs)}</span>
        </div>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-mute">
        <span>Started: {displayTime(trace.startedAt)}</span>
        {attributes.method && <span>Method: {String(attributes.method)}</span>}
        {attributes.route && <span>Route: {String(attributes.route)}</span>}
        {attributes.status !== undefined && <span>HTTP: {String(attributes.status)}</span>}
      </div>
    </li>
  );
}

export function DeliveryObservabilityPage() {
  const [data, setData] = useState<DeliveryObservabilityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (background = false) => {
    if (background) setRefreshing(true);
    else if (!data) setLoading(true);
    else setRefreshing(true);
    try {
      const response = await deliveryObservabilityApi.get();
      setData(response);
      setError('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [data]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(true), REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const alerts = useMemo(() => alertCounts(data?.alerts), [data?.alerts]);
  const slos = useMemo(() => sloCounts(data?.slos), [data?.slos]);
  const telemetry = data?.telemetry;

  return (
    <div data-testid="obs-page" className="space-y-5">
      <PageHeader
        title="Delivery observability"
        description="Tenant-scoped SLOs, alert rules, delivery metrics, recent sanitized traces, queue health and incident runbooks."
        actions={
          <Button
            variant="secondary"
            loading={refreshing}
            onClick={() => void load(true)}
            data-testid="obs-refresh"
          >
            Refresh
          </Button>
        }
      />

      {error && (
        <div
          role="alert"
          data-testid="obs-error"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900"
        >
          <span>{error}</span>
          <Button size="sm" variant="secondary" onClick={() => void load(true)}>
            Retry
          </Button>
        </div>
      )}

      {loading && !data ? (
        <div className="space-y-4" data-testid="obs-loading">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((row) => (
              <Card key={row}>
                <Skeleton className="h-4 w-24" />
                <Skeleton className="mt-3 h-7 w-20" />
              </Card>
            ))}
          </div>
          <Card>
            <Skeleton className="h-5 w-48" />
            <Skeleton className="mt-3 h-28 w-full" />
          </Card>
        </div>
      ) : !data && error ? (
        <ErrorState error={new Error(error)} onRetry={() => void load()} />
      ) : data ? (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="h-full" data-testid="obs-overall-status">
              <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">Overall status</div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Badge tone={observabilityTone(data.overallStatus)}>{data.overallStatus}</Badge>
                <span className="text-xs text-ink-mute">instance {data.instance}</span>
              </div>
              <div className="mt-2 text-xs text-ink-soft">Generated {displayTime(data.generatedAt)}</div>
            </Card>
            <Card className="h-full" data-testid="obs-alert-counts">
              <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">Alerts</div>
              <div className="mt-1 text-2xl font-bold text-ink">{alerts.total}</div>
              <div className="mt-1 text-xs text-ink-soft">
                {alerts.critical} critical · {alerts.warning} warning
              </div>
            </Card>
            <Card className="h-full" data-testid="obs-slo-counts">
              <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">SLOs</div>
              <div className="mt-1 text-2xl font-bold text-ink">
                {slos.healthy}/{slos.total}
              </div>
              <div className="mt-1 text-xs text-ink-soft">
                {slos.warning} warning · {slos.breached} breached
              </div>
            </Card>
            <Card className="h-full" data-testid="obs-api-summary">
              <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">API traffic</div>
              <div className="mt-1 text-2xl font-bold text-ink">{data.http.requests}</div>
              <div className="mt-1 text-xs text-ink-soft">
                error rate {formatObsRatio(data.http.errorRate)} · p95 {formatObsDuration(data.http.p95Ms)}
              </div>
            </Card>
          </div>

          <Card data-testid="obs-alerts">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle>Active alerts</CardTitle>
                <CardDescription>
                  Threshold-based alerts across API, dispatch, realtime, push, outbox/DLQ, ledger and invariants.
                </CardDescription>
              </div>
              <Badge tone={alerts.critical ? 'danger' : alerts.warning ? 'warn' : 'ok'}>
                {alerts.total} alert{alerts.total === 1 ? '' : 's'}
              </Badge>
            </div>
            {data.alerts.length === 0 ? (
              <p className="mt-3 text-sm text-ink-soft" data-testid="obs-alerts-empty">
                No active alerts. All SLOs and safety invariants are within thresholds.
              </p>
            ) : (
              <ul className="mt-4 grid gap-3" aria-label="Active observability alerts">
                {data.alerts.map((alert) => (
                  <AlertRow key={alert.code} alert={alert} runbooks={data.runbooks} />
                ))}
              </ul>
            )}
          </Card>

          <Card data-testid="obs-slos">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle>SLO status</CardTitle>
                <CardDescription>
                  Availability, latency, realtime ack, invariants, queue dead letters and ledger reconciliation targets.
                </CardDescription>
              </div>
              <Badge tone={slos.breached ? 'danger' : slos.warning ? 'warn' : 'ok'}>
                {slos.healthy}/{slos.total} healthy
              </Badge>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data.slos.map((slo) => (
                <SloCard key={slo.key} slo={slo} />
              ))}
            </div>
          </Card>

          {telemetry && (
            <div className="grid gap-4 xl:grid-cols-2" data-testid="obs-telemetry">
              <Card data-testid="obs-dispatch">
                <CardTitle>Dispatch</CardTitle>
                <CardDescription>Offer funnel, assignment latency and safety invariants.</CardDescription>
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  <Stat label="Offers sent" value={telemetry.dispatch.offersSent} />
                  <Stat label="Accepted" value={telemetry.dispatch.offersAccepted} />
                  <Stat label="Declined" value={telemetry.dispatch.offersDeclined} />
                  <Stat label="Expired" value={telemetry.dispatch.offersExpired} />
                  <Stat label="Cancelled" value={telemetry.dispatch.offersCancelled} />
                  <Stat label="Conflicts" value={telemetry.dispatch.conflicts} hint="prevented double accepts" />
                  <Stat
                    label="Assign p95"
                    value={formatObsDuration(telemetry.dispatch.timeToAssignP95Ms)}
                    hint={`${telemetry.dispatch.timeToAssignCount} samples`}
                  />
                  <Stat
                    label="First offer p95"
                    value={formatObsDuration(telemetry.dispatch.timeToFirstOfferP95Ms)}
                    hint={`${telemetry.dispatch.timeToFirstOfferCount} samples`}
                  />
                  <Stat label="Jobs created" value={telemetry.dispatch.jobsCreated} />
                  <Stat label="No rider found" value={telemetry.dispatch.noRiderFound} />
                  <Stat label="Double assignments" value={telemetry.dispatch.doubleAssignments} hint="must be 0" />
                  <Stat label="Invalid transitions" value={telemetry.dispatch.invalidTransitions} hint="must be 0" />
                </div>
              </Card>

              <Card data-testid="obs-realtime">
                <CardTitle>Realtime + API</CardTitle>
                <CardDescription>WebSocket acks, fallbacks and HTTP error/latency signals.</CardDescription>
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  <Stat label="WS connections" value={telemetry.realtimeGateway.connections} />
                  <Stat label="WS disconnects" value={telemetry.realtimeGateway.disconnects} />
                  <Stat label="WS auth failures" value={telemetry.realtimeGateway.authFailures} />
                  <Stat label="SSE fallbacks" value={telemetry.realtimeGateway.sseFallbacks} />
                  <Stat label="Poll fallbacks" value={telemetry.realtimeGateway.pollFallbacks} />
                  <Stat label="Emits" value={data.realtime.emitted} />
                  <Stat label="Ack rate" value={formatObsRatio(data.realtime.ackRate)} />
                  <Stat label="Ack p95" value={formatObsDuration(data.realtime.p95Ms)} />
                  <Stat label="Ack samples" value={data.realtime.sampleSize} />
                  <Stat label="API p95" value={formatObsDuration(data.http.p95Ms)} />
                  <Stat label="API errors" value={data.http.errors} />
                  <Stat label="Stale GPS" value={telemetry.location.staleRejected} hint={`${telemetry.location.total} pings`} />
                </div>
              </Card>

              <Card data-testid="obs-notifications">
                <CardTitle>Notifications + outbox</CardTitle>
                <CardDescription>Push channel outcomes, retries, dead letters and outbox delivery health.</CardDescription>
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  <Stat label="Sent" value={data.notifications.sent} />
                  <Stat label="Failed" value={data.notifications.failed} />
                  <Stat label="Skipped" value={data.notifications.skipped} />
                  <Stat label="Deduped" value={data.notifications.deduped} />
                  <Stat label="Retries" value={data.notifications.retries} />
                  <Stat label="Dead-lettered" value={data.notifications.deadLettered} />
                  <Stat label="Pending retries" value={data.notifications.pendingRetries} />
                  <Stat label="Notification DLQ" value={data.notifications.deadLetters} hint="must be 0" />
                  <Stat label="Outbox pending" value={data.outbox.pending} />
                  <Stat label="Outbox dead" value={data.outbox.dead} hint="must be 0" />
                  <Stat label="Outbox failed" value={data.outbox.failed} />
                  <Stat label="Outbox published" value={data.outbox.published} />
                </div>
                {data.outbox.oldestDeadAt && (
                  <p className="mt-2 text-xs text-ink-soft">Oldest dead outbox event: {displayTime(data.outbox.oldestDeadAt)}</p>
                )}
              </Card>

              <Card data-testid="obs-ledger">
                <CardTitle>Ledger</CardTitle>
                <CardDescription>Append-only ledger entry counts and payout reconciliation state.</CardDescription>
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  <Stat label="Entries created" value={telemetry.ledger.entriesCreated} />
                  <Stat label="Duplicate idempotent" value={telemetry.ledger.duplicateEntries} />
                  <Stat
                    label="Reconciliation mismatches"
                    value={telemetry.ledger.reconciliationMismatches}
                    hint="must be 0"
                  />
                  <Stat
                    label="Payout batches checked"
                    value={data.notifications.ledgerBatchesChecked}
                  />
                  <Stat
                    label="Last reconciled"
                    value={displayTime(telemetry.ledger.lastReconciledAt)}
                  />
                  <Stat label="Location pings accepted" value={telemetry.location.accepted} />
                </div>
              </Card>
            </div>
          )}

          <Card data-testid="obs-traces">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle>Recent traces</CardTitle>
                <CardDescription>
                  Sanitized delivery HTTP spans correlated with X-Correlation-Id; scoped to your tenant and never
                  containing query/body/PII/token values.
                </CardDescription>
              </div>
              <Badge tone="neutral">{data.traces.length} span{data.traces.length === 1 ? '' : 's'}</Badge>
            </div>
            {data.traces.length === 0 ? (
              <p className="mt-3 text-sm text-ink-soft" data-testid="obs-traces-empty">
                No recent delivery traces for this tenant.
              </p>
            ) : (
              <ul className="mt-4 grid gap-2" aria-label="Recent delivery traces">
                {data.traces.map((trace) => (
                  <TraceRow key={trace.spanId} trace={trace} />
                ))}
              </ul>
            )}
          </Card>

          <Card data-testid="obs-runbooks">
            <CardTitle>Runbooks</CardTitle>
            <CardDescription>Step-by-step incident response for every alert family.</CardDescription>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {data.runbooks.map((runbook) => (
                <details
                  key={runbook.id}
                  data-testid={`obs-runbook-${runbook.id}`}
                  className="rounded-lg border border-line bg-surface p-3"
                >
                  <summary className="cursor-pointer text-sm font-semibold text-ink">
                    {runbook.title}
                  </summary>
                  <p className="mt-1 text-xs text-ink-soft">{runbook.summary}</p>
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-ink-soft">
                    {runbook.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                </details>
              ))}
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
