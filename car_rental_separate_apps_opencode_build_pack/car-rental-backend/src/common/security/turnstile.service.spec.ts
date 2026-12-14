import { ForbiddenException } from '@nestjs/common';
import { TurnstileService } from './turnstile.service';

function service(env: Record<string, string>) {
  const config = { get: (key: string) => env[key] } as any;
  return new TurnstileService(config);
}

describe('TurnstileService', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    delete process.env.TURNSTILE_SECRET;
    delete process.env.TURNSTILE_HOSTNAMES;
  });

  it('is a no-op when TURNSTILE_SECRET is not configured', async () => {
    const svc = service({});
    expect(svc.isEnabled()).toBe(false);
    await expect(svc.verify(undefined, 'lead')).resolves.toBeUndefined();
  });

  it('fails closed when enabled but the token is missing', async () => {
    const svc = service({ TURNSTILE_SECRET: 's', TURNSTILE_HOSTNAMES: 'example.com' });
    await expect(svc.verify('', 'lead')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('fails closed when no hostname allowlist is configured', async () => {
    const svc = service({ TURNSTILE_SECRET: 's' });
    await expect(svc.verify('token', 'lead')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('accepts a verified token with matching action and hostname', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, action: 'lead', hostname: 'app.example.com' }),
    }) as any;
    const svc = service({ TURNSTILE_SECRET: 's', TURNSTILE_HOSTNAMES: 'app.example.com,localhost' });
    await expect(svc.verify('token', 'lead', '1.2.3.4')).resolves.toBeUndefined();
    expect(global.fetch).toHaveBeenCalledWith(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('rejects wrong action, wrong hostname and unsuccessful verification', async () => {
    const svc = service({ TURNSTILE_SECRET: 's', TURNSTILE_HOSTNAMES: 'app.example.com' });
    for (const payload of [
      { success: true, action: 'signup', hostname: 'app.example.com' },
      { success: true, action: 'lead', hostname: 'evil.example.net' },
      { success: false, 'error-codes': ['invalid-input-response'] },
    ]) {
      global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => payload }) as any;
      await expect(svc.verify('token', 'lead')).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('fails closed when siteverify is unreachable', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('network down')) as any;
    const svc = service({ TURNSTILE_SECRET: 's', TURNSTILE_HOSTNAMES: 'app.example.com' });
    await expect(svc.verify('token', 'lead')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
