import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const ADMIN_USER = {
  _id: 'admin_obs_1',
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

const RUNBOOKS = [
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
  {
    id: 'dispatch-delay',
    title: 'Dispatch / assignment latency high',
    summary: 'Time-to-assign p95 exceeds target; jobs are waiting for a rider.',
    steps: ['Open live ops', 'Review offers and stale GPS alerts', 'Re-dispatch or reassign if stuck'],
  },
];

const DASHBOARD = {
  generatedAt: '2026-12-20T10:00:00.000Z',
  instance: 'pod-e2e',
  overallStatus: 'critical',
  slos: [
    {
      key: 'api_availability',
      title: 'Delivery API availability',
      description: 'Share of delivery API requests that did not return 5xx.',
      target: 99.9,
      current: 100,
      targetUnit: 'pct',
      currentUnit: 'pct',
      ok: true,
      status: 'healthy',
    },
    {
      key: 'double_assignment_zero',
      title: 'Double-assignment safety invariant',
      description: 'Active assignments per job/rider must never exceed one.',
      target: 0,
      current: 1,
      targetUnit: 'count',
      currentUnit: 'count',
      ok: false,
      status: 'breached',
    },
  ],
  alerts: [
    {
      code: 'outbox_dlq_nonzero',
      severity: 'critical',
      title: 'Outbox dead-letter queue non-empty',
      message: '2 outbox event(s) are dead-lettered (max 0). Oldest dead event age 45m.',
      metric: 'delivery.outbox.dead',
      value: 2,
      threshold: 0,
      runbookId: 'outbox-dlq',
      runbookTitle: 'Outbox backlog / dead-letter queue',
      detectedAt: '2026-12-20T10:00:00.000Z',
    },
    {
      code: 'assignment_latency_high',
      severity: 'warning',
      title: 'Dispatch assignment latency high',
      message: 'Time-to-assign p95 120000ms exceeds 90000ms (20 samples).',
      metric: 'delivery.dispatch.time_to_assign.p95_ms',
      value: 120000,
      threshold: 90000,
      runbookId: 'dispatch-delay',
      runbookTitle: 'Dispatch / assignment latency high',
      detectedAt: '2026-12-20T10:00:00.000Z',
    },
  ],
  runbooks: RUNBOOKS,
  telemetry: {
    dispatch: {
      offersSent: 42,
      offersAccepted: 30,
      offersDeclined: 8,
      offersExpired: 2,
      offersCancelled: 2,
      conflicts: 3,
      leaseConflicts: 3,
      doubleAssignments: 1,
      invalidTransitions: 0,
      jobsCreated: 31,
      noRiderFound: 1,
      timeToFirstOfferP95Ms: 4500,
      timeToFirstOfferCount: 30,
      timeToAssignP95Ms: 120000,
      timeToAssignCount: 20,
    },
    location: { total: 500, accepted: 480, rejected: 20, staleRejected: 12, spoofedRejected: 2 },
    notifications: { sent: 90, failed: 10, skipped: 2, deduped: 4, retries: 6, deadLettered: 1 },
    realtimeGateway: { connections: 25, disconnects: 5, authFailures: 1, sseFallbacks: 4, pollFallbacks: 7 },
    ledger: {
      entriesCreated: 44,
      duplicateEntries: 3,
      reconciliationMismatches: 0,
      lastReconciledAt: '2026-12-20T09:59:00.000Z',
    },
  },
  http: { requests: 1200, errors: 0, errorRate: 0, p95Ms: 210, avgMs: 80 },
  realtime: {
    emitted: 300,
    acknowledged: 285,
    ackRate: 0.95,
    p50Ms: 80,
    p95Ms: 450,
    p99Ms: 700,
    sampleSize: 285,
    enoughSamples: true,
  },
  outbox: {
    pending: 120,
    failed: 4,
    dead: 2,
    published: 250,
    oldestDeadAt: '2026-12-20T09:15:00.000Z',
    available: true,
  },
  notifications: {
    pendingRetries: 60,
    deadLetters: 1,
    deadLetterEntries: 1,
    queueAvailable: true,
    sent: 90,
    failed: 10,
    skipped: 2,
    deduped: 4,
    retries: 6,
    deadLettered: 1,
    ledgerBatchesChecked: 3,
  },
  traces: [
    {
      traceId: 'corr-e2e-1',
      spanId: 'sp_e2e_1',
      name: 'delivery.http',
      operation: 'GET /api/v1/public/marketplace/delivery/track/:token',
      correlationId: 'corr-e2e-1',
      companyId: 'comp_demo_seed01',
      startedAt: '2026-12-20T09:59:58.000Z',
      endedAt: '2026-12-20T09:59:58.045Z',
      durationMs: 45,
      status: 'ok',
      attributes: {
        method: 'GET',
        route: '/api/v1/public/marketplace/delivery/track/:token',
        scope: 'public',
        status: 200,
      },
    },
  ],
  thresholds: { apiAvailabilityPct: 99.9, assignP95Ms: 90000, minSamples: 5 },
};

async function mockObservabilityApi(page: Page) {
  const captured = { calls: 0 };
  await page.route('**/socket.io/**', (route) => route.abort());
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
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
    if (path.endsWith('/admin/delivery/observability')) {
      captured.calls += 1;
      return fulfill(DASHBOARD);
    }
    return fulfill({});
  });
  return captured;
}

test.describe('delivery admin observability dashboard (Chunk 7.5)', () => {
  test('shows SLOs, alert thresholds, telemetry, traces and runbooks with manual refresh', async ({ page }) => {
    const captured = await mockObservabilityApi(page);
    await page.addInitScript(
      ({ user }) => {
        localStorage.setItem('wh-staff-user', JSON.stringify(user));
        localStorage.setItem('wh-staff-perms', JSON.stringify(['*']));
      },
      { user: ADMIN_USER },
    );

    await page.goto('/admin/delivery/observability', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Delivery observability' })).toBeVisible({
      timeout: 20_000,
    });

    // Overall status + alert counts.
    await expect(page.getByTestId('obs-overall-status')).toContainText('critical');
    await expect(page.getByTestId('obs-overall-status')).toContainText('pod-e2e');
    await expect(page.getByTestId('obs-alert-counts')).toContainText('2');
    await expect(page.getByTestId('obs-alert-counts')).toContainText('1 critical · 1 warning');

    // Alerts with metadata + runbook details.
    const outboxAlert = page.getByTestId('obs-alert-outbox_dlq_nonzero');
    await expect(outboxAlert).toContainText('Outbox dead-letter queue non-empty');
    await expect(outboxAlert).toContainText('delivery.outbox.dead');
    await expect(outboxAlert).toContainText('Threshold: 0');
    await expect(outboxAlert).toContainText('Runbook: Outbox backlog / dead-letter queue');
    await outboxAlert.locator('summary').click();
    await expect(outboxAlert).toContainText('Replay dead events through the audited outbox replay endpoint.');
    await expect(page.getByTestId('obs-alert-assignment_latency_high')).toContainText('warning');

    // SLO cards show breached + healthy states.
    await expect(page.getByTestId('obs-slo-api_availability')).toContainText('100%');
    await expect(page.getByTestId('obs-slo-api_availability')).toContainText('99.9%');
    await expect(page.getByTestId('obs-slo-double_assignment_zero')).toContainText('breached');
    await expect(page.getByTestId('obs-slo-counts')).toContainText('1/2');

    // Telemetry channel cards.
    await expect(page.getByTestId('obs-dispatch')).toContainText('Offers sent');
    await expect(page.getByTestId('obs-dispatch')).toContainText('42');
    await expect(page.getByTestId('obs-dispatch')).toContainText('must be 0');
    await expect(page.getByTestId('obs-realtime')).toContainText('SSE fallbacks');
    await expect(page.getByTestId('obs-realtime')).toContainText('95%');
    await expect(page.getByTestId('obs-notifications')).toContainText('Notification DLQ');
    await expect(page.getByTestId('obs-notifications')).toContainText('Outbox pending');
    await expect(page.getByTestId('obs-ledger')).toContainText('Reconciliation mismatches');

    // Sanitized trace + runbook section.
    await expect(page.getByTestId('obs-traces')).toContainText('GET /api/v1/public/marketplace/delivery/track/:token');
    await expect(page.getByTestId('obs-traces')).toContainText('corr-e2e-1');
    await expect(page.getByTestId('obs-traces')).toContainText('45 ms');
    await expect(page.getByTestId('obs-runbook-outbox-dlq')).toBeVisible();

    const before = captured.calls;
    await page.getByTestId('obs-refresh').click();
    await expect.poll(() => captured.calls).toBeGreaterThan(before);
    await expect(page.getByTestId('obs-error')).toHaveCount(0);
  });

  test('renders the observability dashboard on a mobile viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockObservabilityApi(page);
    await page.addInitScript(
      ({ user }) => {
        localStorage.setItem('wh-staff-user', JSON.stringify(user));
        localStorage.setItem('wh-staff-perms', JSON.stringify(['*']));
      },
      { user: ADMIN_USER },
    );

    await page.goto('/admin/delivery/observability', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Delivery observability' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId('obs-overall-status')).toBeVisible();
    await expect(page.getByTestId('obs-slo-api_availability')).toBeVisible();
    await expect(page.getByTestId('obs-alert-outbox_dlq_nonzero')).toBeVisible();
    await expect(page.getByTestId('obs-dispatch')).toBeVisible();
    await expect(page.getByTestId('obs-traces')).toBeVisible();
    await expect(page.getByTestId('obs-refresh')).toBeVisible();
  });
});
