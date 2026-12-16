import { UnauthorizedException } from '@nestjs/common';
import { ApiKeyGuard, API_KEY_AUTH_KEY } from './api-key.guard';

function context(req: any): any {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => ({}),
    getClass: () => ({}),
  };
}

function guard(allowApiKey: boolean, authenticate = jest.fn()) {
  const reflector = {
    getAllAndOverride: jest.fn((key: string) =>
      key === API_KEY_AUTH_KEY ? allowApiKey : undefined,
    ),
  };
  return {
    authenticate,
    reflector,
    instance: new ApiKeyGuard({ authenticate } as any, reflector as any),
  };
}

describe('ApiKeyGuard', () => {
  it('does nothing for routes without API-key metadata', async () => {
    const authenticate = jest.fn();
    const { instance } = guard(false, authenticate);
    const req: any = { headers: { 'x-api-key': 'wh_live_test' } };
    await expect(instance.canActivate(context(req))).resolves.toBe(true);
    expect(authenticate).not.toHaveBeenCalled();
    expect(req.user).toBeUndefined();
  });

  it('authenticates a key-only request and attaches the API-client identity', async () => {
    const authenticate = jest.fn(async () => ({
      _id: 'key1',
      prefix: 'wh_live_12345678',
      companyId: 'comp1',
      scopes: ['read'],
    }));
    const { instance } = guard(true, authenticate);
    const req: any = { headers: { 'x-api-key': 'wh_live_secret' }, ip: '127.0.0.1' };
    await expect(instance.canActivate(context(req))).resolves.toBe(true);
    expect(authenticate).toHaveBeenCalledWith(
      'wh_live_secret',
      expect.objectContaining({ ip: '127.0.0.1', method: undefined }),
    );
    expect(req.user).toMatchObject({
      sub: 'api:key1',
      role: 'API_CLIENT',
      companyId: 'comp1',
      isApiKey: true,
    });
    expect(req.user.permissions).toEqual(
      expect.arrayContaining(['bookings.view', 'invoices.view']),
    );
  });

  it('rejects a missing or invalid API key on annotated routes', async () => {
    const missing = guard(true, jest.fn());
    await expect(missing.instance.canActivate(context({ headers: {} }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const invalid = guard(true, jest.fn(async () => null));
    await expect(
      invalid.instance.canActivate(context({ headers: { 'x-api-key': 'bad' } })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('is idempotent when the controller-level guard runs after the global guard', async () => {
    const authenticate = jest.fn();
    const { instance } = guard(true, authenticate);
    const req: any = { headers: { 'x-api-key': 'wh_live_secret' }, user: { isApiKey: true } };
    await expect(instance.canActivate(context(req))).resolves.toBe(true);
    expect(authenticate).not.toHaveBeenCalled();
  });
});
