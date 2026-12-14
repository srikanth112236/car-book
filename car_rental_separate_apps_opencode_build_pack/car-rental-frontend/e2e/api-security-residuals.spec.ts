import { test, expect } from '@playwright/test';
import { apiGet, apiPost, loginAs, uniqueToken } from './helpers';

test.describe('Security/data residuals', () => {
  test('sensitive driver fields round-trip as plaintext through the API', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = uniqueToken('enc');
    const branches = await apiGet(request, tenant.token, '/branches');
    const rows = branches.body?.data ?? branches.body ?? [];
    const branchId = rows[0]?._id;

    const created = await apiPost(request, tenant.token, '/drivers', {
      name: `Encryption ${token}`,
      phone: `9${Math.floor(100000000 + Math.random() * 800000000)}`,
      branchId,
      aadhaarNumber: '123456789012',
      bankAccountNumber: '0011223344556677',
      ifscCode: 'HDFC0001234',
    });
    expect([200, 201], JSON.stringify(created.body).slice(0, 500)).toContain(created.status);
    const driverId = String(
      created.body?._id || created.body?.data?._id || created.body?.driver?._id,
    );
    expect(driverId, JSON.stringify(created.body).slice(0, 800)).toMatch(/^[a-f0-9]{24}$/i);

    try {
      const fetched = await apiGet(request, tenant.token, `/drivers/${driverId}`);
      expect(fetched.status).toBe(200);
      expect(fetched.body?.aadhaarNumber).toBe('123456789012');
      expect(fetched.body?.bankAccountNumber).toBe('0011223344556677');
      expect(fetched.body?.ifscCode).toBe('HDFC0001234');
      expect(String(fetched.body?.aadhaarNumber)).not.toMatch(/^enc:v1:/);
    } finally {
      await apiPost(request, tenant.token, `/drivers/${driverId}/delete`, {}).catch(() => undefined);
    }
  });
});
