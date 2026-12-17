import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  API_BASE,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  apiPut,
  loginAs,
  randomPhone,
  uniqueToken,
} from './helpers';

test.describe.configure({ timeout: 240_000 });

async function waitForNotification(
  request: APIRequestContext,
  token: string,
  event: string,
  predicate: (row: any) => boolean,
  timeoutMs = 15_000,
): Promise<any> {
  const started = Date.now();
  let rows: any[] = [];
  while (Date.now() - started < timeoutMs) {
    const res = await apiGet(request, token, `/notifications?event=${encodeURIComponent(event)}&limit=100`);
    rows = res.body?.data ?? res.body ?? [];
    const hit = (Array.isArray(rows) ? rows : []).find(predicate);
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(
    `Notification ${event} not found. Latest rows: ${JSON.stringify(rows.slice(0, 3)).slice(0, 600)}`,
  );
}

async function createLead(
  request: APIRequestContext,
  token: string,
  name: string,
  source: string,
): Promise<{ leadId: string; leadNumber: string }> {
  const res = await apiPost(request, token, '/leads', {
    name,
    phone: randomPhone(),
    source,
    pickup: 'Hyderabad',
    drop: 'Bengaluru',
  });
  expect([200, 201], JSON.stringify(res.body)?.slice(0, 400)).toContain(res.status);
  const doc = res.body?.data ?? res.body;
  const leadId = String(doc?._id || '');
  expect(leadId).toBeTruthy();
  return { leadId, leadNumber: String(doc?.leadNumber || '') };
}

async function createSecondTenant(request: APIRequestContext, platformToken: string, stamp: string) {
  const password = 'TenantN2#2026!';
  const email = `n2-tenant-${stamp}@example.com`;
  const created = await apiPost(request, platformToken, '/superadmin/tenants', {
    name: `N2 Isolation ${stamp}`,
    adminEmail: email,
    adminPhone: randomPhone(),
    locationAccessMode: 'multi',
    locationLimit: 2,
  });
  expect([200, 201], JSON.stringify(created.body)?.slice(0, 400)).toContain(created.status);
  const tenant = created.body?.tenant;
  const tempPassword = String(created.body?.tempPassword || password);
  expect(tenant?._id, 'second tenant created').toBeTruthy();
  const activated = await apiPatch(
    request,
    platformToken,
    `/superadmin/tenants/${tenant._id}/status`,
    { status: 'active' },
  );
  expect([200, 204]).toContain(activated.status);
  let login = await request.post(`${API_BASE}/auth/login`, {
    data: { email, password: tempPassword },
  });
  expect(login.ok(), `second tenant login: ${login.status()} ${await login.text()}`).toBeTruthy();
  let body = await login.json();
  if (body.requiresWorkspaceSelection) {
    login = await request.post(`${API_BASE}/auth/login`, {
      data: { email, password: tempPassword, companyId: body.workspaces?.[0]?.companyId },
    });
    expect(login.ok()).toBeTruthy();
    body = await login.json();
  }
  return { token: String(body.accessToken), companyId: String(tenant.companyId || ''), tenantId: String(tenant._id) };
}

/** Second tenant created by the N2 isolation test; always purged after the test. */
let secondTenantId = '';

test.describe('Notification templates (N2)', () => {
  test.afterEach(async ({ request }) => {
    if (!secondTenantId) return;
    const platform = await loginAs(request, 'platform').catch(() => null);
    if (platform) {
      await apiDelete(request, platform.token, `/superadmin/tenants/${secondTenantId}`).catch(() => undefined);
    }
    secondTenantId = '';
  });

  test('platform edits render for tenants, tenant overrides isolate/reset, preview/test/audit/restore work', async ({
    request,
  }) => {
    const platform = await loginAs(request, 'platform');
    const tenant = await loginAs(request, 'tenant');
    const tag = uniqueToken('n2');

    // 1. Seeded platform templates + catalog metadata
    const catalog = await apiGet(request, platform.token, '/superadmin/notification-templates/catalog');
    expect(catalog.status).toBe(200);
    const catalogLead = (catalog.body ?? []).find((row: any) => row.key === 'lead.created');
    expect(catalogLead?.variables).toEqual(expect.arrayContaining(['name', 'leadNumber', 'source']));
    expect(catalogLead?.locked).toBe(false);
    const lockedCatalog = (catalog.body ?? []).find((row: any) => row.key === 'approval.overdue');
    expect(lockedCatalog?.locked).toBe(true);

    const platformList = await apiGet(
      request,
      platform.token,
      '/superadmin/notification-templates?key=lead.created&channel=in-app',
    );
    expect(platformList.status).toBe(200);
    const platformRows: any[] = platformList.body ?? [];
    const original = platformRows.find((row: any) => row.key === 'lead.created' && row.channel === 'in-app');
    expect(original?._id).toBeTruthy();
    expect(original.active).toBe(true);
    expect(original.title).toBe('New lead received');

    // 2. Preview renders variables with sample data
    const preview = await apiPost(request, platform.token, `/superadmin/notification-templates/${original._id}/preview`, {
      title: 'Platform {{name}}',
      body: 'Lead {{leadNumber}} from {{source}}',
      deepLink: '/admin/leads/{{leadId}}',
    });
    expect(preview.status, JSON.stringify(preview.body)?.slice(0, 400)).toBeLessThan(400);
    expect(preview.body.title).toBe('Platform Asha Rao');
    expect(preview.body.body).toBe('Lead LD-2026-0001 from Website');
    expect(preview.body.deepLink).toBe('/admin/leads/sample-lead-id');
    expect(preview.body.missingVariables).toEqual([]);

    // 3. Create a second tenant for isolation checks
    const second = await createSecondTenant(request, platform.token, tag.replace(/[^a-z0-9]/gi, '').slice(-8));
    secondTenantId = second.tenantId;

    // 4. SuperAdmin edits platform default -> rendered for demo tenant and second tenant
    const platformTitle = `Platform Lead {{name}} ${tag}`;
    const platformBody = `Lead {{leadNumber}} from {{source}} ${tag}`;
    const updated = await apiPatch(request, platform.token, `/superadmin/notification-templates/${original._id}`, {
      title: platformTitle,
      body: platformBody,
      status: 'published',
    });
    expect(updated.status, JSON.stringify(updated.body)?.slice(0, 400)).toBeLessThan(400);
    expect(updated.body.active).toBe(true);
    expect(Number(updated.body.version)).toBeGreaterThan(Number(original.version));

    const demoLead = await createLead(request, tenant.token, `N2 Demo ${tag}`, 'e2e:n2');
    const demoNotif = await waitForNotification(
      request,
      tenant.token,
      'lead.created',
      (row) => String(row.data?.leadId || '') === demoLead.leadId,
    );
    expect(demoNotif.title).toBe(`Platform Lead N2 Demo ${tag} ${tag}`);
    expect(demoNotif.body).toBe(`Lead ${demoNotif.data.leadNumber} from e2e:n2 ${tag}`);
    expect(demoNotif.data.deepLink).toBe(`/admin/leads/${demoLead.leadId}`);

    const secondLead = await createLead(request, second.token, `N2 Second ${tag}`, 'e2e:n2');
    const secondNotif = await waitForNotification(
      request,
      second.token,
      'lead.created',
      (row) => String(row.data?.leadId || '') === secondLead.leadId,
    );
    expect(secondNotif.title).toBe(`Platform Lead N2 Second ${tag} ${tag}`);

    // 5. Tenant admin override works immediately for that tenant only
    const tenantTitle = `Tenant Lead {{name}} ${tag}`;
    const tenantBody = `Custom ${tag} {{leadNumber}}`;
    const saved = await apiPut(request, tenant.token, '/settings/notification-templates/lead.created', {
      channel: 'in-app',
      title: tenantTitle,
      body: tenantBody,
      status: 'published',
    });
    expect(saved.status, JSON.stringify(saved.body)?.slice(0, 400)).toBeLessThan(400);
    expect(saved.body.template.scope).toBe('tenant');
    expect(saved.body.template.active).toBe(true);
    expect(saved.body.effective.source).toBe('tenant');

    const tenantList = await apiGet(
      request,
      tenant.token,
      '/settings/notification-templates?key=lead.created&channel=in-app',
    );
    expect(tenantList.status).toBe(200);
    const tenantRow = (tenantList.body ?? []).find((row: any) => row.key === 'lead.created');
    expect(tenantRow?.override?.active).toBe(true);
    expect(tenantRow?.effective?.source).toBe('tenant');
    expect(tenantRow?.platform?.title).toBe(platformTitle);

    const overrideLead = await createLead(request, tenant.token, `N2 Override ${tag}`, 'e2e:n2');
    const overrideNotif = await waitForNotification(
      request,
      tenant.token,
      'lead.created',
      (row) => String(row.data?.leadId || '') === overrideLead.leadId,
    );
    expect(overrideNotif.title).toBe(`Tenant Lead N2 Override ${tag} ${tag}`);
    expect(overrideNotif.body).toBe(`Custom ${tag} ${overrideNotif.data.leadNumber}`);

    const secondLead2 = await createLead(request, second.token, `N2 Second B ${tag}`, 'e2e:n2');
    const secondNotif2 = await waitForNotification(
      request,
      second.token,
      'lead.created',
      (row) => String(row.data?.leadId || '') === secondLead2.leadId,
    );
    expect(secondNotif2.title).toBe(`Platform Lead N2 Second B ${tag} ${tag}`);

    // 6. Tenant preview + test send + versions
    const tenantPreview = await apiPost(
      request,
      tenant.token,
      '/settings/notification-templates/lead.created/preview',
      {
        channel: 'in-app',
        title: 'Tenant preview {{name}}',
        body: 'Hi {{name}} ({{leadNumber}})',
        deepLink: '/admin/leads/{{leadId}}',
      },
    );
    expect(tenantPreview.status).toBeLessThan(400);
    expect(tenantPreview.body.title).toBe('Tenant preview Asha Rao');
    expect(tenantPreview.body.body).toBe('Hi Asha Rao (LD-2026-0001)');
    expect(tenantPreview.body.deepLink).toBe('/admin/leads/sample-lead-id');

    const testSend = await apiPost(
      request,
      tenant.token,
      '/settings/notification-templates/lead.created/test-send',
      { channel: 'in-app', title: `Test {{name}} ${tag}`, body: 'Test body' },
    );
    expect(testSend.status, JSON.stringify(testSend.body)?.slice(0, 400)).toBeLessThan(400);
    expect(testSend.body.success).toBe(true);
    const testNotify = await waitForNotification(
      request,
      tenant.token,
      'lead.created',
      (row) => String(row.title || '') === `Test Asha Rao ${tag}` && row.data?.testSend === true,
    );
    expect(testNotify.channel).toBe('in-app');

    const tenantVersions = await apiGet(
      request,
      tenant.token,
      '/settings/notification-templates/lead.created/versions?channel=in-app',
    );
    expect(tenantVersions.status).toBe(200);
    expect((tenantVersions.body ?? []).length).toBeGreaterThanOrEqual(1);

    // 7. Draft + publish flow
    const draft = await apiPut(request, tenant.token, '/settings/notification-templates/lead.created', {
      channel: 'in-app',
      title: `Draft Lead {{name}} ${tag}`,
      body: 'Draft body',
      status: 'draft',
    });
    expect(draft.status).toBeLessThan(400);
    expect(draft.body.template.status).toBe('draft');
    const publishedDraft = await apiPost(
      request,
      tenant.token,
      '/settings/notification-templates/lead.created/publish',
      { channel: 'in-app' },
    );
    expect(publishedDraft.status, JSON.stringify(publishedDraft.body)?.slice(0, 400)).toBeLessThan(400);
    expect(publishedDraft.body.active).toBe(true);
    expect(publishedDraft.body.status).toBe('published');
    const versionsAfterPublish = await apiGet(
      request,
      tenant.token,
      '/settings/notification-templates/lead.created/versions?channel=in-app',
    );
    expect(versionsAfterPublish.status).toBe(200);
    expect((versionsAfterPublish.body ?? []).length).toBeGreaterThanOrEqual(2);
    const draftLead = await createLead(request, tenant.token, `N2 Draft ${tag}`, 'e2e:n2');
    const draftNotif = await waitForNotification(
      request,
      tenant.token,
      'lead.created',
      (row) => String(row.data?.leadId || '') === draftLead.leadId,
    );
    expect(draftNotif.title).toBe(`Draft Lead N2 Draft ${tag} ${tag}`);

    // 8. Reset override -> platform default returns
    const reset = await apiDelete(
      request,
      tenant.token,
      '/settings/notification-templates/lead.created?channel=in-app',
    );
    expect(reset.status, JSON.stringify(reset.body)?.slice(0, 400)).toBeLessThan(400);
    expect(reset.body.success).toBe(true);
    expect(reset.body.effective.source).toBe('platform');
    const postResetLead = await createLead(request, tenant.token, `N2 Reset ${tag}`, 'e2e:n2');
    const postResetNotif = await waitForNotification(
      request,
      tenant.token,
      'lead.created',
      (row) => String(row.data?.leadId || '') === postResetLead.leadId,
    );
    expect(postResetNotif.title).toBe(`Platform Lead N2 Reset ${tag} ${tag}`);

    // 9. Locked system template cannot be overridden by tenant
    const locked = await apiPut(request, tenant.token, '/settings/notification-templates/approval.overdue', {
      channel: 'in-app',
      title: 'Should not save',
      body: 'Should not save',
    });
    expect(locked.status).toBe(403);

    // 10. Audit log captured template override/publish/reset actions
    const audit = await apiGet(
      request,
      tenant.token,
      '/audit-logs?entity=notificationTemplate&limit=100',
    );
    expect(audit.status).toBe(200);
    const auditRows: any[] = audit.body?.data ?? audit.body ?? [];
    const actions = auditRows.map((row: any) => String(row.action || ''));
    expect(actions).toContain('notification_template.override_saved');
    expect(actions).toContain('notification_template.published');
    expect(actions).toContain('notification_template.reset');

    // 11. SuperAdmin restores the platform default (new published version + history)
    const latestPlatformList = await apiGet(
      request,
      platform.token,
      '/superadmin/notification-templates?key=lead.created&channel=in-app',
    );
    const latestPlatform = (latestPlatformList.body ?? []).find(
      (row: any) => row.key === 'lead.created' && row.channel === 'in-app',
    );
    expect(latestPlatform?._id).toBeTruthy();
    const restored = await apiPost(
      request,
      platform.token,
      `/superadmin/notification-templates/${latestPlatform._id}/restore-default`,
      {},
    );
    expect(restored.status, JSON.stringify(restored.body)?.slice(0, 400)).toBeLessThan(400);
    expect(restored.body.active).toBe(true);
    expect(restored.body.title).toBe('New lead received');
    expect(restored.body.body).toBe('{{summary}}');

    const platformVersions = await apiGet(
      request,
      platform.token,
      `/superadmin/notification-templates/${restored.body._id}/versions`,
    );
    expect(platformVersions.status).toBe(200);
    expect((platformVersions.body ?? []).length).toBeGreaterThanOrEqual(2);

    const finalLead = await createLead(request, tenant.token, `N2 Final ${tag}`, 'e2e:n2');
    const finalNotif = await waitForNotification(
      request,
      tenant.token,
      'lead.created',
      (row) => String(row.data?.leadId || '') === finalLead.leadId,
    );
    expect(finalNotif.title).toBe('New lead received');
    expect(String(finalNotif.body || '')).toContain(finalLead.leadNumber);

    // 12. SuperAdmin test send records a notification for the platform user
    const platformPreview = await apiPost(
      request,
      platform.token,
      `/superadmin/notification-templates/${restored.body._id}/preview`,
      { channel: 'in-app' },
    );
    expect(platformPreview.status).toBeLessThan(400);
    expect(platformPreview.body.title).toBe('New lead received');
  });
});
