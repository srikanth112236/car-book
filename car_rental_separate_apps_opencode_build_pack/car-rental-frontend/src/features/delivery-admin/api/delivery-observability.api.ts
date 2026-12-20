import { api } from '@/lib/api-client';

export type ObservabilityOverallStatus = 'healthy' | 'warning' | 'critical';
export type ObservabilitySloStatus = 'healthy' | 'warning' | 'breached';
export type ObservabilityAlertSeverity = 'warning' | 'critical';
export type ObservabilityUnit = 'pct' | 'ms' | 'count';

export interface ObservabilityRunbook {
  id: string;
  title: string;
  summary: string;
  steps: string[];
}

export interface ObservabilitySlo {
  key: string;
  title: string;
  description: string;
  target: number;
  current: number;
  targetUnit: ObservabilityUnit | string;
  currentUnit: ObservabilityUnit | string;
  ok: boolean;
  status: ObservabilitySloStatus | string;
}

export interface ObservabilityAlert {
  code: string;
  severity: ObservabilityAlertSeverity | string;
  title: string;
  message: string;
  metric: string;
  value: number;
  threshold: number;
  runbookId: string;
  runbookTitle?: string;
  detectedAt: string;
}

export interface ObservabilityTraceSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  operation: string;
  correlationId: string;
  companyId?: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  status: 'ok' | 'error' | string;
  attributes?: Record<string, string | number | boolean>;
}

export interface ObservabilityTelemetry {
  dispatch: {
    offersSent: number;
    offersAccepted: number;
    offersDeclined: number;
    offersExpired: number;
    offersCancelled: number;
    conflicts: number;
    leaseConflicts: number;
    doubleAssignments: number;
    invalidTransitions: number;
    jobsCreated: number;
    noRiderFound: number;
    timeToFirstOfferP95Ms: number;
    timeToFirstOfferCount: number;
    timeToAssignP95Ms: number;
    timeToAssignCount: number;
  };
  location: {
    total: number;
    accepted: number;
    rejected: number;
    staleRejected: number;
    spoofedRejected: number;
  };
  notifications: {
    sent: number;
    failed: number;
    skipped: number;
    deduped: number;
    retries: number;
    deadLettered: number;
  };
  realtimeGateway: {
    connections: number;
    disconnects: number;
    authFailures: number;
    sseFallbacks: number;
    pollFallbacks: number;
  };
  ledger: {
    entriesCreated: number;
    duplicateEntries: number;
    reconciliationMismatches: number;
    lastReconciledAt: string | null;
  };
}

export interface DeliveryObservabilityResponse {
  generatedAt: string;
  instance: string;
  overallStatus: ObservabilityOverallStatus | string;
  slos: ObservabilitySlo[];
  alerts: ObservabilityAlert[];
  runbooks: ObservabilityRunbook[];
  telemetry: ObservabilityTelemetry;
  http: { requests: number; errors: number; errorRate: number; p95Ms: number; avgMs: number };
  realtime: {
    emitted: number;
    acknowledged: number;
    ackRate: number;
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
    sampleSize: number;
    enoughSamples: boolean;
  };
  outbox: {
    pending: number;
    failed: number;
    dead: number;
    published: number;
    oldestDeadAt: string | null;
    available?: boolean;
  };
  notifications: {
    pendingRetries: number;
    deadLetters: number;
    deadLetterEntries?: number;
    queueAvailable?: boolean;
    sent: number;
    failed: number;
    skipped: number;
    deduped: number;
    retries: number;
    deadLettered: number;
    ledgerBatchesChecked: number;
  };
  traces: ObservabilityTraceSpan[];
  thresholds: Record<string, number>;
}

export const deliveryObservabilityApi = {
  get(): Promise<DeliveryObservabilityResponse> {
    return api<DeliveryObservabilityResponse>('/admin/delivery/observability');
  },
};

export function observabilityTone(status: unknown): 'ok' | 'warn' | 'danger' | 'neutral' {
  const value = String(status ?? '').toLowerCase();
  if (value === 'critical' || value === 'breached' || value === 'error') return 'danger';
  if (value === 'warning' || value === 'at_risk') return 'warn';
  if (value === 'healthy' || value === 'ok') return 'ok';
  return 'neutral';
}

export function formatObsDuration(ms: unknown): string {
  const value = Number(ms);
  if (!Number.isFinite(value) || value < 0) return '0 ms';
  if (value < 1000) return `${Math.round(value)} ms`;
  if (value < 60_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)} s`;
  if (value < 3_600_000) return `${(value / 60_000).toFixed(1)} m`;
  return `${(value / 3_600_000).toFixed(1)} h`;
}

export function formatObsValue(value: unknown, unit: unknown): string {
  const num = Number(value);
  const safe = Number.isFinite(num) ? num : 0;
  const kind = String(unit ?? '').toLowerCase();
  if (kind === 'pct') return `${Math.round(safe * 10) / 10}%`;
  if (kind === 'ms') return formatObsDuration(safe);
  return `${Math.round(safe * 100) / 100}`;
}

export function formatObsRatio(value: unknown): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0%';
  return `${Math.round(num * 1000) / 10}%`;
}

export function alertCounts(alerts: ObservabilityAlert[] | undefined): {
  total: number;
  critical: number;
  warning: number;
} {
  const rows = Array.isArray(alerts) ? alerts : [];
  return {
    total: rows.length,
    critical: rows.filter((alert) => alert.severity === 'critical').length,
    warning: rows.filter((alert) => alert.severity === 'warning').length,
  };
}

export function sloCounts(slos: ObservabilitySlo[] | undefined): {
  total: number;
  healthy: number;
  warning: number;
  breached: number;
} {
  const rows = Array.isArray(slos) ? slos : [];
  return {
    total: rows.length,
    healthy: rows.filter((slo) => slo.status === 'healthy' || slo.ok).length,
    warning: rows.filter((slo) => slo.status === 'warning').length,
    breached: rows.filter((slo) => slo.status === 'breached').length,
  };
}

export function findRunbook(
  runbooks: ObservabilityRunbook[] | undefined,
  id: unknown,
): ObservabilityRunbook | undefined {
  const target = String(id ?? '').trim();
  if (!target) return undefined;
  return (runbooks ?? []).find((runbook) => runbook.id === target);
}
