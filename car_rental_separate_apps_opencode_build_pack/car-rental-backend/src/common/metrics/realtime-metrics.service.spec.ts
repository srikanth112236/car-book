import { RealtimeMetricsService } from './realtime-metrics.service';

describe('RealtimeMetricsService', () => {
  it('computes p95 from client acknowledgements', () => {
    const svc = new RealtimeMetricsService();
    svc.recordEmit();
    svc.recordEmit();
    svc.recordAck({ at: new Date(Date.now() - 100).toISOString() });
    svc.recordAck({ at: new Date(Date.now() - 300).toISOString() });
    const snap = svc.snapshot();
    expect(snap.acknowledged).toBe(2);
    expect(snap.emitted).toBe(2);
    expect(snap.p95Ms).toBeGreaterThanOrEqual(250);
    expect(snap.ackRate).toBe(1);
  });

  it('fails the SLO when p95 exceeds the threshold', () => {
    const svc = new RealtimeMetricsService();
    svc.recordAck({ at: new Date(Date.now() - 3500).toISOString() });
    const snap = svc.snapshot();
    expect(snap.p95Ms).toBeGreaterThan(2000);
    expect(snap.slo.p95UnderThreshold).toBe(false);
  });

  it('ignores malformed acknowledgements', () => {
    const svc = new RealtimeMetricsService();
    svc.recordAck({});
    svc.recordAck({ at: 'not-a-date' });
    expect(svc.snapshot().acknowledged).toBe(0);
  });
});
