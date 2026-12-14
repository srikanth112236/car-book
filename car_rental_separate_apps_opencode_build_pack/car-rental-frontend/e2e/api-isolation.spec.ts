import { test, expect } from '@playwright/test';
import { COMPANY_ID, apiGet, apiPost, loginAs } from './helpers';

test.describe('API · role isolation and data leakage', () => {
  test('customer cannot read staff or platform surfaces', async ({ request }) => {
    const customer = await loginAs(request, 'customer');
    for (const path of ['/leads', '/users', '/payments', '/vehicles?limit=1', '/superadmin/tenants']) {
      const result = await apiGet(request, customer.token, path);
      expect([401, 403], `customer ${path}`).toContain(result.status);
    }
    const offers = await apiGet(request, customer.token, `/public/offers?companyId=${COMPANY_ID}`);
    expect(offers.status).toBe(200);
  });

  test('fleet manager cannot read money, users or platform data', async ({ request }) => {
    const fleet = await loginAs(request, 'fleet');
    const vehicles = await apiGet(request, fleet.token, '/vehicles?limit=1');
    expect(vehicles.status).toBe(200);

    for (const path of ['/payments', '/invoices', '/users', '/superadmin/tenants']) {
      const result = await apiGet(request, fleet.token, path);
      expect([401, 403], `fleet ${path}`).toContain(result.status);
    }
  });

  test('sales executive can read leads but not finance or platform data', async ({ request }) => {
    const sales = await loginAs(request, 'sales');
    const leads = await apiGet(request, sales.token, '/leads?limit=1');
    expect(leads.status).toBe(200);

    for (const path of ['/payments', '/invoices', '/users', '/superadmin/tenants']) {
      const result = await apiGet(request, sales.token, path);
      expect([401, 403], `sales ${path}`).toContain(result.status);
    }
  });

  test('accountant can read finance but not fleet administration', async ({ request }) => {
    const accountant = await loginAs(request, 'accountant');
    for (const path of ['/payments?limit=1', '/invoices?limit=1', '/reports/financial-summary?branchId=all']) {
      const result = await apiGet(request, accountant.token, path);
      expect(result.status, `accountant ${path}`).toBe(200);
    }
    for (const path of ['/vehicles?limit=1', '/users', '/superadmin/tenants']) {
      const result = await apiGet(request, accountant.token, path);
      expect([401, 403], `accountant ${path}`).toContain(result.status);
    }
  });

  test('booking agent can read bookings but not payments or users', async ({ request }) => {
    const booking = await loginAs(request, 'booking');
    const bookings = await apiGet(request, booking.token, '/bookings?limit=1');
    expect(bookings.status).toBe(200);
    for (const path of ['/payments', '/users', '/superadmin/tenants']) {
      const result = await apiGet(request, booking.token, path);
      expect([401, 403], `booking ${path}`).toContain(result.status);
    }
  });

  test('tenant admin can use core modules but not the platform console', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    for (const path of [
      '/leads?limit=1',
      '/customers?limit=1',
      '/bookings?limit=1',
      '/vehicles?limit=1',
      '/payments?limit=1',
      '/reports/financial-summary?branchId=all',
      '/content/blogs?limit=1',
    ]) {
      const result = await apiGet(request, tenant.token, path);
      expect(result.status, `tenant ${path}`).toBe(200);
    }
    const superadmin = await apiGet(request, tenant.token, '/superadmin/tenants');
    expect([401, 403]).toContain(superadmin.status);
  });

  test('platform superadmin should not receive tenant business records', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const tenants = await apiGet(request, platform.token, '/superadmin/tenants');
    expect(tenants.status).toBe(200);
    const tenantRows = Array.isArray(tenants.body) ? tenants.body : tenants.body?.value ?? tenants.body?.data ?? [];
    expect(Array.isArray(tenantRows)).toBeTruthy();
    expect(tenantRows.some((row: any) => row.companyId === COMPANY_ID || row.slug === 'demo-city-rentals')).toBe(true);

    const leads = await apiGet(request, platform.token, '/leads?limit=5');
    if (leads.status === 200) {
      const rows = leads.body?.data ?? [];
      const leaked = rows.filter((row: any) => row.companyId === COMPANY_ID);
      expect(leaked, 'platform token must not see tenant leads').toHaveLength(0);
    } else {
      expect([401, 403]).toContain(leads.status);
    }
  });

  test('x-company-id header cannot change tenant data scope', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const result = await apiGet(request, tenant.token, '/leads?limit=50', {
      'x-company-id': 'comp_attacker',
    });
    expect(result.status).toBe(200);
    const rows = result.body?.data ?? [];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row: any) => row.companyId === COMPANY_ID)).toBe(true);
  });

  test('customer portal track requires the owner token and own contact', async ({ request }) => {
    const customer = await loginAs(request, 'customer');
    const own = await apiPost(request, customer.token, '/public/track', {
      phone: customer.user.email,
      companyId: COMPANY_ID,
    });
    expect([200, 201]).toContain(own.status);
    expect(own.body.success).toBe(true);
    expect(own.body.customer.email).toBe(customer.user.email);

    const anonymous = await apiPost(request, undefined, '/public/track', {
      phone: customer.user.email,
      companyId: COMPANY_ID,
    });
    expect([401, 403]).toContain(anonymous.status);

    const other = await apiPost(request, customer.token, '/public/track', {
      phone: '9876500001',
      companyId: COMPANY_ID,
    });
    expect([401, 403]).toContain(other.status);
  });

  test('portal data response is scoped to the signed-in customer', async ({ request }) => {
    const customer = await loginAs(request, 'customer');
    const track = await apiPost(request, customer.token, '/public/track', {
      phone: customer.user.email,
      companyId: COMPANY_ID,
    });
    expect([200, 201]).toContain(track.status);
    const customerId = String(track.body.customer._id);
    for (const booking of track.body.bookings ?? []) {
      if (booking.customerId) expect(String(booking.customerId)).toBe(customerId);
    }
    for (const lead of track.body.leads ?? []) {
      const email = String(lead.email ?? '').toLowerCase();
      const phone = String(lead.phone ?? '').replace(/\D/g, '').slice(-10);
      const ownPhone = String(track.body.customer.phone ?? '').replace(/\D/g, '').slice(-10);
      expect(email === String(track.body.customer.email).toLowerCase() || phone === ownPhone).toBe(true);
    }
  });
});
