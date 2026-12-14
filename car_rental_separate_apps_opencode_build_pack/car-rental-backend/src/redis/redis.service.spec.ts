import { RedisService } from './redis.service';

function service(env: Record<string, string>) {
  const config = {
    get: (key: string) => (key === 'app.redisUrl' ? env.REDIS_URL : env[key]),
  } as any;
  return new RedisService(config);
}

describe('RedisService degradation', () => {
  const originalRetry = process.env.REDIS_URL;
  afterEach(() => {
    if (originalRetry === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalRetry;
  });

  it('starts without hanging or retrying forever when Redis is unreachable', async () => {
    const svc = service({ REDIS_URL: 'redis://127.0.0.1:6399' });
    await expect(svc.onModuleInit()).resolves.toBeUndefined();
    expect(svc.ready).toBe(false);
    expect(svc.getClient()).toBeNull();
    expect(await svc.ping()).toBe('disabled');
    await svc.onModuleDestroy();
  }, 20_000);

  it('parses TLS, credentials and db into BullMQ connection options', () => {
    const svc = service({ REDIS_URL: 'redis://localhost:6379' });
    expect(svc.connectionOptions('rediss://user:pass@redis.example.com:6380/3')).toMatchObject({
      host: 'redis.example.com',
      port: 6380,
      username: 'user',
      password: 'pass',
      db: 3,
      maxRetriesPerRequest: null,
    });
    expect(svc.connectionOptions('rediss://user:pass@redis.example.com:6380/3').tls).toEqual({});
  });
});
