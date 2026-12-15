import { BadRequestException } from '@nestjs/common';
import { LocaleResolverService } from './locale-resolver.service';
import { invalidateLocaleCache } from './locale-cache';

function service(company: any, branchEffective: any = {}) {
  const settings = { findOne: () => ({ lean: async () => company }) } as any;
  const branchConfig = { resolve: jest.fn(async () => ({ effective: branchEffective, config: branchEffective })) } as any;
  return { svc: new LocaleResolverService(settings, branchConfig), branchConfig };
}

describe('LocaleResolverService (S14)', () => {
  afterEach(() => invalidateLocaleCache());

  it('prefers branch overrides, then company settings, then defaults', async () => {
    const { svc } = service(
      { companyId: 'c1', currency: 'USD', locale: 'en-US', timezone: 'UTC' },
      { currency: 'INR', locale: 'hi-IN', timezone: 'Asia/Kolkata' },
    );
    const resolved = await svc.resolve('c1', 'b1');
    expect(resolved).toMatchObject({
      currency: 'INR',
      displayCurrency: 'INR',
      locale: 'hi-IN',
      timezone: 'Asia/Kolkata',
      paymentCurrency: 'INR',
      sources: { currency: 'branch', locale: 'branch', timezone: 'branch' },
    });

    invalidateLocaleCache();
    const companyOnly = service({ companyId: 'c1', currency: 'USD', locale: 'en-GB', timezone: 'UTC' });
    expect(await companyOnly.svc.resolve('c1')).toMatchObject({
      currency: 'USD',
      locale: 'en-GB',
      timezone: 'UTC',
      sources: { currency: 'company', locale: 'company', timezone: 'company' },
    });

    invalidateLocaleCache();
    const defaults = service(null);
    expect(await defaults.svc.resolve('c1')).toMatchObject({
      currency: 'INR',
      locale: 'en-IN',
      timezone: 'Asia/Kolkata',
      sources: { currency: 'default', locale: 'default', timezone: 'default' },
    });
  });

  it('ignores unsupported values and keeps a valid fallback', async () => {
    const { svc } = service(
      { companyId: 'c1', currency: 'EUR', locale: 'fr-FR', timezone: 'Not/AZone' },
      { currency: 'XYZ', locale: 'xx-XX', timezone: 'Invalid/Zone' },
    );
    const resolved = await svc.resolve('c1', 'b1');
    expect(resolved.currency).toBe('INR');
    expect(resolved.locale).toBe('en-IN');
    expect(resolved.timezone).toBe('Asia/Kolkata');
  });

  it('caches per company+branch and can be invalidated', async () => {
    const { svc, branchConfig } = service(
      { companyId: 'c1', currency: 'INR' },
      { currency: 'INR', locale: 'en-IN' },
    );
    await svc.resolve('c1', 'b1');
    await svc.resolve('c1', 'b1');
    expect(branchConfig.resolve).toHaveBeenCalledTimes(1);
    invalidateLocaleCache();
    await svc.resolve('c1', 'b1');
    expect(branchConfig.resolve).toHaveBeenCalledTimes(2);
  });

  it('guards online checkout to provider currencies', () => {
    const { svc } = service(null);
    expect(() => svc.assertOnlinePaymentCurrency('INR')).not.toThrow();
    expect(() => svc.assertOnlinePaymentCurrency('inr')).not.toThrow();
    expect(() => svc.assertOnlinePaymentCurrency('USD')).toThrow(BadRequestException);
    expect(() => svc.assertOnlinePaymentCurrency('EUR')).toThrow(BadRequestException);
  });

  it('formats dates in the configured zone across DST boundaries', () => {
    const { svc } = service(null);
    const ny = { locale: 'en-US', timezone: 'America/New_York' };
    const kolkata = { locale: 'en-IN', timezone: 'Asia/Kolkata' };
    const utc = { locale: 'en-GB', timezone: 'UTC' };

    expect(svc.formatDateTime('2026-01-15T12:00:00Z', ny)).toContain('7:00');
    expect(svc.formatDateTime('2026-07-15T12:00:00Z', ny)).toContain('8:00');
    expect(svc.formatDateTime('2026-07-15T12:00:00Z', kolkata)).toMatch(/5:30/);
    expect(svc.formatDateTime('2026-07-15T12:00:00Z', utc)).toContain('12:00');
    expect(svc.formatDateTime(undefined, utc)).toBe('');
    expect(svc.formatDateTime('not-a-date', utc)).toBe('');
  });
});
