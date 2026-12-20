import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

export type DeliveryMetricLabels = Record<string, string | number | boolean | undefined | null>;

export interface DeliveryMetricSeries {
  name: string;
  labels: Record<string, string>;
  value: number;
}

export interface DeliveryTimingSummary {
  name: string;
  labels: Record<string, string>;
  count: number;
  sumMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

export interface DeliveryMetricsSnapshot {
  generatedAt: string;
  instance: string;
  counters: DeliveryMetricSeries[];
  gauges: DeliveryMetricSeries[];
  timings: DeliveryTimingSummary[];
}

interface CounterEntry {
  name: string;
  labels: Record<string, string>;
  value: number;
}

interface TimingEntry {
  name: string;
  labels: Record<string, string>;
  count: number;
  sumMs: number;
  samples: number[];
}

const DEFAULT_TIMING_SAMPLES = 2000;
const MIN_TIMING_SAMPLES = 50;
const MAX_TIMING_SAMPLES = 10_000;
const MAX_LABEL_VALUE_LENGTH = 120;

function escapeLabel(value: string): string {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalizeLabels(labels?: DeliveryMetricLabels): Record<string, string> {
  const out: Record<string, string> = {};
  if (!labels || typeof labels !== 'object') return out;
  const keys = Object.keys(labels).sort().slice(0, 12);
  for (const key of keys) {
    const raw = labels[key];
    if (raw === undefined || raw === null) continue;
    const cleanKey = String(key).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 60);
    if (!cleanKey) continue;
    const cleanValue = String(raw).slice(0, MAX_LABEL_VALUE_LENGTH);
    if (!cleanValue) continue;
    out[cleanKey] = cleanValue;
  }
  return out;
}

function labelKey(labels: Record<string, string>): string {
  const entries = Object.entries(labels);
  if (!entries.length) return '';
  return entries.map(([key, value]) => `${key}=${value}`).join(',');
}

function metricKey(name: string, labels: Record<string, string>): string {
  const lk = labelKey(labels);
  return lk ? `${name}|${lk}` : name;
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return round2(sorted[index]);
}

function resolveTimingSamples(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.DELIVERY_OBS_TIMING_SAMPLES;
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_TIMING_SAMPLES;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_TIMING_SAMPLES;
  return Math.min(MAX_TIMING_SAMPLES, Math.max(MIN_TIMING_SAMPLES, parsed));
}

/**
 * Delivery observability metrics registry (Chunk 7.5).
 *
 * In-process counters, gauges and bounded-sample latency summaries for
 * delivery-domain flows (dispatch, realtime fallback, push/notification,
 * location, ledger). Prometheus text rendering is merged into
 * `GET /health/metrics`; admin dashboards read the structured snapshot. All
 * values/labels must be low-cardinality and PII-free (no phone/email/address).
 */
@Injectable()
export class DeliveryMetricsService {
  readonly instanceId =
    String(process.env.INSTANCE_ID || process.env.HOSTNAME || '').trim() || `pod-${randomUUID().slice(0, 8)}`;
  private readonly startedAt = Date.now();
  private readonly counters = new Map<string, CounterEntry>();
  private readonly gauges = new Map<string, CounterEntry>();
  private readonly timings = new Map<string, TimingEntry>();
  private readonly maxSamples: number;

  constructor() {
    this.maxSamples = resolveTimingSamples(process.env);
  }

  inc(name: string, labels: DeliveryMetricLabels = {}, amount = 1): number {
    const metric = String(name || '').trim();
    const delta = Number(amount);
    if (!metric || !Number.isFinite(delta) || delta === 0) return 0;
    const normalized = normalizeLabels(labels);
    const key = metricKey(metric, normalized);
    const existing = this.counters.get(key);
    if (existing) {
      existing.value += delta;
      return existing.value;
    }
    this.counters.set(key, { name: metric, labels: normalized, value: delta });
    return delta;
  }

  setGauge(name: string, value: number, labels: DeliveryMetricLabels = {}): number {
    const metric = String(name || '').trim();
    const numeric = Number(value);
    if (!metric || !Number.isFinite(numeric)) return 0;
    const normalized = normalizeLabels(labels);
    const key = metricKey(metric, normalized);
    this.gauges.set(key, { name: metric, labels: normalized, value: numeric });
    return numeric;
  }

  observe(name: string, durationMs: number, labels: DeliveryMetricLabels = {}): void {
    const metric = String(name || '').trim();
    const ms = Number(durationMs);
    if (!metric || !Number.isFinite(ms) || ms < 0) return;
    const normalized = normalizeLabels(labels);
    const key = metricKey(metric, normalized);
    let entry = this.timings.get(key);
    if (!entry) {
      entry = { name: metric, labels: normalized, count: 0, sumMs: 0, samples: [] };
      this.timings.set(key, entry);
    }
    entry.count += 1;
    entry.sumMs += ms;
    entry.samples.push(ms);
    if (entry.samples.length > this.maxSamples) {
      entry.samples.splice(0, entry.samples.length - this.maxSamples);
    }
  }

  counter(name: string, labels: DeliveryMetricLabels = {}): number {
    const normalized = normalizeLabels(labels);
    return this.counters.get(metricKey(String(name || '').trim(), normalized))?.value ?? 0;
  }

  gauge(name: string, labels: DeliveryMetricLabels = {}): number {
    const normalized = normalizeLabels(labels);
    return this.gauges.get(metricKey(String(name || '').trim(), normalized))?.value ?? 0;
  }

  sumCounter(name: string, filter: DeliveryMetricLabels = {}): number {
    const metric = String(name || '').trim();
    const wanted = Object.entries(filter)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => [String(key).replace(/[^A-Za-z0-9_]/g, '_'), String(value)] as const);
    let total = 0;
    for (const entry of this.counters.values()) {
      if (entry.name !== metric) continue;
      if (!wanted.every(([key, value]) => String(entry.labels[key] ?? '') === value)) continue;
      total += entry.value;
    }
    return total;
  }

  timingSummary(name: string, labels: DeliveryMetricLabels = {}): DeliveryTimingSummary {
    const metric = String(name || '').trim();
    const normalized = normalizeLabels(labels);
    if (Object.keys(normalized).length) {
      const entry = this.timings.get(metricKey(metric, normalized));
      return entry
        ? this.summarizeTiming(entry)
        : {
            name: metric,
            labels: normalized,
            count: 0,
            sumMs: 0,
            avgMs: 0,
            p50Ms: 0,
            p95Ms: 0,
            p99Ms: 0,
            maxMs: 0,
          };
    }
    let count = 0;
    let sumMs = 0;
    const samples: number[] = [];
    for (const entry of this.timings.values()) {
      if (entry.name !== metric) continue;
      count += entry.count;
      sumMs += entry.sumMs;
      samples.push(...entry.samples);
    }
    if (samples.length > this.maxSamples) samples.splice(0, samples.length - this.maxSamples);
    return this.buildTimingSummary(metric, {}, count, sumMs, samples);
  }

  private summarizeTiming(entry: TimingEntry): DeliveryTimingSummary {
    return this.buildTimingSummary(entry.name, entry.labels, entry.count, entry.sumMs, entry.samples);
  }

  private buildTimingSummary(
    name: string,
    labels: Record<string, string>,
    count: number,
    sumMs: number,
    samples: number[],
  ): DeliveryTimingSummary {
    const sorted = [...samples].sort((a, b) => a - b);
    return {
      name,
      labels: { ...labels },
      count,
      sumMs: round2(sumMs),
      avgMs: count ? round2(sumMs / count) : 0,
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
      p99Ms: percentile(sorted, 99),
      maxMs: sorted.length ? round2(sorted[sorted.length - 1]) : 0,
    };
  }

  snapshot(): DeliveryMetricsSnapshot {
    const counters = [...this.counters.values()]
      .map((entry) => ({ name: entry.name, labels: { ...entry.labels }, value: entry.value }))
      .sort((a, b) => `${a.name}|${labelKey(a.labels)}`.localeCompare(`${b.name}|${labelKey(b.labels)}`));
    const gauges = [...this.gauges.values()]
      .map((entry) => ({ name: entry.name, labels: { ...entry.labels }, value: entry.value }))
      .sort((a, b) => `${a.name}|${labelKey(a.labels)}`.localeCompare(`${b.name}|${labelKey(b.labels)}`));
    const timings = [...this.timings.values()]
      .map((entry) => this.summarizeTiming(entry))
      .sort((a, b) => `${a.name}|${labelKey(a.labels)}`.localeCompare(`${b.name}|${labelKey(b.labels)}`));
    return {
      generatedAt: new Date().toISOString(),
      instance: this.instanceId,
      counters,
      gauges,
      timings,
    };
  }

  private renderLabels(labels: Record<string, string>, extra?: Record<string, string>): string {
    const entries = [...Object.entries(labels), ...Object.entries(extra ?? {})];
    if (!entries.length) return '';
    return `{${entries.map(([key, value]) => `${key}="${escapeLabel(value)}"`).join(',')}}`;
  }

  renderPrometheus(): string {
    const snapshot = this.snapshot();
    const lines: string[] = [];
    const typed = new Set<string>();

    for (const row of snapshot.counters) {
      if (!typed.has(`counter:${row.name}`)) {
        typed.add(`counter:${row.name}`);
        lines.push(`# TYPE ${row.name} counter`);
      }
      lines.push(`${row.name}${this.renderLabels(row.labels)} ${row.value}`);
    }
    for (const row of snapshot.gauges) {
      if (!typed.has(`gauge:${row.name}`)) {
        typed.add(`gauge:${row.name}`);
        lines.push(`# TYPE ${row.name} gauge`);
      }
      lines.push(`${row.name}${this.renderLabels(row.labels)} ${row.value}`);
    }
    for (const row of snapshot.timings) {
      if (!typed.has(`summary:${row.name}`)) {
        typed.add(`summary:${row.name}`);
        lines.push(`# TYPE ${row.name} summary`);
      }
      const base = this.renderLabels(row.labels);
      const quantileLabels = (q: string) =>
        this.renderLabels(row.labels, { quantile: q });
      lines.push(`${row.name}${quantileLabels('0.5')} ${row.p50Ms}`);
      lines.push(`${row.name}${quantileLabels('0.95')} ${row.p95Ms}`);
      lines.push(`${row.name}${quantileLabels('0.99')} ${row.p99Ms}`);
      lines.push(`${row.name}_sum${base} ${row.sumMs}`);
      lines.push(`${row.name}_count${base} ${row.count}`);
    }
    lines.push('# HELP delivery_metrics_uptime_seconds Uptime of this metrics registry instance.');
    lines.push('# TYPE delivery_metrics_uptime_seconds gauge');
    lines.push(
      `delivery_metrics_uptime_seconds{instance="${escapeLabel(this.instanceId)}"} ${Math.floor(
        (Date.now() - this.startedAt) / 1000,
      )}`,
    );
    return lines.join('\n');
  }

  reset(): void {
    this.counters.clear();
    this.gauges.clear();
    this.timings.clear();
  }
}
