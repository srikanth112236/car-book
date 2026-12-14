import { Injectable } from '@nestjs/common';

/**
 * Delivery telemetry for server-emitted realtime events.
 *
 * Each domain event carries `id` + `at` (server publish time). Clients ack on
 * receipt; the gateway records the round-trip age. The ring buffer keeps the
 * pilot metric cheap and bounded.
 */
@Injectable()
export class RealtimeMetricsService {
  private readonly maxSamples = Math.max(200, Number(process.env.REALTIME_METRICS_SAMPLES || 2000));
  private latencies: number[] = [];
  private emitted = 0;
  private acknowledged = 0;
  private lastAckAt: string | null = null;

  recordEmit() {
    this.emitted += 1;
  }

  recordAck(payload: { eventId?: string; at?: string; event?: string }) {
    const at = payload?.at ? new Date(payload.at).getTime() : NaN;
    if (!Number.isFinite(at)) return;
    const latency = Math.max(0, Date.now() - at);
    this.acknowledged += 1;
    this.lastAckAt = new Date().toISOString();
    this.latencies.push(latency);
    if (this.latencies.length > this.maxSamples) {
      this.latencies.splice(0, this.latencies.length - this.maxSamples);
    }
  }

  private percentile(sorted: number[], p: number) {
    if (!sorted.length) return 0;
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Math.round(sorted[index] * 100) / 100;
  }

  snapshot() {
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const p50 = this.percentile(sorted, 50);
    const p95 = this.percentile(sorted, 95);
    const p99 = this.percentile(sorted, 99);
    const limit = Number(process.env.REALTIME_P95_MS || 2000);
    return {
      generatedAt: new Date().toISOString(),
      emitted: this.emitted,
      acknowledged: this.acknowledged,
      ackRate: this.emitted ? Math.round((this.acknowledged / this.emitted) * 10000) / 10000 : 0,
      sampleSize: sorted.length,
      p50Ms: p50,
      p95Ms: p95,
      p99Ms: p99,
      maxMs: sorted.length ? Math.round(sorted[sorted.length - 1] * 100) / 100 : 0,
      lastAckAt: this.lastAckAt,
      thresholdMs: limit,
      enoughSamples: sorted.length >= Number(process.env.REALTIME_MIN_SAMPLES || 20),
      slo: {
        p95UnderThreshold: sorted.length === 0 || p95 <= limit,
      },
    };
  }

  reset() {
    this.latencies = [];
    this.emitted = 0;
    this.acknowledged = 0;
    this.lastAckAt = null;
  }
}
