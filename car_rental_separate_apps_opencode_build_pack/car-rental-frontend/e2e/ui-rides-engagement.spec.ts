import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const ADMIN_USER = {
  _id: 'admin_engagement_1',
  name: 'Demo Owner',
  email: 'demo@gmail.com',
  companyId: 'comp_demo_seed01',
  companyName: 'Demo Mobility',
  status: 'active',
  role: 'TENANT_ADMIN',
  branchIds: [],
  allBranches: true,
  isTenantAdmin: true,
};

function syntheticToken(): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64');
  const payload = Buffer.from(
    JSON.stringify({
      sub: ADMIN_USER._id,
      companyId: ADMIN_USER.companyId,
      role: ADMIN_USER.role,
      permissions: ['*'],
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  ).toString('base64');
  return `${header}.${payload}.sig`;
}

function initialTemplates() {
  return [
    {
      templateId: 'captain.slab_nudge',
      audience: 'captain',
      topic: 'milestoneAlerts',
      category: 'captain.slab_nudge',
      notificationCategory: 'CAPTAIN_SLAB_NUDGE',
      enabled: true,
      smsFallbackEnabled: false,
      channelPolicy: 'in_app_fcm',
    },
    {
      templateId: 'commute.morning',
      audience: 'customer',
      topic: 'commuteReminders',
      category: 'commute',
      enabled: true,
      smsFallbackEnabled: false,
      channelPolicy: 'in_app_fcm',
    },
  ];
}

const METRICS = {
  inAppCount: 14,
  fcmCount: 11,
  smsCount: 0,
  smsBlockedByPolicyCount: 3,
  prunedTokensCount: 2,
  capHits: 1,
  quietHoursBlocks: 4,
  mutedBlocks: 1,
  dailySendCount: 2,
  byTemplate: [
    {
      templateId: 'captain.slab_nudge',
      sends: 8,
      inApp: 8,
      fcm: 6,
      sms: 0,
      opened: 3,
      booked: 0,
      snoozed15m: 1,
      skipped: 1,
      dismissed: 0,
      openRatePct: 37.5,
      bookingRatePct: 0,
    },
    {
      templateId: 'commute.morning',
      sends: 6,
      inApp: 6,
      fcm: 5,
      sms: 0,
      opened: 2,
      booked: 1,
      snoozed15m: 0,
      skipped: 0,
      dismissed: 0,
      openRatePct: 33.3,
      bookingRatePct: 16.7,
    },
  ],
  daily: [
    { istDate: '2026-12-22', sends: 9, inApp: 9, fcm: 7, sms: 0 },
    { istDate: '2026-12-23', sends: 5, inApp: 5, fcm: 4, sms: 0 },
  ],
};

async function mockEngagementApi(page: Page) {
  const captured: {
    patches: Array<{ templateId: string; body: Record<string, any> }>;
    metricsUrls: string[];
  } = { patches: [], metricsUrls: [] };
  let templates = initialTemplates();

  await page.route('**/socket.io/**', (route) => route.abort());
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    let body: any = {};
    if (method !== 'GET' && method !== 'HEAD') {
      try {
        body = request.postDataJSON() ?? {};
      } catch {
        body = {};
      }
    }
    const corsOrigin = request.headers()['origin'];
    const corsHeaders: Record<string, string> = corsOrigin
      ? {
          'access-control-allow-origin': corsOrigin,
          'access-control-allow-credentials': 'true',
          'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
          'access-control-allow-headers':
            'authorization,content-type,idempotency-key,x-api-key,x-correlation-id,x-api-version',
          vary: 'Origin',
        }
      : {};
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: corsHeaders, body: '' });
    const fulfill = (payload: any, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify(payload ?? {}),
      });

    if (path.endsWith('/auth/refresh')) return fulfill({ accessToken: syntheticToken() });
    if (path.endsWith('/auth/me')) return fulfill(ADMIN_USER);
    if (path.endsWith('/onboarding/state')) {
      return fulfill({
        completed: true,
        skipped: false,
        splashSeen: true,
        step: 7,
        draft: {},
        checklist: {},
        tenantStatus: 'active',
        nextRoute: '/admin/dashboard',
      });
    }

    if (path.endsWith('/admin/engagement/templates') && method === 'GET') {
      return fulfill(templates);
    }
    const templateMatch = path.match(/\/admin\/engagement\/templates\/([^/]+)$/);
    if (templateMatch && method === 'PATCH') {
      const templateId = decodeURIComponent(templateMatch[1]);
      captured.patches.push({ templateId, body });
      templates = templates.map((row) =>
        row.templateId === templateId ? { ...row, ...body } : row,
      );
      return fulfill(templates.find((row) => row.templateId === templateId));
    }
    if (path.endsWith('/admin/engagement/metrics') && method === 'GET') {
      captured.metricsUrls.push(url.pathname + url.search);
      return fulfill(METRICS);
    }

    return fulfill({});
  });

  return captured;
}

async function seedAdminSession(page: Page) {
  await page.addInitScript(
    ({ user }) => {
      localStorage.setItem('wh-staff-user', JSON.stringify(user));
      localStorage.setItem('wh-staff-perms', JSON.stringify(['*']));
    },
    { user: ADMIN_USER },
  );
}

test.describe('admin engagement push console (Phase 7)', () => {
  test('shows guardrails/metrics and saves changed-only template controls', async ({ page }) => {
    await seedAdminSession(page);
    const captured = await mockEngagementApi(page);
    await page.goto('/admin/rides/engagement', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { name: 'Engagement pushes' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId('rides-engagement-policy')).toContainText(
      'max 2 engagement pushes per user per IST day',
    );
    await expect(page.getByTestId('rides-engagement-policy')).toContainText('22:00-07:00 IST');
    await expect(page.getByTestId('rides-engagement-policy')).toContainText('hard-blocked');

    // Summary metric cards.
    await expect(page.getByText('In-app inbox sends')).toBeVisible();
    await expect(page.getByText('SMS blocked by policy')).toBeVisible();
    await expect(page.getByText('Quiet-hour blocks')).toBeVisible();

    // Template rows and hard-block SMS disclosure.
    const slabRow = page.getByTestId('engagement-template-captain.slab_nudge');
    await expect(slabRow).toContainText('captain.slab_nudge');
    await expect(slabRow).toContainText('Captain');
    await expect(slabRow).toContainText('Milestone alerts');
    await expect(slabRow).toContainText('Action category: CAPTAIN_SLAB_NUDGE');
    await expect(slabRow).toContainText('hard-blocked');

    // Edit enabled + channel policy; save sends only changed keys.
    await slabRow.getByTestId('engagement-template-enabled-captain.slab_nudge').uncheck();
    await slabRow
      .getByTestId('engagement-template-policy-captain.slab_nudge')
      .selectOption('fcm_only');
    await slabRow.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => captured.patches.length).toBe(1);
    expect(captured.patches[0]).toEqual({
      templateId: 'captain.slab_nudge',
      body: { enabled: false, channelPolicy: 'fcm_only' },
    });
    await expect(page.getByRole('status')).toContainText('Saved captain.slab_nudge.');
    await expect(slabRow).toContainText('Disabled');

    // Metrics tables.
    await expect(page.getByText('By template')).toBeVisible();
    await expect(
      page.getByRole('cell', { name: 'captain.slab_nudge', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('cell', { name: '37.5%' })).toBeVisible();
    await expect(page.getByRole('cell', { name: '16.7%' })).toBeVisible();
    await expect(page.getByRole('cell', { name: '2026-12-23' })).toBeVisible();

    // Platform-superadmin tenant scope appends companyId to metrics request.
    await page.getByPlaceholder('companyId (blank = your tenant)').fill('comp_other');
    await page.getByRole('button', { name: 'Apply scope' }).click();
    await expect
      .poll(() => captured.metricsUrls.some((u) => u.includes('companyId=comp_other')))
      .toBe(true);
  });
});
