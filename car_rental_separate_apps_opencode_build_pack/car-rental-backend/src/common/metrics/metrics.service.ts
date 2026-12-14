import { Injectable } from '@nestjs/common';
import { RedisService } from '../../redis/redis.service';

const BUCKETS_MS = [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];

function escapeLabel(value: string): string {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

@Injectable()
export class MetricsService {
  private readonly counters = new Map<string, number>();
  private lastRedisSync = 0;
  private readonly durations = {
    count: 0,
    sum: 0,
    buckets: BUCKETS_MS.map(() => 0),
  };
  private readonly startedAt = Date.now();

  constructor(private readonly redis?: RedisService) {}

  record(method: string, route: string, status: number, durationMs: number): void {
    const key = `${String(method).toUpperCase()}|${route || 'unmatched'}|${status}`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + 1);
    this.durations.count += 1;
    this.durations.sum += durationMs;
    for (let i = 0; i < BUCKETS_MS.length; i += 1) {
      if (durationMs <= BUCKETS_MS[i]) this.durations.buckets[i] += 1;
    }
    const redis = this.redis?.getClient();
    if (redis) {
      void redis.hincrby('metrics:http', key, 1).catch(() => null);
      void redis.hincrby('metrics:duration', 'count', 1).catch(() => null);
      void redis.hincrby('metrics:duration', 'sumMicros', Math.round(durationMs * 1000)).catch(() => null);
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

  async snapshot() {
    const counters = await this.combinedCounters();
    let total = 0;
    let errors = 0;
    for (const [key, count] of counters) {
      const status = Number(key.split('|')[2]);
      total += count;
      if (Number.isFinite(status) && status >= 500) errors += count;
    }
    let p95 = 0;
    let cumulative = 0;
    for (let i = 0; i < BUCKETS_MS.length; i += 1) {
      cumulative += this.durations.buckets[i];
      if (this.durations.count && cumulative / this.durations.count >= 0.95) {
        p95 = BUCKETS_MS[i];
        break;
      }
    }
    const errorRate = total ? errors / total : 0;
    const p95Limit = Number(process.env.SLO_P95_MS || 1500);
    const errorLimit = Number(process.env.SLO_ERROR_RATE || 0.01);
    return {
      generatedAt: new Date().toISOString(),
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      requests: total,
      errors,
      errorRate: Math.round(errorRate * 10000) / 10000,
      p95Ms: p95,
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
    const lines: string[] = [];
    lines.push('# HELP car_rental_http_requests_total Total HTTP requests by method, route and status.');
    lines.push('# TYPE car_rental_http_requests_total counter');
    const sorted = [...(await this.combinedCounters()).entries()].sort(([a], [b]) => a.localeCompare(b));
    for (const [key, count] of sorted) {
      const [method, route, status] = key.split('|');
      lines.push(
        `car_rental_http_requests_total{method="${escapeLabel(method)}",route="${escapeLabel(route)}",status="${escapeLabel(status)}"} ${count}`,
      );
    }

    lines.push('# HELP car_rental_http_request_duration_ms HTTP request duration in milliseconds.');
    lines.push('# TYPE car_rental_http_request_duration_ms histogram');
    for (let i = 0; i < BUCKETS_MS.length; i += 1) {
      lines.push(
        `car_rental_http_request_duration_ms_bucket{le="${BUCKETS_MS[i]}"} ${this.durations.buckets[i]}`,
      );
    }
    lines.push(`car_rental_http_request_duration_ms_bucket{le="+Inf"} ${this.durations.count}`);
    lines.push(`car_rental_http_request_duration_ms_sum ${Math.round(this.durations.sum * 100) / 100}`);
    lines.push(`car_rental_http_request_duration_ms_count ${this.durations.count}`);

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
