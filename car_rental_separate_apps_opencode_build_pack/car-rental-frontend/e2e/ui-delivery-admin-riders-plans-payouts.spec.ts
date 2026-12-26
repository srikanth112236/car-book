import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const ADMIN_USER = {
  _id: 'admin_riders_1',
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

const RIDER_LIST = [
  {
    riderId: 'rider_1',
    fullName: 'Asha Rao',
    phoneMasked: '98******10',
    status: 'active',
    onboardingStatus: 'active',
    kycStatus: 'approved',
    subscriptionStatus: 'active',
    rating: 4.6,
    availabilityStatus: 'ONLINE',
    suspended: false,
    completedJobs: 120,
    zoneIds: ['zone_blr'],
  },
  {
    riderId: 'rider_2',
    fullName: 'Pending Rider',
    phoneMasked: '91******80',
    status: 'pending_kyc',
    onboardingStatus: 'pending_kyc',
    kycStatus: 'pending',
    subscriptionStatus: 'none',
    rating: 0,
    availabilityStatus: 'OFFLINE',
    suspended: false,
    completedJobs: 0,
    zoneIds: ['zone_blr'],
  },
];

function riderDetail(overrides: Record<string, any> = {}) {
  return {
    riderId: 'rider_2',
    fullName: 'Pending Rider',
    phoneMasked: '91******80',
    status: 'pending_kyc',
    onboardingStatus: 'pending_kyc',
    kycStatus: 'pending',
    email: 'rider2@example.com',
    city: 'Bengaluru',
    suspended: false,
    supportBlocked: false,
    vehicleClasses: ['2W'],
    zoneIds: ['zone_blr'],
    subscriptionStatus: 'none',
    documents: [
      {
        documentId: 'doc_pan_2',
        type: 'pan',
        status: 'pending',
        numberMasked: '******9876',
        expiresAt: '2027-12-31T00:00:00.000Z',
        expiryState: 'valid',
        daysUntilExpiry: 376,
        uploadedAt: '2026-12-10T00:00:00.000Z',
      },
    ],
    vehicles: [
      {
        vehicleId: 'veh_2',
        vehicleClass: '2W',
        registrationNumber: 'KA01AB1234',
        capacityKg: 20,
        capacityCbm: 0.2,
        status: 'active',
        documentIds: ['doc_pan_2'],
      },
    ],
    subscriptions: [],
    devices: [
      {
        deviceId: 'dev_2',
        platform: 'android',
        status: 'active',
        pushStatus: 'active',
        appVersion: '1.0.0',
        lastSeenAt: '2026-12-20T09:55:00.000Z',
      },
    ],
    penalties: [
      {
        penaltyId: 'pen_2',
        type: 'no_show',
        amount: 50,
        status: 'applied',
        reason: 'Customer unreachable no-show',
      },
    ],
    performance: {
      rating: 0,
      ratingCount: 0,
      completedJobs: 0,
      cancelledJobs: 0,
      acceptanceRate: 0,
      completionRate: 0,
      recentCancellations: 0,
      activeWarnings: 0,
      priorityDispatchWeight: 5,
      zoneJobCounts: {},
    },
    finance: {
      ledgerBalance: 0,
      lifetimeEarnings: 0,
      lifetimePenalties: 50,
      totalPaidOut: 0,
    },
    availability: {
      status: 'OFFLINE',
      acceptingJobs: false,
      stale: false,
      mockLocationFlagged: false,
    },
    createdAt: '2026-12-10T00:00:00.000Z',
    ...overrides,
  };
}

const PLAN_1 = {
  planId: 'plan_1',
  code: 'DAILY',
  name: 'Daily Saver',
  durationType: 'daily',
  durationHours: 24,
  price: 399,
  gstPct: 18,
  taxAmount: 71.82,
  totalPrice: 470.82,
  vehicleClasses: ['2W', '3W'],
  zoneIds: ['zone_blr'],
  jobQuotaFairUse: 50,
  commissionRate: 12,
  priorityDispatchWeight: 6,
  autoRenewAllowed: false,
  gracePeriodHours: 2,
  active: true,
};

const BATCH_1 = {
  batchId: 'batch_1',
  payoutId: 'batch_1',
  status: 'paid',
  totalAmount: 1250,
  riderCount: 2,
  periodFrom: '2026-12-19T00:00:00.000Z',
  periodTo: '2026-12-20T00:00:00.000Z',
  method: 'bank',
  providerReference: 'dev_payout_001',
  provider: 'dev-payout',
  devMode: true,
  live: false,
  items: [
    { riderId: 'rider_1', amount: 750, status: 'paid' },
    { riderId: 'rider_2', amount: 500, status: 'paid' },
  ],
  createdAt: '2026-12-20T09:00:00.000Z',
};

const RECON_1 = {
  batchId: 'batch_1',
  payoutId: 'batch_1',
  status: 'paid',
  periodFrom: '2026-12-19T00:00:00.000Z',
  periodTo: '2026-12-20T00:00:00.000Z',
  totalAmount: 1250,
  riderCount: 2,
  ledgerEntryCount: 2,
  matchedCount: 2,
  mismatchCount: 0,
  mismatches: [],
  balanced: true,
  providerReference: 'dev_payout_001',
  generatedAt: '2026-12-20T10:00:00.000Z',
};

async function mockAdminApi(page: Page) {
  const captured = {
    verify: [] as Array<{ key: string; body: any }>,
    suspend: [] as Array<{ key: string; body: any }>,
    planCreate: [] as Array<{ key: string; body: any }>,
    planUpdate: [] as Array<{ id: string; body: any }>,
    payoutCreate: [] as Array<{ key: string; body: any }>,
    csv: [] as string[],
  };
  let detail = riderDetail();
  let plans = [{ ...PLAN_1 }];
  let batches = [{ ...BATCH_1 }];
  let reconstat = [{ ...RECON_1 }];

  await page.route('**/socket.io/**', (route) => route.abort());
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const fulfill = (body: any, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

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

    if (path.endsWith('/admin/riders') && method === 'GET') return fulfill(RIDER_LIST);
    if (path.endsWith('/admin/riders/rider_2') && method === 'GET') return fulfill(detail);
    if (path.endsWith('/admin/riders/rider_2/verify') && method === 'POST') {
      const body = request.postDataJSON();
      captured.verify.push({ key: String(request.headers()['idempotency-key'] ?? ''), body });
      detail = {
        ...detail,
        status: 'active',
        onboardingStatus: 'active',
        kycStatus: 'approved',
        kycVerifiedAt: '2026-12-20T10:00:00.000Z',
        kycReviewNote: body.note,
        kycReviewedBy: ADMIN_USER._id,
        documents: detail.documents.map((doc) => ({ ...doc, status: 'approved' })),
      };
      return fulfill(detail);
    }
    if (path.endsWith('/admin/riders/rider_2/suspend') && method === 'POST') {
      const body = request.postDataJSON();
      captured.suspend.push({ key: String(request.headers()['idempotency-key'] ?? ''), body });
      detail = body.suspended
        ? {
            ...detail,
            status: 'suspended',
            onboardingStatus: 'suspended',
            suspended: true,
            suspendedAt: '2026-12-20T10:05:00.000Z',
            suspensionReason: body.reason,
          }
        : {
            ...detail,
            status: 'active',
            onboardingStatus: 'active',
            suspended: false,
            suspendedAt: undefined,
            suspensionReason: undefined,
          };
      return fulfill(detail);
    }

    if (path.endsWith('/admin/rider-plans') && method === 'GET') return fulfill(plans);
    if (path.endsWith('/admin/rider-plans') && method === 'POST') {
      const body = request.postDataJSON();
      captured.planCreate.push({ key: String(request.headers()['idempotency-key'] ?? ''), body });
      const created = {
        planId: 'plan_2',
        ...body,
        durationHours: 24,
        taxAmount: Number((Number(body.price) * Number(body.gstPct) / 100).toFixed(2)),
        totalPrice: Number((Number(body.price) * (1 + Number(body.gstPct) / 100)).toFixed(2)),
      };
      plans = [...plans, created];
      return fulfill(created, 201);
    }
    if (path.endsWith('/admin/rider-plans/plan_1') && method === 'PATCH') {
      const body = request.postDataJSON();
      captured.planUpdate.push({ id: 'plan_1', body });
      plans = plans.map((plan) => (plan.planId === 'plan_1' ? { ...plan, ...body } : plan));
      return fulfill(plans.find((plan) => plan.planId === 'plan_1'));
    }

    if (path.endsWith('/admin/rider-payouts') && method === 'GET') return fulfill(batches);
    if (path.endsWith('/admin/rider-payouts/reconciliation') && method === 'GET') return fulfill(reconstat);
    if (path.endsWith('/admin/rider-payouts') && method === 'POST') {
      const body = request.postDataJSON();
      captured.payoutCreate.push({ key: String(request.headers()['idempotency-key'] ?? ''), body });
      const created = {
        batchId: 'batch_2',
        payoutId: 'batch_2',
        status: 'pending',
        totalAmount: 0,
        riderCount: body.riderIds.length,
        periodFrom: body.periodFrom,
        periodTo: body.periodTo,
        method: body.method,
        providerReference: 'dev_payout_002',
        provider: 'dev-payout',
        devMode: true,
        live: false,
        items: body.riderIds.map((riderId: string) => ({ riderId, amount: 0, status: 'pending' })),
      };
      batches = [created, ...batches];
      reconstat = [
        {
          ...RECON_1,
          batchId: 'batch_2',
          payoutId: 'batch_2',
          status: 'pending',
          totalAmount: 0,
          matchedCount: 0,
          mismatchCount: 0,
          balanced: true,
          providerReference: 'dev_payout_002',
        },
        ...reconstat,
      ];
      return fulfill(created, 201);
    }
    if (path.endsWith('/admin/rider-payouts/batch_1/csv') && method === 'GET') {
      captured.csv.push('batch_1');
      return fulfill({
        batchId: 'batch_1',
        filename: 'rider-payout-batch_1.csv',
        contentType: 'text/csv',
        rowCount: 2,
        csv: 'payoutId,riderId,amount,status\nbatch_1,rider_1,750,paid\nbatch_1,rider_2,500,paid\n',
        generatedAt: '2026-12-20T10:10:00.000Z',
      });
    }
    return fulfill({});
  });
  return captured;
}

test.describe('delivery admin rider directory + plans/payouts (Chunk 7.2)', () => {
  test('manages KYC review/suspension, rider plans and payout batches with masked PII', async ({ page }) => {
    const captured = await mockAdminApi(page);
    await page.addInitScript(
      ({ user }) => {
        localStorage.setItem('wh-staff-user', JSON.stringify(user));
        localStorage.setItem('wh-staff-perms', JSON.stringify(['*']));
      },
      { user: ADMIN_USER },
    );

    // Rider directory: masked list + detail drawer actions.
    await page.goto('/admin/riders', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Rider directory' })).toBeVisible({ timeout: 20_000 });
    const row2 = page.getByTestId('rider-row-rider_2');
    await expect(row2).toContainText('Pending Rider');
    await expect(row2).toContainText('91******80');
    await expect(page.locator('body')).not.toContainText('9876543210');
    await row2.getByRole('button', { name: /View rider/i }).click();
    const detail = page.getByTestId('rider-detail');
    await expect(detail).toBeVisible();
    await expect(detail).toContainText('******9876');
    await expect(detail).toContainText('KA01AB1234');
    await expect(detail).toContainText('no_show');
    await expect(page.locator('body')).not.toContainText('secret-refresh-hash');

    // Client validation prevents empty KYC note, then approve.
    await page.getByTestId('rider-kyc-submit').click();
    await expect(page.getByText('Review note must be at least 3 characters')).toBeVisible();
    expect(captured.verify).toHaveLength(0);
    await page.getByLabel('KYC review note').fill('Documents verified at desk');
    await page.getByTestId('rider-kyc-submit').click();
    await expect(page.getByTestId('rider-kyc-success')).toContainText('approve');
    expect(captured.verify).toHaveLength(1);
    expect(captured.verify[0].key).toMatch(/^rider-kyc-/);
    expect(captured.verify[0].body).toEqual({ decision: 'approve', note: 'Documents verified at desk' });
    await expect(detail).toContainText('KYC approved');

    // Suspend then reinstate with reason recorded and idempotency keys.
    await page.getByRole('group', { name: 'Account action' }).getByRole('button', { name: 'Suspend rider' }).click();
    await page.getByLabel('Suspension / reinstatement reason').fill('Safety review pending');
    await page.getByTestId('rider-suspend-submit').click();
    await expect(page.getByTestId('rider-suspend-success')).toContainText('suspended');
    await expect(detail).toContainText('Suspended');
    expect(captured.suspend).toHaveLength(1);
    expect(captured.suspend[0].key).toMatch(/^rider-suspend-/);
    expect(captured.suspend[0].body).toEqual({ suspended: true, reason: 'Safety review pending' });

    await page.getByRole('group', { name: 'Account action' }).getByRole('button', { name: 'Reinstate rider' }).click();
    await page.getByLabel('Suspension / reinstatement reason').fill('Review cleared');
    await page.getByTestId('rider-suspend-submit').click();
    await expect(page.getByTestId('rider-suspend-success')).toContainText('reinstated');
    expect(captured.suspend).toHaveLength(2);
    expect(captured.suspend[1].body).toEqual({ suspended: false, reason: 'Review cleared' });
    expect(captured.suspend[1].key).not.toBe(captured.suspend[0].key);

    // Rider plans: edit existing + create new.
    await page.goto('/admin/rider-plans', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Rider plans' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('plan-row-plan_1')).toContainText('Daily Saver');
    await page.getByTestId('plan-edit-plan_1').click();
    await page.getByLabel('Plan name').fill('Daily Saver Plus');
    await page.getByTestId('plan-submit').click();
    await expect(page.getByTestId('plan-row-plan_1')).toContainText('Daily Saver Plus');
    expect(captured.planUpdate).toHaveLength(1);
    expect(captured.planUpdate[0].body.name).toBe('Daily Saver Plus');

    await page.getByTestId('plan-new').click();
    await page.getByLabel('Plan code').fill('weekly_pro');
    await page.getByLabel('Plan name').fill('Weekly Pro');
    await page.locator('#plan-duration').click();
    await page.getByRole('option', { name: 'Weekly (rolling 168h)' }).click();
    await page.getByLabel('Base price (INR)').fill('799');
    await page.getByTestId('plan-submit').click();
    await expect(page.getByTestId('plan-row-plan_2')).toContainText('Weekly Pro');
    expect(captured.planCreate).toHaveLength(1);
    expect(captured.planCreate[0].key).toMatch(/^rider-plan-/);
    expect(captured.planCreate[0].body).toMatchObject({
      code: 'WEEKLY_PRO',
      name: 'Weekly Pro',
      durationType: 'weekly',
      price: 799,
      gstPct: 18,
    });

    // Rider payouts: batch list + balanced reconciliation + CSV export + create.
    await page.goto('/admin/rider-payouts', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Rider payouts' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('payout-row-batch_1')).toContainText('batch_1');
    await expect(page.getByTestId('payout-row-batch_1')).toContainText('Dev no-op transfer');
    await expect(page.getByTestId('payout-recon-batch_1')).toHaveAttribute('data-balanced', 'true');
    await page.getByTestId('payout-csv-batch_1').click();
    await expect.poll(() => captured.csv.length).toBe(1);

    await page.getByTestId('payout-new').click();
    await page.getByLabel('Rider IDs (comma or newline separated)').fill('rider_1, rider_2');
    await page.getByLabel('Notes (optional)').fill('Weekly rider settlement');
    await page.getByTestId('payout-submit').click();
    await expect(page.getByTestId('payout-row-batch_2')).toContainText('batch_2');
    expect(captured.payoutCreate).toHaveLength(1);
    expect(captured.payoutCreate[0].key).toMatch(/^rider-payout-/);
    expect(captured.payoutCreate[0].body).toMatchObject({
      riderIds: ['rider_1', 'rider_2'],
      method: 'bank',
      notes: 'Weekly rider settlement',
    });
  });
});
