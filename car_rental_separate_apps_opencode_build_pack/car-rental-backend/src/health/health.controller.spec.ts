import { HealthController } from './health.controller';

function buildHarness() {
  const notificationHealth = {
    overallStatus: 'healthy',
    alerts: [],
    summary: { totalDeliveries: 4 },
  };
  const notificationOps = {
    renderPrometheus: jest.fn(
      async () =>
        '# HELP car_rental_notification_observability_available 1\ncar_rental_notification_observability_available 1',
    ),
    getHealth: jest.fn(async () => notificationHealth),
  };
  const controller = new HealthController(
    { readyState: 1 } as any,
    { evaluate: jest.fn(async () => ({ ready: true, failedRequired: [], warnings: [] })) } as any,
    {
      render: jest.fn(async () => '# global metrics'),
      snapshot: jest.fn(async () => ({ requests: 3 })),
    } as any,
    { status: jest.fn(async () => ({})) } as any,
    { snapshot: jest.fn(() => ({ emitted: 1 })) } as any,
    { renderPrometheus: jest.fn(() => '# delivery metrics'), snapshot: jest.fn(() => ({})) } as any,
    { renderPrometheus: jest.fn(() => '# rides metrics'), snapshot: jest.fn(() => ({})) } as any,
    notificationOps as any,
  );
  return { controller, notificationOps, notificationHealth };
}

function responseStub() {
  const res: any = {
    setHeader: jest.fn(),
    status: jest.fn(() => res),
    json: jest.fn((body: any) => body),
    send: jest.fn((body: any) => body),
  };
  return res;
}

describe('HealthController notification observability integration (Phase 6)', () => {
  it('appends notification Prometheus metrics to GET /health/metrics', async () => {
    const { controller } = buildHarness();
    const res = responseStub();
    await controller.metricsText({ headers: {} } as any, res);
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Type',
      'text/plain; version=0.0.4; charset=utf-8',
    );
    const body = res.send.mock.calls[0][0];
    expect(body).toContain('# global metrics');
    expect(body).toContain('# delivery metrics');
    expect(body).toContain('# rides metrics');
    expect(body).toContain('car_rental_notification_observability_available 1');
  });

  it('includes the notification health snapshot in GET /health/slo', async () => {
    const { controller, notificationHealth } = buildHarness();
    const res = responseStub();
    await controller.slo({ headers: {} } as any, res);
    const body = res.json.mock.calls[0][0];
    expect(body).toMatchObject({
      ready: true,
      realtime: { emitted: 1 },
      delivery: {},
      rides: {},
      notifications: notificationHealth,
    });
  });

  it('still serves health endpoints when notification observability fails', async () => {
    const { controller, notificationOps } = buildHarness();
    (notificationOps.renderPrometheus as jest.Mock).mockRejectedValueOnce(new Error('down'));
    (notificationOps.getHealth as jest.Mock).mockRejectedValueOnce(new Error('down'));

    const metricsRes = responseStub();
    await controller.metricsText({ headers: {} } as any, metricsRes);
    expect(metricsRes.send.mock.calls[0][0]).toContain('# global metrics');
    expect(metricsRes.send.mock.calls[0][0]).not.toContain('notification');

    const sloRes = responseStub();
    await controller.slo({ headers: {} } as any, sloRes);
    expect(sloRes.json.mock.calls[0][0]).toMatchObject({ ready: true });
    expect(sloRes.json.mock.calls[0][0].notifications).toBeUndefined();
  });
});
