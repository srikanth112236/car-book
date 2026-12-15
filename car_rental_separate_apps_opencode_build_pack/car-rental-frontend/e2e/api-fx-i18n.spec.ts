import { test, expect } from '@playwright/test';
import { apiGet, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 180_000 });

test.describe('Display-only FX and tenant locale defaults', () => {
  test('public rate/conversion endpoints and SuperAdmin rate maintenance are safe and scoped', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const platform = await loginAs(request, 'platform');

    const currencies = await apiGet(request, undefined, '/fx/currencies');
    expect(currencies.status).toBe(200);
    expect(currencies.body?.pivot).toBe('INR');
    expect(currencies.body?.displayOnly).toBe(true);
    expect(currencies.body?.currencies?.some((row: any) => row.code === 'USD')).toBe(true);
    expect(currencies.body?.paymentCurrencies).toEqual(['INR']);

    const rates = await apiGet(request, undefined, '/fx/rates?base=INR');
    expect(rates.status).toBe(200);
    expect(rates.body?.base).toBe('INR');
    expect(Number(rates.body?.rates?.USD)).toBeGreaterThan(0);
    expect(rates.body?.disclaimer).toMatch(/settlement currency/i);

    const before = await apiGet(
      request,
      undefined,
      '/fx/convert?amount=1000&from=INR&to=USD',
    );
    expect(before.status).toBe(200);
    expect(before.body?.indicative).toBe(true);
    expect(before.body?.converted).toBeGreaterThan(0);
    expect(before.body?.from).toBe('INR');
    expect(before.body?.to).toBe('USD');

    const published = await apiPost(request, platform.token, '/superadmin/fx/rates', {
      quoteCurrency: 'USD',
      ratePerInr: 0.0123,
      effectiveDate: new Date().toISOString().slice(0, 10),
      note: 'E2E display-only FX publication',
    });
    expect(published.status, JSON.stringify(published.body).slice(0, 400)).toBe(201);
    expect(published.body?.rate?.quoteCurrency).toBe('USD');
    expect(Number(published.body?.rate?.ratePerInr)).toBe(0.0123);

    const after = await apiGet(
      request,
      undefined,
      '/fx/convert?amount=1000&from=INR&to=USD',
    );
    expect(after.status).toBe(200);
    expect(Number(after.body?.rate)).toBeCloseTo(0.0123, 6);
    expect(Number(after.body?.converted)).toBeCloseTo(12.3, 2);
    expect(after.body?.source).toBe('manual');

    const history = await apiGet(request, platform.token, '/superadmin/fx/history?limit=20');
    expect(history.status).toBe(200);
    expect(history.body?.data?.some((row: any) => row.quoteCurrency === 'USD' && Number(row.ratePerInr) === 0.0123)).toBe(true);

    const tenantDenied = await apiGet(request, tenant.token, '/superadmin/fx/rates');
    expect(tenantDenied.status).toBe(403);
    const invalid = await apiPost(request, platform.token, '/superadmin/fx/rates', {
      quoteCurrency: 'INR',
      ratePerInr: 2,
    });
    expect(invalid.status).toBe(400);

    // Tenant default/display locale and currency are returned by the resolver.
    const saved = await apiPatch(request, tenant.token, '/settings', {
      locale: 'hi-IN',
      displayCurrency: 'USD',
      currency: 'INR',
    });
    expect(saved.status, JSON.stringify(saved.body).slice(0, 300)).toBe(200);
    const effective = await apiGet(request, tenant.token, '/settings/locale');
    expect(effective.status).toBe(200);
    expect(effective.body?.locale).toBe('hi-IN');
    expect(effective.body?.currency).toBe('INR');
    expect(effective.body?.displayCurrency).toBe('USD');
    expect(effective.body?.paymentCurrency).toBe('INR');

    // Restore the tenant defaults so later suites stay deterministic.
    await apiPatch(request, tenant.token, '/settings', {
      locale: 'en-IN',
      displayCurrency: 'INR',
    });
  });
});
