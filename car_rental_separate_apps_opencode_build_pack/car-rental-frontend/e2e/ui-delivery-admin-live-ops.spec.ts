import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const ADMIN_USER = {
  _id: 'admin_live_ops_1',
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

const LIVE_BOARD = {
  onlineRiders: [
    {
      riderId: 'rider_online',
      name: 'Asha Online',
      phoneMasked: '98******10',
      availabilityStatus: 'ONLINE',
      state: 'online',
      acceptingJobs: true,
      stale: false,
      staleReasons: [],
      heartbeatAgeSec: 8,
      locationAgeSec: 3,
      zoneIds: ['zone_blr'],
    },
    {
      riderId: 'rider_idle',
      name: 'Ravi Idle',
      phoneMasked: '91******80',
      availabilityStatus: 'IDLE',
      state: 'idle',
      acceptingJobs: true,
      stale: false,
      staleReasons: [],
      zoneIds: ['zone_blr'],
    },
    {
      riderId: 'rider_busy',
      name: 'Neha Busy',
      phoneMasked: '99******76',
      availabilityStatus: 'BUSY',
      state: 'busy',
      acceptingJobs: true,
      activeJobId: 'job_1',
      stale: false,
      staleReasons: [],
      zoneIds: ['zone_blr'],
    },
    {
      riderId: 'rider_stale',
      name: 'Kiran Stale',
      phoneMasked: '90******21',
      availabilityStatus: 'ONLINE',
      state: 'online',
      acceptingJobs: true,
      stale: true,
      staleReasons: ['HEARTBEAT_STALE', 'LOCATION_STALE'],
      heartbeatAgeSec: 120,
      locationAgeSec: 120,
      zoneIds: ['zone_blr'],
    },
  ],
  pendingJobs: [
    {
      jobId: 'job_1',
      jobNumber: 'DEL-20261219-E2E01',
      status: 'searching_rider',
      vehicleClass: '2W',
      createdAt: '2026-12-19T09:40:00.000Z',
      riderId: 'rider_busy',
      riderName: 'Neha Busy',
      total: 245.44,
      paymentMode: 'prepaid',
      pickupZoneId: 'zone_blr',
      pickupLocality: 'Indiranagar',
      pickupCity: 'Bengaluru',
      pickupPincode: '560038',
      dropLocality: 'Koramangala',
      dropPincode: '560034',
      dispatchWave: 2,
      redispatchCount: 1,
      waitingTimerActive: false,
      slaStage: 'dispatch',
      slaDeadline: '2026-12-19T09:55:00.000Z',
      slaRemainingSec: 0,
      slaOverdueSec: 300,
      slaBreached: true,
    },
  ],
  staleGpsAlerts: [
    {
      riderId: 'rider_stale',
      name: 'Kiran Stale',
      phoneMasked: '90******21',
      availabilityStatus: 'ONLINE',
      reasonCodes: ['HEARTBEAT_STALE', 'LOCATION_STALE'],
      primaryReason: 'HEARTBEAT_STALE',
      heartbeatAgeSec: 120,
      locationAgeSec: 120,
      staleAfterSec: 45,
      accuracyM: 20,
      maxAccuracyM: 150,
    },
  ],
  zoneHeatmap: [
    {
      zoneId: 'zone_blr',
      name: 'Bengaluru Central',
      city: 'Bengaluru',
      active: true,
      onlineRiders: 2,
      idleRiders: 1,
      busyRiders: 1,
      pausedRiders: 0,
      staleRiders: 1,
      pendingJobs: 1,
      slaBreachedJobs: 1,
      demandScore: 10,
      demandLevel: 'high',
      center: { lat: 12.95, lng: 77.6 },
      pincodeCount: 2,
    },
  ],
  summary: {
    totalActiveRiders: 4,
    online: 2,
    idle: 1,
    busy: 1,
    paused: 0,
    staleGpsAlerts: 1,
    pendingJobs: 1,
    slaBreachedJobs: 1,
    zones: 1,
    highDemandZones: 1,
    demandScoreTotal: 10,
  },
  thresholds: {
    staleAfterSec: 45,
    maxLocationAccuracyM: 150,
    dispatchSlaMinutes: 5,
    pickupSlaMinutes: 30,
    deliverySlaMinutes: 60,
  },
  generatedAt: new Date('2026-12-19T10:00:00.000Z').getTime(),
};

function jobDetail(riderId = 'rider_busy', riderName = 'Neha Busy') {
  return {
    jobId: 'job_1',
    jobNumber: 'DEL-20261219-E2E01',
    status: 'rider_assigned',
    version: 2,
    vehicleClass: '2W',
    riderId,
    assignmentId: 'asg_e2e_old',
    timeline: [
      {
        status: 'rider_assigned',
        at: '2026-12-19T09:45:00.000Z',
        reason: 'admin_reassign',
        note: 'Assigned by dispatch',
      },
    ],
    offers: [
      {
        offerId: 'off_e2e_1',
        riderId: 'rider_online',
        status: 'declined',
        wave: 1,
        sentAt: '2026-12-19T09:41:00.000Z',
      },
    ],
    assignments: [
      {
        assignmentId: 'asg_e2e_old',
        riderId,
        status: 'assigned',
        isActive: true,
        assignedAt: '2026-12-19T09:45:00.000Z',
        leaseExpiresAt: '2026-12-19T10:45:00.000Z',
      },
    ],
    proof: [],
    pickup: { locality: 'Indiranagar', city: 'Bengaluru', pincode: '560038' },
    drop: { locality: 'Koramangala', city: 'Bengaluru', pincode: '560034' },
    lease: {
      leaseIssuedAt: '2026-12-19T09:45:00.000Z',
      leaseExpiresAt: '2026-12-19T10:45:00.000Z',
    },
    createdAt: '2026-12-19T09:40:00.000Z',
    ...(riderId !== 'rider_busy' ? { riderName } : {}),
  };
}

async function mockAdminOpsApi(page: Page) {
  const captured = {
    liveCalls: 0,
    reassign: [] as Array<{ key: string; body: any }>,
  };
  let reassigned = false;

  await page.route('**/socket.io/**', (route) => route.abort());
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const fulfill = (body: any, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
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
    if (path.endsWith('/admin/delivery/ops/live')) {
      captured.liveCalls += 1;
      if (!reassigned) return fulfill(LIVE_BOARD);
      return fulfill({
        ...LIVE_BOARD,
        pendingJobs: [
          {
            ...LIVE_BOARD.pendingJobs[0],
            status: 'rider_assigned',
            riderId: 'rider_new',
            riderName: 'New Rider',
            slaStage: 'pickup',
            slaDeadline: new Date(Date.now() + 1500_000).toISOString(),
            slaRemainingSec: 1500,
            slaOverdueSec: 0,
            slaBreached: false,
          },
        ],
      });
    }
    if (path.endsWith('/admin/delivery/jobs/job_1/reassign') && method === 'POST') {
      const body = request.postDataJSON();
      captured.reassign.push({
        key: String(request.headers()['idempotency-key'] ?? ''),
        body,
      });
      reassigned = true;
      return fulfill({
        ...jobDetail('rider_new', 'New Rider'),
        reassign: {
          jobId: 'job_1',
          fromRiderId: 'rider_busy',
          toRiderId: body.riderId,
          reason: body.reason,
          leaseExpiresAt: '2026-12-19T11:00:00.000Z',
        },
      });
    }
    if (path.endsWith('/admin/delivery/jobs/job_1') && method === 'GET') {
      return fulfill(jobDetail());
    }
    return fulfill({});
  });
  return captured;
}

test.describe('delivery admin live ops console (Chunk 7.1)', () => {
  test('shows zone heatmap, rider states, SLA timers, stale alerts and completes manual reassign audit flow', async ({
    page,
  }) => {
    const captured = await mockAdminOpsApi(page);

    await page.addInitScript(
      ({ user }) => {
        localStorage.setItem('wh-staff-user', JSON.stringify(user));
        localStorage.setItem('wh-staff-perms', JSON.stringify(['*']));
      },
      { user: ADMIN_USER },
    );

    await page.goto('/admin/delivery/ops', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Delivery live ops' })).toBeVisible({ timeout: 20_000 });

    // Summary + stale alert trigger visible.
    await expect(page.getByTestId('ops-metric-stale')).toContainText('1');
    await expect(page.getByTestId('ops-stale-alerts')).toContainText('Kiran Stale');
    await expect(page.getByTestId('ops-stale-rider_stale')).toContainText('Heartbeat stale');
    await expect(page.getByTestId('ops-stale-rider_stale')).toContainText('Location stale');

    // Zone heatmap intensity and supply/demand counts.
    const zone = page.getByTestId('ops-zone-zone_blr');
    await expect(zone).toHaveAttribute('data-demand', 'high');
    await expect(zone).toContainText('Bengaluru Central');
    await expect(zone).toContainText('SLA breached');
    await expect(zone).toContainText('1');

    // Online/idle/busy/online stale rider columns.
    await expect(page.getByTestId('ops-rider-rider_online')).toBeVisible();
    await expect(page.getByTestId('ops-rider-rider_idle')).toBeVisible();
    await expect(page.getByTestId('ops-rider-rider_busy')).toContainText('Active job: job_1');
    await expect(page.getByTestId('ops-rider-rider_stale')).toContainText('Stale GPS');

    // SLA timer and stale-GPS marker on pending job.
    const jobButton = page.getByTestId('ops-job-job_1');
    await expect(jobButton).toContainText('DEL-20261219-E2E01');
    await expect(jobButton).toContainText('Overdue');
    await expect(jobButton).toContainText('Rider Neha Busy');

    // Open job detail drawer.
    await jobButton.click();
    await expect(page.getByTestId('ops-job-detail')).toBeVisible();
    await expect(page.getByTestId('ops-job-detail')).toContainText('asg_e2e_old');
    await expect(page.getByTestId('ops-job-detail')).toContainText('admin reassign');

    // Client validation blocks short reason without hitting the API.
    await page.getByLabel('Target rider ID').fill('rider_new');
    await page.getByLabel('Reassignment reason').fill('tiny');
    await page.getByTestId('ops-reassign-submit').click();
    await expect(page.getByText('Reason must be at least 5 characters')).toBeVisible();
    expect(captured.reassign).toHaveLength(0);

    // Manual reassign sends reason + Idempotency-Key and updates the board.
    await page.getByLabel('Reassignment reason').fill('Rider unreachable, customer waiting');
    await page.getByTestId('ops-reassign-submit').click();
    await expect(page.getByTestId('ops-reassign-success')).toContainText('rider_new');
    await expect(page.getByTestId('ops-job-detail')).toContainText('Rider rider_new');
    expect(captured.reassign).toHaveLength(1);
    expect(captured.reassign[0].key).toMatch(/^ops-reassign-/);
    expect(captured.reassign[0].body).toEqual({
      riderId: 'rider_new',
      reason: 'Rider unreachable, customer waiting',
      revokeOldLease: true,
    });

    // Live board refreshes after reassign.
    await expect.poll(() => captured.liveCalls).toBeGreaterThan(1);
    await expect(page.getByTestId('ops-job-job_1')).toContainText('Rider New Rider');
    await expect(page.getByTestId('ops-job-job_1')).toContainText('pickup SLA');
  });
});
