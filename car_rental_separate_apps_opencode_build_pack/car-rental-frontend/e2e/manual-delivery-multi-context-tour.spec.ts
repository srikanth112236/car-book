import fs from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import {
  ADMIN_USER,
  DELIVERY_JOB_ID,
  DELIVERY_JOB_NUMBER,
  DELIVERY_OFFER_ID,
  DELIVERY_RIDER_ID,
  DELIVERY_RIDER_TOKEN,
  DELIVERY_TRACKING_TOKEN,
  createDeliveryMultiContextState,
  installDeliveryMultiContextBackend,
} from './helpers/delivery-multi-context';

/**
 * Manual headed visual tour for delivery surfaces (Chunk 7.7).
 *
 * Excluded from the automated quality-gate globs (`manual-*`). Run from
 * `car-rental-frontend`:
 *
 *   E2E_SLOWMO=900 npx playwright test e2e/manual-delivery-multi-context-tour.spec.ts \
 *     --project=desktop-chrome --headed --reporter=line --retries=0
 *
 * Each surface stays `DELIVERY_TOUR_MIN_MS` (default 30000ms) with slow
 * scrolling and writes a screenshot to `test-results/delivery-tour/`.
 */
test.describe.configure({ timeout: 900_000, mode: 'serial' });

const SHOT_DIR = 'test-results/delivery-tour';
fs.mkdirSync(SHOT_DIR, { recursive: true });
const MIN_MS = Math.max(1000, Number(process.env.DELIVERY_TOUR_MIN_MS || 30_000));

async function badge(page: Page, text: string) {
  await page
    .evaluate((message) => {
      const id = 'wh-delivery-tour-badge';
      let el = document.getElementById(id) as HTMLDivElement | null;
      if (!el) {
        el = document.createElement('div');
        el.id = id;
        document.body.appendChild(el);
      }
      el.textContent = message;
      Object.assign(el.style, {
        position: 'fixed',
        right: '16px',
        bottom: '16px',
        zIndex: '2147483647',
        background: '#12201c',
        color: '#ffffff',
        padding: '8px 14px',
        borderRadius: '999px',
        font: '600 12px/1.2 system-ui, sans-serif',
        boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
        pointerEvents: 'none',
      });
    }, text)
    .catch(() => undefined);
}

async function gentleScroll(page: Page) {
  await page.mouse.move(720, 420).catch(() => undefined);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'auto' }));
  await page.waitForTimeout(700);
  await page.mouse.wheel(0, 520).catch(() => undefined);
  await page.waitForTimeout(900);
  await page.mouse.wheel(0, -520).catch(() => undefined);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'auto' }));
}

async function stay(
  page: Page,
  config: {
    role: string;
    surface: string;
    shot: string;
    action?: () => Promise<void>;
    skipScroll?: boolean;
  },
) {
  const started = Date.now();
  await badge(page, `DELIVERY TOUR - ${config.role} - ${config.surface} - ${Math.round(MIN_MS / 1000)}s`);
  console.log(`[delivery-tour] ${config.role} | ${config.surface} - minimum ${Math.round(MIN_MS / 1000)}s`);
  await page.waitForTimeout(900);
  if (config.action) await config.action();
  if (!config.skipScroll) await gentleScroll(page);
  const remaining = MIN_MS - (Date.now() - started);
  if (remaining > 0) await page.waitForTimeout(remaining);
  await page.screenshot({ path: `${SHOT_DIR}/${config.shot}.png` }).catch(() => undefined);
  console.log(`[delivery-tour] done ${config.role} | ${config.surface} (${Math.round((Date.now() - started) / 1000)}s)`);
}

function observabilityFixture() {
  const now = new Date().toISOString();
  return {
    generatedAt: now,
    instance: 'pod-tour',
    overallStatus: 'warning',
    slos: [
      {
        key: 'api_availability',
        title: 'Delivery API availability',
        description: 'Share of delivery API requests that did not return 5xx.',
        target: 99.9,
        current: 99.97,
        targetUnit: 'pct',
        currentUnit: 'pct',
        ok: true,
        status: 'healthy',
      },
      {
        key: 'assign_p95',
        title: 'Time-to-assign p95',
        description: 'Dispatch offer acceptance to active assignment.',
        target: 90_000,
        current: 62_000,
        targetUnit: 'ms',
        currentUnit: 'ms',
        ok: true,
        status: 'healthy',
      },
    ],
    alerts: [
      {
        code: 'outbox_pending_high',
        severity: 'warning',
        title: 'Outbox pending backlog high',
        message: '120 outbox events are pending (warn threshold 100).',
        metric: 'delivery.outbox.pending',
        value: 120,
        threshold: 100,
        runbookId: 'outbox-dlq',
        runbookTitle: 'Outbox backlog / dead-letter queue',
        detectedAt: now,
      },
    ],
    runbooks: [
      {
        id: 'outbox-dlq',
        title: 'Outbox backlog / dead-letter queue',
        summary: 'Outbox pending events or dead-lettered webhook deliveries need attention.',
        steps: [
          'Inspect outbox stats via admin outbox endpoints.',
          'Fix receiver failures before replaying.',
          'Replay dead events through the audited outbox replay endpoint.',
        ],
      },
    ],
    telemetry: {
      dispatch: {
        offersSent: 142,
        offersAccepted: 121,
        offersDeclined: 18,
        offersExpired: 3,
        offersCancelled: 4,
        conflicts: 9,
        leaseConflicts: 1,
        doubleAssignments: 0,
        invalidTransitions: 0,
        jobsCreated: 120,
        noRiderFound: 2,
        timeToFirstOfferP95Ms: 4200,
        timeToFirstOfferCount: 42,
        timeToAssignP95Ms: 62_000,
        timeToAssignCount: 38,
      },
      location: { total: 840, accepted: 812, rejected: 28, staleRejected: 14, spoofedRejected: 1 },
      notifications: { sent: 360, failed: 12, skipped: 4, deduped: 8, retries: 22, deadLettered: 0 },
      realtimeGateway: {
        connections: 180,
        disconnects: 22,
        authFailures: 2,
        sseFallbacks: 6,
        pollFallbacks: 9,
      },
      ledger: {
        entriesCreated: 121,
        duplicateEntries: 3,
        reconciliationMismatches: 0,
        lastReconciledAt: now,
      },
    },
    http: { requests: 4200, errors: 2, errorRate: 0.0005, p95Ms: 310, avgMs: 95 },
    realtime: {
      emitted: 900,
      acknowledged: 864,
      ackRate: 0.96,
      p50Ms: 110,
      p95Ms: 540,
      p99Ms: 820,
      sampleSize: 864,
      enoughSamples: true,
    },
    outbox: {
      pending: 120,
      failed: 2,
      dead: 0,
      published: 1840,
      oldestDeadAt: null,
      available: true,
    },
    notifications: {
      pendingRetries: 22,
      deadLetters: 0,
      deadLetterEntries: 0,
      queueAvailable: true,
      sent: 360,
      failed: 12,
      skipped: 4,
      deduped: 8,
      retries: 22,
      deadLettered: 0,
      ledgerBatchesChecked: 2,
    },
    traces: [
      {
        traceId: 'corr-tour-1',
        spanId: 'span_tour_1',
        name: 'delivery.http',
        operation: 'GET /api/v1/public/marketplace/delivery/track/:token',
        correlationId: 'corr-tour-1',
        companyId: ADMIN_USER.companyId,
        startedAt: now,
        endedAt: now,
        durationMs: 42,
        status: 'ok',
        attributes: { method: 'GET', scope: 'public', status: 200 },
      },
    ],
    thresholds: {
      apiAvailabilityPct: 99.9,
      assignP95Ms: 90_000,
      outboxPendingWarn: 100,
    },
  };
}

function tourAdminFixtures() {
  const now = new Date().toISOString();
  const riderSummary = {
    riderId: 'rider_1',
    fullName: 'Asha Rao',
    phoneMasked: '98******10',
    status: 'active',
    onboardingStatus: 'active',
    kycStatus: 'approved',
    subscriptionStatus: 'active',
    rating: 4.8,
    availabilityStatus: 'ONLINE',
    suspended: false,
    completedJobs: 120,
    zoneIds: ['zone_blr'],
  };
  const riderDetail = {
    ...riderSummary,
    email: 'asha.rider@example.test',
    city: 'Bengaluru',
    supportBlocked: false,
    vehicleClasses: ['2W'],
    documents: [
      {
        documentId: 'doc_pan_1',
        type: 'pan',
        status: 'approved',
        numberMasked: '******4321',
        expiresAt: '2028-12-31T00:00:00.000Z',
        expiryState: 'valid',
        daysUntilExpiry: 742,
        uploadedAt: now,
      },
    ],
    vehicles: [
      {
        vehicleId: 'veh_1',
        vehicleClass: '2W',
        registrationNumber: 'KA01AB1234',
        capacityKg: 20,
        capacityCbm: 0.2,
        status: 'active',
        documentIds: ['doc_pan_1'],
      },
    ],
    subscriptions: [
      {
        subscriptionId: 'rsub_tour_1',
        planCode: 'WEEKLY',
        planName: 'Weekly Saver',
        status: 'active',
        startsAt: now,
        endsAt: now,
      },
    ],
    devices: [
      {
        deviceId: 'dev_tour_1',
        platform: 'android',
        status: 'active',
        pushStatus: 'active',
        appVersion: '1.2.0',
        lastSeenAt: now,
      },
    ],
    penalties: [],
    performance: {
      rating: 4.8,
      ratingCount: 120,
      completedJobs: 120,
      cancelledJobs: 2,
      acceptanceRate: 94,
      completionRate: 98,
      recentCancellations: 0,
      activeWarnings: 0,
      priorityDispatchWeight: 8,
      zoneJobCounts: { zone_blr: 120 },
    },
    finance: {
      ledgerBalance: 1250,
      lifetimeEarnings: 18450,
      lifetimePenalties: 0,
      totalPaidOut: 17200,
    },
    availability: {
      status: 'ONLINE',
      acceptingJobs: true,
      stale: false,
      mockLocationFlagged: false,
    },
    createdAt: now,
  };
  const plan = {
    planId: 'plan_tour_1',
    code: 'WEEKLY',
    name: 'Weekly Saver',
    durationType: 'weekly',
    durationHours: 168,
    price: 1499,
    gstPct: 18,
    taxAmount: 269.82,
    totalPrice: 1768.82,
    vehicleClasses: ['2W', '3W'],
    zoneIds: ['zone_blr'],
    jobQuotaFairUse: 150,
    commissionRate: 10,
    priorityDispatchWeight: 7,
    autoRenewAllowed: true,
    gracePeriodHours: 4,
    active: true,
  };
  const batch = {
    batchId: 'batch_tour_1',
    payoutId: 'batch_tour_1',
    status: 'paid',
    totalAmount: 2450,
    riderCount: 2,
    periodFrom: '2026-12-13T00:00:00.000Z',
    periodTo: '2026-12-20T00:00:00.000Z',
    method: 'bank',
    providerReference: 'dev_payout_tour_1',
    provider: 'dev-payout',
    devMode: true,
    live: false,
    items: [
      { riderId: 'rider_1', amount: 1450, status: 'paid' },
      { riderId: 'rider_2', amount: 1000, status: 'paid' },
    ],
    createdAt: '2026-12-20T09:00:00.000Z',
  };
  const recon = {
    batchId: 'batch_tour_1',
    payoutId: 'batch_tour_1',
    status: 'paid',
    periodFrom: '2026-12-13T00:00:00.000Z',
    periodTo: '2026-12-20T00:00:00.000Z',
    totalAmount: 2450,
    riderCount: 2,
    ledgerEntryCount: 2,
    matchedCount: 2,
    mismatchCount: 0,
    mismatches: [],
    balanced: true,
    providerReference: 'dev_payout_tour_1',
    generatedAt: now,
  };
  return { riderSummary, riderDetail, plan, batch, recon };
}

const originalMinViewport = { width: 1280, height: 900 };

test('headed slow visual tour across delivery customer, rider and admin surfaces', async ({ browser }) => {
  const state = createDeliveryMultiContextState();
  const adminFixtures = tourAdminFixtures();
  const customerCtx = await browser.newContext({
    viewport: originalMinViewport,
    serviceWorkers: 'block',
  });
  const riderCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
    permissions: ['geolocation'],
    geolocation: { latitude: 12.9716, longitude: 77.5946, accuracy: 8 },
  });
  const adminCtx = await browser.newContext({
    viewport: originalMinViewport,
    serviceWorkers: 'block',
  });
  try {
    // ---- 1) Customer delivery desk ----
    const customerPage = await customerCtx.newPage();
    await installDeliveryMultiContextBackend(customerPage, state);
    await customerPage.goto('/delivery', { waitUntil: 'domcontentloaded' });
    await expect(customerPage.getByRole('heading', { name: 'Send it across town, transparently.' })).toBeVisible();
    await stay(customerPage, {
      role: 'Customer',
      surface: 'Delivery booking desk',
      shot: '01-customer-delivery-desk',
    });

    // ---- 2) Customer tracking page ----
    state.booked = true;
    state.offerAccepted = true;
    state.status = 'in_transit';
    state.proofPickup = true;
    state.seq = 3;
    state.timeline = [
      { status: 'booked', at: '2026-12-20T10:00:00.000Z', note: 'Booking confirmed' },
      { status: 'en_route_pickup', at: '2026-12-20T10:02:00.000Z', note: 'Rider accepted' },
      { status: 'in_transit', at: '2026-12-20T10:04:00.000Z', note: 'Picked up with proof' },
    ];
    await customerPage.goto(`/delivery/track/${encodeURIComponent(DELIVERY_TRACKING_TOKEN)}`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(customerPage.getByTestId('delivery-tracking-status')).toContainText('In transit', {
      timeout: 20_000,
    });
    await stay(customerPage, {
      role: 'Customer',
      surface: 'Public delivery tracking',
      shot: '02-customer-delivery-tracking',
    });

    // ---- 3) Rider mobile job flow ----
    const riderState = createDeliveryMultiContextState();
    riderState.booked = true;
    riderState.status = 'booked';
    riderState.timeline = [{ status: 'booked', at: '2026-12-20T10:00:00.000Z' }];
    const riderPage = await riderCtx.newPage();
    await installDeliveryMultiContextBackend(riderPage, riderState);
    await riderPage.addInitScript((token) => {
      localStorage.setItem('wh-rider-access-token', token);
    }, DELIVERY_RIDER_TOKEN);
    await riderPage.goto('/rider', { waitUntil: 'domcontentloaded' });
    await expect(riderPage.getByTestId('rider-offer-card')).toBeVisible();
    await stay(riderPage, {
      role: 'Rider',
      surface: 'Mobile PWA offer + active job flow',
      shot: '03-rider-mobile-offer-flow',
    });

    // ---- 4-8) Admin live ops, observability, riders, plans, payouts ----
    const adminState = createDeliveryMultiContextState();
    adminState.booked = true;
    adminState.offerAccepted = true;
    adminState.status = 'in_transit';
    adminState.proofPickup = true;
    adminState.seq = 3;
    adminState.timeline = [
      { status: 'booked', at: '2026-12-20T10:00:00.000Z', note: 'Booking confirmed' },
      { status: 'en_route_pickup', at: '2026-12-20T10:02:00.000Z', note: 'Rider accepted' },
      { status: 'in_transit', at: '2026-12-20T10:04:00.000Z', note: 'Picked up with proof' },
    ];
    const adminPage = await adminCtx.newPage();
    await installDeliveryMultiContextBackend(adminPage, adminState);
    await adminPage.addInitScript(
      ({ user }) => {
        localStorage.setItem('wh-staff-user', JSON.stringify(user));
        localStorage.setItem('wh-staff-perms', JSON.stringify(['*']));
      },
      { user: ADMIN_USER },
    );
    await adminPage.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const method = request.method();
      const fulfill = (body: any, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (path.endsWith('/admin/delivery/observability') && method === 'GET') {
        return fulfill(observabilityFixture());
      }
      if (path.endsWith('/admin/riders') && method === 'GET') {
        return fulfill([adminFixtures.riderSummary]);
      }
      if (path.endsWith('/admin/riders/rider_1') && method === 'GET') {
        return fulfill(adminFixtures.riderDetail);
      }
      if (path.endsWith('/admin/rider-plans') && method === 'GET') {
        return fulfill([adminFixtures.plan]);
      }
      if (path.endsWith('/admin/rider-payouts') && method === 'GET') {
        return fulfill([adminFixtures.batch]);
      }
      if (path.endsWith('/admin/rider-payouts/reconciliation') && method === 'GET') {
        return fulfill([adminFixtures.recon]);
      }
      return route.fallback();
    });

    await adminPage.goto('/admin/delivery/ops', { waitUntil: 'domcontentloaded' });
    await expect(adminPage.getByRole('heading', { name: 'Delivery live ops' })).toBeVisible({
      timeout: 20_000,
    });
    await stay(adminPage, {
      role: 'Admin',
      surface: 'Delivery live ops + job detail overlay',
      shot: '04-admin-delivery-live-ops',
      action: async () => {
        await adminPage.getByTestId(`ops-job-${DELIVERY_JOB_ID}`).click();
        await expect(adminPage.getByRole('dialog')).toBeVisible();
        await expect(adminPage.getByTestId('ops-job-detail')).toContainText(DELIVERY_JOB_NUMBER);
      },
    });
    await adminPage.keyboard.press('Escape');

    await adminPage.goto('/admin/delivery/observability', { waitUntil: 'domcontentloaded' });
    await expect(adminPage.getByRole('heading', { name: 'Delivery observability' })).toBeVisible({
      timeout: 20_000,
    });
    await stay(adminPage, {
      role: 'Admin',
      surface: 'Delivery observability + SLOs/runbooks',
      shot: '05-admin-delivery-observability',
    });

    await adminPage.goto('/admin/riders', { waitUntil: 'domcontentloaded' });
    await expect(adminPage.getByRole('heading', { name: 'Rider directory' })).toBeVisible({
      timeout: 20_000,
    });
    await stay(adminPage, {
      role: 'Admin',
      surface: 'Rider directory + KYC detail overlay',
      shot: '06-admin-rider-directory',
      action: async () => {
        await adminPage.getByTestId('riders-list').getByRole('button').first().click();
        await expect(adminPage.getByTestId('rider-detail')).toContainText('Asha Rao');
      },
    });
    await adminPage.keyboard.press('Escape');

    await adminPage.goto('/admin/rider-plans', { waitUntil: 'domcontentloaded' });
    await expect(adminPage.getByRole('heading', { name: 'Rider plans' })).toBeVisible({
      timeout: 20_000,
    });
    await stay(adminPage, {
      role: 'Admin',
      surface: 'Rider subscription plans',
      shot: '07-admin-rider-plans',
    });

    await adminPage.goto('/admin/rider-payouts', { waitUntil: 'domcontentloaded' });
    await expect(adminPage.getByRole('heading', { name: 'Rider payouts' })).toBeVisible({
      timeout: 20_000,
    });
    await stay(adminPage, {
      role: 'Admin',
      surface: 'Rider payout batches + reconciliation',
      shot: '08-admin-rider-payouts',
    });

    // Keep the shared offer/job IDs visibly referenced in evidence.
    expect(DELIVERY_OFFER_ID.length).toBeGreaterThan(0);
    expect(DELIVERY_RIDER_ID.length).toBeGreaterThan(0);
  } finally {
    await Promise.allSettled([customerCtx.close(), riderCtx.close(), adminCtx.close()]);
  }
});
