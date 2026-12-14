import { test, expect } from '@playwright/test';

const BASE = process.env.API_BASE || 'http://localhost:4100/api/v1';

test.describe('Production readiness and observability', () => {
  test('readiness and Prometheus metrics endpoints are live', async ({ request }) => {
    const live = await request.get(`${BASE}/health`);
    expect(live.status()).toBe(200);

    const ready = await request.get(`${BASE}/health/ready`);
    expect(ready.status()).toBe(200);
    const body = await ready.json();
    expect(body.success).toBe(true);
    expect(body.ready).toBe(true);
    expect(body.checks?.mongo?.ok).toBe(true);
    expect(Array.isArray(body.failedRequired)).toBe(true);

    const metrics = await request.get(`${BASE}/health/metrics`);
    expect(metrics.status()).toBe(200);
    expect(metrics.headers()['content-type']).toContain('text/plain');
    const text = await metrics.text();
    expect(text).toContain('car_rental_http_requests_total');
    expect(text).toContain('car_rental_http_request_duration_ms');
    expect(text).toContain('car_rental_process_uptime_seconds');
  });
});
