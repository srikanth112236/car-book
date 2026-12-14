import { MetricsService } from './metrics.service';

function fakeRedis(store: Record<string, Record<string, string>> = {}) {
  const hgetall = jest.fn(async (key: string) => store[key] ?? {});
  const hincrby = jest.fn(async () => 1);
  const hset = jest.fn(async () => 1);
  return {
    redis: { getClient: () => ({ hgetall, hincrby, hset }) } as any,
    spies: { hgetall, hincrby, hset },
  };
}

describe('MetricsService', () => {
  const previousInstance = process.env.INSTANCE_ID;
  beforeEach(() => {
    process.env.INSTANCE_ID = 'pod-test';
  });
  afterAll(() => {
    if (previousInstance === undefined) delete process.env.INSTANCE_ID;
    else process.env.INSTANCE_ID = previousInstance;
  });

  it('reports local counters and latency when Redis is absent', async () => {
    const svc = new MetricsService(undefined);
    svc.record('GET', '/vehicles', 200, 20);
    svc.record('GET', '/vehicles', 500, 300);

    const snapshot = await svc.snapshot();
    expect(snapshot.instance).toBe('pod-test');
    expect(snapshot.requests).toBe(2);
    expect(snapshot.errors).toBe(1);
    expect(snapshot.errorRate).toBe(0.5);
    expect(snapshot.p95Ms).toBe(50);
    expect(snapshot.cluster.count).toBe(1);
  });

  it('uses Redis as the shared truth across pods', async () => {
    const { redis } = fakeRedis({
      'metrics:http': {
        'GET|/vehicles|200': '6',
        'GET|/bookings|500': '2',
      },
      'metrics:duration': { count: '8', sumMicros: '400000' },
      'metrics:duration:buckets': { le_25: '8' },
      'metrics:instances': { 'pod-a': String(Date.now()), 'pod-b': String(Date.now()) },
    });
    const svc = new MetricsService(redis);
    svc.record('GET', '/local-only', 200, 10); // local rows are superseded by Redis

    const snapshot = await svc.snapshot();
    expect(snapshot.requests).toBe(8);
    expect(snapshot.errors).toBe(2);
    expect(snapshot.p95Ms).toBe(25);
    expect(snapshot.avgMs).toBe(50);
    expect(snapshot.cluster.count).toBe(2);
    expect(snapshot.cluster.instances.map((row) => row.id)).toEqual(['pod-a', 'pod-b']);
  });

  it('falls back to local metrics when Redis reads fail', async () => {
    const { redis } = fakeRedis();
    (redis.getClient() as any).hgetall = jest.fn(async () => {
      throw new Error('redis down');
    });
    const svc = new MetricsService(redis);
    svc.record('GET', '/health', 200, 15);

    const snapshot = await svc.snapshot();
    expect(snapshot.requests).toBe(1);
    expect(snapshot.cluster.count).toBe(1);
    expect(snapshot.p95Ms).toBe(25);
  });

  it('records a per-pod heartbeat at most once per interval', async () => {
    const { redis, spies } = fakeRedis();
    const svc = new MetricsService(redis);
    svc.record('GET', '/a', 200, 10);
    svc.record('GET', '/b', 200, 12);

    expect(spies.hset).toHaveBeenCalledTimes(1);
    expect(spies.hset).toHaveBeenCalledWith('metrics:instances', 'pod-test', expect.any(String));
  });

  it('renders cluster and instance series for Prometheus', async () => {
    const { redis } = fakeRedis({
      'metrics:http': { 'GET|/vehicles|200': '3' },
      'metrics:duration': { count: '3', sumMicros: '90000' },
      'metrics:duration:buckets': { le_50: '3' },
      'metrics:instances': { 'pod-a': String(Date.now()) },
    });
    const svc = new MetricsService(redis);
    svc.record('GET', '/vehicles', 200, 12);

    const text = await svc.render();
    expect(text).toContain('car_rental_http_requests_total{method="GET",route="/vehicles",status="200"} 3');
    expect(text).toContain('car_rental_cluster_instances 1');
    expect(text).toContain('car_rental_instance_info{instance="pod-test"} 1');
    expect(text).toContain('car_rental_instance_http_requests_total{instance="pod-test"');
    expect(text).toContain('car_rental_http_p95_ms');
  });
});
