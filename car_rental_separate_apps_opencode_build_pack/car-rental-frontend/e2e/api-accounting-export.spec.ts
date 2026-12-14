import { test, expect } from '@playwright/test';
import { apiGet, loginAs } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('Accounting export', () => {
  test('returns provider-ready journal rows and CSV for a period', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const from = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
    const to = new Date().toISOString().slice(0, 10);
    const result = await apiGet(
      request,
      tenant.token,
      `/accounting-export?from=${from}&to=${to}&provider=tally`,
    );
    expect(result.status, JSON.stringify(result.body).slice(0, 300)).toBe(200);
    expect(Array.isArray(result.body.rows)).toBe(true);
    expect(result.body.csv.split('\n')[0]).toContain('debitAccount');
    expect(result.body.filename).toContain('tally');
    for (const row of result.body.rows) {
      expect(row.debitAccount).toBeTruthy();
      expect(row.creditAccount).toBeTruthy();
      expect(Number.isFinite(Number(row.total))).toBe(true);
    }
  });
});
