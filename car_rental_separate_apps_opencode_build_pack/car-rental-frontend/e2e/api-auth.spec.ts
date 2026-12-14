import { test, expect } from '@playwright/test';
import { API_BASE, CREDENTIALS, apiGet, apiPost, getSwagger, loginAs } from './helpers';

test.describe('API · health, auth and route inventory', () => {
  test('health endpoints respond', async ({ request }) => {
    const health = await request.get(`${API_BASE}/health`);
    expect(health.status()).toBe(200);
    const body = await health.json();
    expect(body.status).toBe('ok');

    const ready = await request.get(`${API_BASE}/health/ready`);
    expect([200, 503]).toContain(ready.status());
  });

  test('Swagger inventory covers the expected modules', async ({ request }) => {
    const swagger = await getSwagger(request);
    const paths = Object.keys(swagger.paths);
    let operations = 0;
    const tags = new Map<string, number>();

    for (const path of paths) {
      for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
        const operation = swagger.paths[path][method];
        if (!operation) continue;
        operations += 1;
        for (const tag of operation.tags ?? ['untagged']) {
          tags.set(tag, (tags.get(tag) ?? 0) + 1);
        }
      }
    }

    expect(operations).toBeGreaterThanOrEqual(250);
    for (const expected of [
      'auth',
      'users',
      'roles',
      'crm',
      'bookings',
      'fleet',
      'finance',
      'reports',
      'superadmin',
      'portal',
      'content',
      'public-content',
    ]) {
      expect(tags.get(expected), `swagger module ${expected}`).toBeGreaterThan(0);
    }
  });

  test('all seeded roles can authenticate', async ({ request }) => {
    const expectedRoles: Record<string, string> = {
      platform: 'SUPERADMIN',
      tenant: 'TENANT_ADMIN',
      fleet: 'Fleet Manager',
      sales: 'SALES_EXECUTIVE',
      accountant: 'Accountant',
      booking: 'Booking Agent',
      customer: 'CUSTOMER',
    };

    for (const [role, expectedRole] of Object.entries(expectedRoles)) {
      const session = await loginAs(request, role as any);
      expect(session.token, `${role} access token`).toBeTruthy();
      expect(session.user.role, `${role} role`).toBe(expectedRole);
      const me = await apiGet(request, session.token, '/auth/me');
      expect(me.status, `${role} /auth/me`).toBe(200);
    }
  });

  test('tenant admin carries wildcard permissions and platform flag', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    expect(tenant.permissions).toContain('*');
    expect(tenant.user.companyId).toBe('comp_demo_seed01');
    expect(tenant.user.isPlatformSuperAdmin).toBe(false);

    const platform = await loginAs(request, 'platform');
    expect(platform.user.isPlatformSuperAdmin).toBe(true);
    expect(platform.user.companyId).toBe('platform_global');
  });

  test('invalid credentials are rejected', async ({ request }) => {
    const response = await apiPost(request, undefined, '/auth/login', {
      email: CREDENTIALS.tenant.email,
      password: 'definitely-wrong',
    });
    expect(response.status).toBe(401);
  });

  test('protected routes reject anonymous callers', async ({ request }) => {
    const leads = await apiGet(request, undefined, '/leads');
    expect([401, 403]).toContain(leads.status);
    const tenants = await apiGet(request, undefined, '/superadmin/tenants');
    expect([401, 403]).toContain(tenants.status);
  });

  test('refresh token returns a usable access token', async ({ request }) => {
    const session = await loginAs(request, 'tenant');
    const refreshed = await apiPost(request, undefined, '/auth/refresh', {
      refreshToken: session.refreshToken,
    });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.accessToken).toBeTruthy();
    const me = await apiGet(request, refreshed.body.accessToken, '/auth/me');
    expect(me.status).toBe(200);
  });
});
