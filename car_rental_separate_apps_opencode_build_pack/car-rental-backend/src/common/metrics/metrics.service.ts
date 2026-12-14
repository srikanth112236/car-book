import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RedisService } from '../../redis/redis.service';

const BUCKETS_MS = [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
const HEARTBEAT_MS = 10_000;

function escapeLabel(value: string): string {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

type DurationSnapshot = {
  count: number;
  sumMs: number;
  buckets: number[];
};

@Injectable()
export class MetricsService {
  private readonly counters = new Map<string, number>();
  private readonly instanceId =
    String(process.env.INSTANCE_ID || process.env.HOSTNAME || '').trim() || `pod-${randomUUID().slice(0, 8)}`;
  private lastHeartbeat = 0;
  private readonly durations: DurationSnapshot = {
    count: 0,
    sumMs: 0,
    buckets: BUCKETS_MS.map(() => 0),
  };
  private readonly startedAt = Date.now();

  constructor(private readonly redis?: RedisService) {}

  record(method: string, route: string, status: number, durationMs: number): void {
    const key = `${String(method).toUpperCase()}|${route || 'unmatched'}|${status}`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + 1);
    this.durations.count += 1;
    this.durations.sumMs += durationMs;
    for (let i = 0; i < BUCKETS_MS.length; i += 1) {
      if (durationMs <= BUCKETS_MS[i]) this.durations.buckets[i] += 1;
    }
    const redis = this.redis?.getClient();
    if (redis) {
      void redis.hincrby('metrics:http', key, 1).catch(() => null);
      void redis.hincrby('metrics:duration', 'count', 1).catch(() => null);
      void redis.hincrby('metrics:duration', 'sumMicros', Math.round(durationMs * 1000)).catch(() => null);
      for (let i = 0; i < BUCKETS_MS.length; i += 1) {
        if (durationMs <= BUCKETS_MS[i]) {
          void redis.hincrby('metrics:duration:buckets', `le_${BUCKETS_MS[i]}`, 1).catch(() => null);
        }
      }
      this.heartbeat(redis);
    }
  }

  /**
   * Register this pod in a shared Redis hash at most every 10s. Dashboards use
   * it to show how many replicas are reporting; missing Redis degrades to a
   * single-pod view and never retries in a loop (the client is configured with
   * retryStrategy: () => null and no offline queue).
   */
  private heartbeat(redis: any): void {
    const now = Date.now();
    if (now - this.lastHeartbeat < HEARTBEAT_MS) return;
    this.lastHeartbeat = now;
    void redis.hset('metrics:instances', this.instanceId, String(now)).catch(() => null);
  }

  private localDuration(): DurationSnapshot {
    return {
      count: this.durations.count,
      sumMs: this.durations.sumMs,
      buckets: [...this.durations.buckets],
    };
  }

  /**
   * Redis is the shared truth across replicas when available. The local
   * snapshot is the fallback for a single pod, including when Redis is down.
   */
  private async combinedDuration(): Promise<DurationSnapshot> {
    const local = this.localDuration();
    const redis = this.redis?.getClient();
    if (!redis) return local;
    try {
      const [totals, buckets] = await Promise.all([
        redis.hgetall('metrics:duration'),
        redis.hgetall('metrics:duration:buckets'),
      ]);
      const count = Number(totals?.count);
      if (!Number.isFinite(count) || count <= 0) return local;
      const hasBuckets = buckets && Object.keys(buckets).length > 0;
      return {
        count,
        sumMs: (Number(totals?.sumMicros) || 0) / 1000,
        buckets: hasBuckets
          ? BUCKETS_MS.map((le) => Number(buckets[`le_${le}`]) || 0)
          : local.buckets,
      };
    } catch {
      return local;
    }
  }

  private async combinedCounters(): Promise<Map<string, number>> {
    const merged = new Map(this.counters);
    const redis = this.redis?.getClient();
    if (!redis) return merged;
    try {
      const remote = await redis.hgetall('metrics:http');
      if (remote && Object.keys(remote).length > 0) {
        // Redis is the shared truth when available; local map is the fallback.
        return new Map(Object.entries(remote).map(([key, value]) => [key, Number(value) || 0]));
      }
    } catch {
      /* fall back to local */
    }
    return merged;
  }

  private async clusterInstances(): Promise<{ count: number; instances: Array<{ id: string; lastSeenAt: string }> }> {
    const redis = this.redis?.getClient();
    const fallback = {
      count: 1,
      instances: [{ id: this.instanceId, lastSeenAt: new Date().toISOString() }],
    };
    if (!redis) return fallback;
    try {
      const raw = await redis.hgetall('metrics:instances');
      const instances = Object.entries(raw || {})
        .map(([id, at]) => ({ id, lastSeenAt: new Date(Number(at) || Date.now()).toISOString() }))
        .sort((a, b) => a.id.localeCompare(b.id));
      if (!instances.length) return fallback;
      return { count: instances.length, instances };
    } catch {
      return fallback;
    }
  }

  private p95(buckets: number[], count: number): number {
    if (!count) return 0;
    let cumulative = 0;
    for (let i = 0; i < BUCKETS_MS.length; i += 1) {
      cumulative += buckets[i] ?? 0;
      if (cumulative / count >= 0.95) return BUCKETS_MS[i];
    }
    return BUCKETS_MS[BUCKETS_MS.length - 1];
  }

  async snapshot() {
    const [counters, durations, cluster] = await Promise.all([
      this.combinedCounters(),
      this.combinedDuration(),
      this.clusterInstances(),
    ]);
    let total = 0;
    let errors = 0;
    for (const [key, count] of counters) {
      const status = Number(key.split('|')[2]);
      total += count;
      if (Number.isFinite(status) && status >= 500) errors += count;
    }
    const p95 = this.p95(durations.buckets, durations.count);
    const errorRate = total ? errors / total : 0;
    const p95Limit = Number(process.env.SLO_P95_MS || 1500);
    const errorLimit = Number(process.env.SLO_ERROR_RATE || 0.01);
    return {
      generatedAt: new Date().toISOString(),
      instance: this.instanceId,
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      requests: total,
      errors,
      errorRate: Math.round(errorRate * 10000) / 10000,
      avgMs: durations.count ? Math.round((durations.sumMs / durations.count) * 100) / 100 : 0,
      p95Ms: p95,
      cluster,
      thresholds: { p95Ms: p95Limit, errorRate: errorLimit },
      slo: {
        latencyOk: p95 === 0 || p95 <= p95Limit,
        errorRateOk: errorRate <= errorLimit,
      },
      alerts: [
        ...(p95 > p95Limit ? [{ severity: 'warning', code: 'latency_p95', message: `p95 ${p95}ms exceeds ${p95Limit}ms` }] : []),
        ...(errorRate > errorLimit ? [{ severity: 'critical', code: 'error_rate', message: `5xx rate ${Math.round(errorRate * 10000) / 100}% exceeds ${errorLimit * 100}%` }] : []),
      ],
    };
  }

  async render(): Promise<string> {
    const [counters, durations, cluster] = await Promise.all([
      this.combinedCounters(),
      this.combinedDuration(),
      this.clusterInstances(),
    ]);
    const lines: string[] = [];
    lines.push('# HELP car_rental_http_requests_total Total HTTP requests across reporting pods by method, route and status.');
    lines.push('# TYPE car_rental_http_requests_total counter');
    const sorted = [...counters.entries()].sort(([a], [b]) => a.localeCompare(b));
    for (const [key, count] of sorted) {
      const [method, route, status] = key.split('|');
      lines.push(
        `car_rental_http_requests_total{method="${escapeLabel(method)}",route="${escapeLabel(route)}",status="${escapeLabel(status)}"} ${count}`,
      );
    }

    lines.push('# HELP car_rental_http_p95_ms Cluster p95 latency in milliseconds.');
    lines.push('# TYPE car_rental_http_p95_ms gauge');
    lines.push(`car_rental_http_p95_ms ${this.p95(durations.buckets, durations.count)}`);
    lines.push('# HELP car_rental_http_error_rate Cluster 5xx rate.');
    lines.push('# TYPE car_rental_http_error_rate gauge');
    const total = [...counters.values()].reduce((sum, value) => sum + value, 0);
    const errors = [...counters.entries()].reduce((sum, [key, value]) => {
      const status = Number(key.split('|')[2]);
      return sum + (Number.isFinite(status) && status >= 500 ? value : 0);
    }, 0);
    lines.push(`car_rental_http_error_rate ${total ? Math.round((errors / total) * 10000) / 10000 : 0}`);

    lines.push('# HELP car_rental_http_request_duration_ms Cluster HTTP request duration in milliseconds.');
    lines.push('# TYPE car_rental_http_request_duration_ms histogram');
    for (let i = 0; i < BUCKETS_MS.length; i += 1) {
      lines.push(
        `car_rental_http_request_duration_ms_bucket{le="${BUCKETS_MS[i]}"} ${durations.buckets[i] ?? 0}`,
      );
    }
    lines.push(`car_rental_http_request_duration_ms_bucket{le="+Inf"} ${durations.count}`);
    lines.push(`car_rental_http_request_duration_ms_sum ${Math.round(durations.sumMs * 100) / 100}`);
    lines.push(`car_rental_http_request_duration_ms_count ${durations.count}`);

    lines.push('# HELP car_rental_instance_info Reporting API instance.');
    lines.push('# TYPE car_rental_instance_info gauge');
    lines.push(`car_rental_instance_info{instance="${escapeLabel(this.instanceId)}"} 1`);
    lines.push('# HELP car_rental_instance_uptime_seconds Uptime of this instance.');
    lines.push('# TYPE car_rental_instance_uptime_seconds gauge');
    lines.push(`car_rental_instance_uptime_seconds{instance="${escapeLabel(this.instanceId)}"} ${Math.floor((Date.now() - this.startedAt) / 1000)}`);
    lines.push('# HELP car_rental_instance_http_requests_total Requests served by this instance.');
    lines.push('# TYPE car_rental_instance_http_requests_total counter');
    let localTotal = 0;
    let localErrors = 0;
    for (const [key, count] of this.counters) {
      const [method, route, status] = key.split('|');
      const statusNumber = Number(status);
      localTotal += count;
      if (Number.isFinite(statusNumber) && statusNumber >= 500) localErrors += count;
      lines.push(
        `car_rental_instance_http_requests_total{instance="${escapeLabel(this.instanceId)}",method="${escapeLabel(method)}",route="${escapeLabel(route)}",status="${escapeLabel(status)}"} ${count}`,
      );
    }
    lines.push(`car_rental_instance_http_error_rate{instance="${escapeLabel(this.instanceId)}"} ${localTotal ? Math.round((localErrors / localTotal) * 10000) / 10000 : 0}`);
    lines.push(`car_rental_instance_http_request_duration_ms_count{instance="${escapeLabel(this.instanceId)}"} ${this.durations.count}`);

    lines.push('# HELP car_rental_cluster_instances Number of API replicas currently reporting.');
    lines.push('# TYPE car_rental_cluster_instances gauge');
    lines.push(`car_rental_cluster_instances ${cluster.count}`);
    lines.push('# HELP car_rental_cluster_instance_last_seen_seconds Unix time of the last heartbeat per replica.');
    lines.push('# TYPE car_rental_cluster_instance_last_seen_seconds gauge');
    for (const instance of cluster.instances) {
      lines.push(
        `car_rental_cluster_instance_last_seen_seconds{instance="${escapeLabel(instance.id)}"} ${Math.floor(new Date(instance.lastSeenAt).getTime() / 1000)}`,
      );
    }

    const mem = process.memoryUsage();
    lines.push('# HELP car_rental_process_uptime_seconds Process uptime in seconds.');
    lines.push('# TYPE car_rental_process_uptime_seconds gauge');
    lines.push(`car_rental_process_uptime_seconds ${Math.floor((Date.now() - this.startedAt) / 1000)}`);
    lines.push('# HELP car_rental_process_resident_memory_bytes Resident memory in bytes.');
    lines.push('# TYPE car_rental_process_resident_memory_bytes gauge');
    lines.push(`car_rental_process_resident_memory_bytes ${mem.rss}`);
    lines.push('# HELP car_rental_nodejs_heap_used_bytes Node heap used in bytes.');
    lines.push('# TYPE car_rental_nodejs_heap_used_bytes gauge');
    lines.push(`car_rental_nodejs_heap_used_bytes ${mem.heapUsed}`);
    return `${lines.join('\n')}\n`;
  }
}
