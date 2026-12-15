import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { apiGet, loginAs } from './helpers';

test.describe.configure({ timeout: 300_000 });

const TENANT_GET_ENDPOINTS = [
  '/auth/me',
  '/settings',
  '/settings/locale',
  '/bookings?limit=1',
  '/customers?limit=1',
  '/leads?limit=1',
  '/drivers?limit=1',
  '/vehicles?limit=1',
  '/users?limit=1',
  '/roles',
  '/packages',
  '/rate-cards',
  '/project-sites?active=true',
  '/asset-classes',
  '/asset-classes/readiness',
  '/asset-classes/car/readiness',
  '/compliance/documents',
  '/compliance/expiring?days=30',
  '/compliance/summary?branchId=all',
  '/inspections/templates',
  '/maintenance-plans',
  '/payments/reconciliation',
  '/payments/reconciliation/runs?limit=5',
  '/invoices?limit=5',
  '/refunds?limit=5',
  '/reports/financial-summary?branchId=all',
  '/reports/vehicle-pnl?branchId=all&limit=10',
  '/reports/branch-pnl',
  '/reports/consolidated',
  '/reports/fuel-efficiency',
  '/reports/maintenance-cost',
  '/reports/asset-class-utilisation',
  '/reports/asset-class-utilization',
  '/reports/compliance-expiry',
  '/reports/lead-conversion',
  '/reports/fleet-utilization',
  '/reports/leads?status=New&page=1&limit=1',
  '/reports/followups-due?page=1&limit=1',
  '/audit-logs?limit=5',
  '/audit-logs/verify/status',
  '/approvals/inbox/count',
  '/approvals/inbox?status=all&limit=5',
  '/branches',
  '/branch-transfers',
  '/webhooks',
  '/api-keys',
  '/outbox?status=published&limit=5',
  '/outbox/stats',
  '/settings/export/summary?range=all',
  '/notifications?limit=5',
  '/notifications/ops/analytics?days=14',
  '/notifications/ops/deliveries?limit=5',
  '/notification-preferences',
  '/settings/notification-templates?key=lead.created&channel=in-app',
  '/privacy/requests',
  '/privacy/requests/summary',
  '/privacy/retention/policy',
  '/privacy/retention/preview',
  '/privacy/retention/runs',
  '/messaging/settings',
  '/meta/connections',
  '/meta/lead-events?limit=5',
  '/meta/oauth/start',
  '/telematics/devices',
  '/telematics/status',
  '/telematics/commands',
  '/geofences',
  '/relay-hubs?active=true',
  '/booking-templates',
  '/fx/currencies',
  '/fx/rates?base=INR',
  '/fx/convert?amount=1000&from=INR&to=USD',
  '/catalogue',
  '/catalogue?kind=public_pricing',
  '/content/newsletter',
  '/pilot/uat/status',
  '/push/config',
  '/customers/success/summary',
];

const PUBLIC_GET_ENDPOINTS = [
  '/public/locale?companyId=comp_demo_seed01',
  '/public/content/pricing?companyId=comp_demo_seed01',
  '/public/content/caas-plans?companyId=comp_demo_seed01',
  '/public/content/blogs?companyId=comp_demo_seed01&limit=5',
  '/public/offers?companyId=comp_demo_seed01',
  '/fx/currencies',
  '/fx/rates?base=INR',
];

const SUPERADMIN_GET_ENDPOINTS = [
  '/superadmin/tenants',
  '/superadmin/fx/rates',
  '/superadmin/fx/history?limit=5',
  '/superadmin/push/vapid',
  '/superadmin/gateway-health',
  '/superadmin/notification-templates/catalog',
  '/superadmin/notification-templates?key=booking.confirmed&channel=email',
  '/superadmin/notifications/analytics?days=7',
  '/superadmin/notifications/deliveries?limit=5',
  '/superadmin/cost-governance',
  '/superadmin/support-tickets',
  '/superadmin/partner-commissions-analytics',
  '/superadmin/support-analytics',
  '/superadmin/tenant-support/comp_demo_seed01',
  '/superadmin/support-diagnostics/comp_demo_seed01',
];

test.describe('Complete API inventory sweep', () => {
  test('OpenAPI document covers every major module', () => {
    const openapiPath = path.resolve(process.cwd(), '../car-rental-backend/openapi.json');
    const spec = JSON.parse(fs.readFileSync(openapiPath, 'utf8'));
    const paths = Object.keys(spec.paths || {});
    expect(paths.length).toBeGreaterThanOrEqual(694);
    for (const needle of [
      'bookings',
      'customers',
      'leads',
      'vehicles',
      'drivers',
      'inspections',
      'invoices',
      'payments',
      'reports',
      'notifications',
      'privacy',
      'messaging',
      'meta',
      'telematics',
      'fx',
      'superadmin',
      'relay',
      'subscriptions',
    ]) {
      expect(paths.some((p) => p.includes(needle)), `OpenAPI missing ${needle}`).toBe(true);
    }
  });

  test('public, tenant and SuperAdmin safe GET endpoints respond without server errors', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const platform = await loginAs(request, 'platform');
    const failures: string[] = [];

    for (const endpoint of PUBLIC_GET_ENDPOINTS) {
      const res = await apiGet(request, undefined, endpoint);
      if (res.status !== 200) failures.push(`public ${endpoint} -> ${res.status}`);
    }
    for (const endpoint of TENANT_GET_ENDPOINTS) {
      const res = await apiGet(request, tenant.token, endpoint);
      if (res.status !== 200) {
        failures.push(`tenant ${endpoint} -> ${res.status} ${JSON.stringify(res.body).slice(0, 120)}`);
      }
    }
    for (const endpoint of SUPERADMIN_GET_ENDPOINTS) {
      const res = await apiGet(request, platform.token, endpoint);
      if (res.status !== 200) {
        failures.push(`superadmin ${endpoint} -> ${res.status} ${JSON.stringify(res.body).slice(0, 120)}`);
      }
    }
    expect(failures, `GET sweep failures:\n${failures.join('\n')}`).toEqual([]);
  });

  test('RBAC blocks unauthenticated and cross-console access', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const platform = await loginAs(request, 'platform');

    const anonymous = await apiGet(request, undefined, '/bookings?limit=1');
    expect([401, 403]).toContain(anonymous.status);

    const tenantOnPlatform = await apiGet(request, tenant.token, '/superadmin/tenants');
    expect([401, 403]).toContain(tenantOnPlatform.status);

    const platformTenants = await apiGet(request, platform.token, '/superadmin/tenants');
    expect(platformTenants.status).toBe(200);

    const superadminPush = await apiGet(request, platform.token, '/superadmin/push/vapid');
    expect(superadminPush.status).toBe(200);
    expect(JSON.stringify(superadminPush.body)).not.toMatch(/privateKey/i);
  });
});
