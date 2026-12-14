import { IntegrationsService } from './integrations.service';

describe('API key rotation', () => {
  it('creates a replacement key and expires the old one after the grace window', async () => {
    const old: any = {
      _id: 'old1',
      companyId: 'comp1',
      name: 'Accounting',
      prefix: 'wh_live_old',
      scopes: ['read', 'bookings:read'],
      active: true,
      save: jest.fn(async () => undefined),
    };
    const svc: any = Object.create(IntegrationsService.prototype);
    svc.apiKeys = {
      findOne: jest.fn(async () => old),
      create: jest.fn(async (row: any) => ({ _id: 'new1', ...row })),
    };

    const result = await svc.rotateApiKey('comp1', 'admin@example.com', 'old1', 48);

    expect(result.key).toMatch(/^wh_live_/);
    expect(result.scopes).toEqual(['read', 'bookings:read']);
    expect(result.graceHours).toBe(48);
    expect(old.replacementId).toBe('new1');
    expect(old.expiresAt).toBeInstanceOf(Date);
    expect(svc.apiKeys.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Accounting',
        rotatedFromId: 'old1',
        active: true,
      }),
    );
  });
});
