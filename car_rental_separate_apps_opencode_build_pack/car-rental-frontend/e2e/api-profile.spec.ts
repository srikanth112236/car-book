import { test, expect } from '@playwright/test';
import { apiGet, apiPatch, loginAs } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('Self profile and notification preferences', () => {
  test('persists self profile fields and never allows privilege fields', async ({ request }) => {
    const staff = await loginAs(request, 'branch');
    const before = await apiGet(request, staff.token, '/auth/me');
    expect(before.status).toBe(200);
    const originalName = String(before.body.name);

    const updated = await apiPatch(request, staff.token, '/users/me', {
      name: originalName,
      designation: 'E2E Branch Lead',
      department: 'E2E Operations',
      notificationPreferences: { emailNotify: false, dailyDigest: false },
    });
    expect(updated.status, JSON.stringify(updated.body).slice(0, 300)).toBe(200);
    expect(updated.body.notificationPreferences.emailNotify).toBe(false);

    const after = await apiGet(request, staff.token, '/auth/me');
    expect(after.body.designation).toBe('E2E Branch Lead');
    expect(after.body.notificationPreferences).toMatchObject({
      emailNotify: false,
      dailyDigest: false,
    });

    // Privilege fields are not part of the self DTO and are rejected, not
    // silently applied.
    const escalation = await apiPatch(request, staff.token, '/users/me', {
      roleIds: ['000000000000000000000001'],
      isPlatformSuperAdmin: true,
      status: 'suspended',
    });
    expect(escalation.status).toBe(400);

    const final = await apiGet(request, staff.token, '/auth/me');
    expect(final.body.isPlatformSuperAdmin).toBeFalsy();
    expect(final.body.status).toBe('active');

    // Restore defaults so later suites are not affected.
    const restored = await apiPatch(request, staff.token, '/users/me', {
      designation: before.body.designation ?? '',
      department: before.body.department ?? '',
      notificationPreferences: { emailNotify: true, dailyDigest: true },
    });
    expect(restored.status).toBe(200);
  });
});
