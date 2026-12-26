import { test, expect } from '@playwright/test';
import {
  ADMIN_CREDENTIALS,
  BASE_URL,
  BLR,
  RIDERS,
  apiRiderOffline,
  assertNoHorizontalOverflow,
  assertNoPageErrors,
  attachErrorMonitor,
  loginStaffViaUi,
  riderLoginViaUi,
} from './helpers/realtime-e2e';

test.describe.configure({ mode: 'serial' });

test.describe('Realtime E2E — rider PWA & admin/ops features (real backend)', () => {
  test('rider PWA (mobile 390×844): OTP auth, manifest, dashboard, earnings, plan, docs/vehicle, shift online/selfie/SOS/device/GPS, jobs, inbox, support, logout', async ({
    page,
    request,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const monitor = attachErrorMonitor(page, 'rider-pwa');
    let token = '';
    try {
      token = await riderLoginViaUi(page, RIDERS.pwa.phone, BLR.pickup);
      await expect(page.getByTestId('rider-app-shell')).toBeVisible();
      await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest-rider.webmanifest');
      const manifestRes = await request.get(`${BASE_URL}/manifest-rider.webmanifest`);
      expect(manifestRes.status()).toBe(200);
      expect(JSON.stringify(await manifestRes.json())).toMatch(/rider/i);

      // Home dashboard + nav tabs.
      await expect(page.getByTestId('rider-home-page')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('rider-home-today')).toContainText(/₹|INR|Rs/);
      await expect(page.getByTestId('rider-home-week')).toBeVisible();
      await expect(page.getByTestId('rider-home-month')).toBeVisible();
      await expect(page.getByTestId('rider-home-balance')).toBeVisible();
      await expect(page.getByTestId('rider-home-plan-status')).toContainText(/E2E_WEEKLY|Active/i);
      for (const navId of [
        'rider-nav-home',
        'rider-nav-jobs',
        'rider-nav-earnings',
        'rider-nav-milestones',
        'rider-nav-plan',
        'rider-nav-shift',
        'rider-nav-documents',
        'rider-nav-inbox',
        'rider-nav-support',
      ]) {
        await expect(page.getByTestId(navId)).toBeVisible();
      }
      await assertNoHorizontalOverflow(page, 'rider home');

      // Jobs tab: no active job / no offers for an offline seeded rider.
      await page.getByTestId('rider-nav-jobs').click();
      await expect(page.getByTestId('rider-job-flow-page')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('rider-no-active-job')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('rider-offer-card')).toHaveCount(0);
      await assertNoHorizontalOverflow(page, 'rider jobs');

      // Earnings / ledger / payouts / penalties.
      await page.getByTestId('rider-nav-earnings').click();
      await expect(page.getByTestId('rider-earnings-page')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('rider-earnings-today')).toBeVisible();
      await expect(page.getByTestId('rider-earnings-week')).toBeVisible();
      await expect(page.getByTestId('rider-earnings-month')).toBeVisible();
      await expect(page.getByTestId('rider-earnings-balance')).toBeVisible();
      const penalties = page.getByTestId('rider-penalties-empty').or(page.getByTestId('rider-penalties-list'));
      await expect(penalties.first()).toBeVisible();
      const ledger = page.getByTestId('rider-ledger-empty').or(page.getByTestId('rider-ledger-list'));
      await expect(ledger.first()).toBeVisible();
      const payouts = page.getByTestId('rider-payouts-empty').or(page.getByTestId('rider-payouts-list'));
      await expect(payouts.first()).toBeVisible();
      await expect(page.getByTestId('rider-earnings-page')).not.toContainText(
        /Something went wrong|Failed to load/i,
      );
      await assertNoHorizontalOverflow(page, 'rider earnings');

      // Plan store + active seeded plan + invoices section.
      await page.getByTestId('rider-nav-plan').click();
      await expect(page.getByTestId('rider-plan-page')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('rider-current-plan')).toBeVisible();
      await expect(page.getByTestId('rider-current-plan')).toContainText(/E2E_WEEKLY|E2E Weekly/i);
      await expect(page.getByTestId('rider-plan-card').first()).toContainText(/E2E Weekly Plan/i);
      const invoices = page.getByTestId('rider-invoices-empty').or(page.getByTestId('rider-invoices-list'));
      await expect(invoices.first()).toBeVisible();
      await expect(page.getByTestId('rider-plan-page')).not.toContainText(/Something went wrong|Failed to load/i);
      await assertNoHorizontalOverflow(page, 'rider plan');

      // Documents + vehicle + profile checklist.
      await page.getByTestId('rider-nav-documents').click();
      await expect(page.getByTestId('rider-documents-page')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('rider-onboarding-status')).toBeVisible();
      await expect(page.getByTestId('rider-profile-form')).toBeVisible();
      await expect(page.getByTestId('rider-doc-item').first()).toBeVisible();
      expect(await page.getByTestId('rider-doc-item').count()).toBeGreaterThanOrEqual(4);
      await expect(page.getByTestId('rider-vehicle-item').first()).toBeVisible();
      await assertNoHorizontalOverflow(page, 'rider documents');

      // Inbox.
      await page.getByTestId('rider-nav-inbox').click();
      await expect(page.getByTestId('rider-inbox-page')).toBeVisible({ timeout: 20_000 });
      const inboxBody = page.getByTestId('rider-inbox-empty').or(page.getByTestId('rider-inbox-list'));
      await expect(inboxBody.first()).toBeVisible();
      await assertNoHorizontalOverflow(page, 'rider inbox');

      // Support page.
      await page.getByTestId('rider-nav-support').click();
      await expect(page.getByTestId('rider-support-page')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('rider-support-sos')).toBeVisible();
      await assertNoHorizontalOverflow(page, 'rider support');

      // Shift: selfie, go online, GPS foreground-only panel, pause/resume, SOS, device, offline.
      await page.getByTestId('rider-nav-shift').click();
      await expect(page.getByTestId('rider-shift-page')).toBeVisible({ timeout: 20_000 });
      const availability = page.getByTestId('rider-availability-panel');
      await expect(availability).toHaveAttribute('data-can-go-online', 'true', { timeout: 20_000 });
      await expect(page.getByTestId('rider-selfie-verified')).toContainText(/Selfie verified/i);
      // Selfie verification endpoint (dev fixture) accepts a fresh capture.
      await page.getByTestId('rider-selfie-start').click();
      await expect(
        page.getByTestId('rider-shift-notice').or(page.getByTestId('rider-shift-error')).first(),
      ).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('rider-shift-error')).toHaveCount(0);

      // Go online with geolocation.
      await page.getByTestId('rider-go-online').click();
      await expect(availability).toHaveAttribute('data-status', /ONLINE|IDLE/, { timeout: 20_000 });
      await expect(page.getByTestId('rider-availability-status')).toContainText(/Online/i);
      await expect(page.getByTestId('rider-heartbeat-status')).not.toHaveAttribute('data-heartbeat-stale', 'true');

      // GPS panel: honest foreground-only PWA disclosure + start/stop live GPS.
      const gps = page.getByTestId('rider-gps-status-panel');
      await expect(gps).toHaveAttribute('data-gps-foreground-only', 'true');
      await expect(gps).toHaveAttribute('data-gps-runtime', 'pwa');
      await expect(page.getByTestId('rider-gps-disclosure')).toContainText('foreground GPS only');
      await expect(page.getByTestId('rider-gps-pwa-limitation')).toContainText(
        'Background tracking is not available in the PWA',
      );
      await page.getByTestId('rider-gps-permission-check').click();
      await expect(page.getByTestId('rider-gps-permission-label')).toContainText(/granted|allowed/i, {
        timeout: 15_000,
      });
      await expect(page.getByTestId('rider-gps-start')).toBeEnabled({ timeout: 15_000 });
      const pingRequests: Array<Record<string, any>> = [];
      page.on('request', (req) => {
        if (req.method() === 'POST' && req.url().includes('/rider/location')) {
          try {
            pingRequests.push(req.postDataJSON() ?? {});
          } catch {
            pingRequests.push({});
          }
        }
      });
      await page.getByTestId('rider-gps-start').click();
      await expect(gps).toHaveAttribute('data-gps-tracker-status', 'tracking', { timeout: 15_000 });
      await expect(page.getByTestId('rider-gps-tracker-status')).toContainText(/Live GPS tracking/i);
      // The PWA GPS tracker must attempt a real location ping from the browser fix.
      await expect.poll(() => pingRequests.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
      expect(pingRequests[0]).toMatchObject({
        platform: 'pwa',
        accuracyM: 8,
        lat: expect.any(Number),
        lng: expect.any(Number),
      });
      expect(pingRequests[0].deviceId).toMatch(/^rider-pwa-/);
      expect(pingRequests[0].seq).toBeGreaterThanOrEqual(1);
      await page.getByTestId('rider-gps-stop').click();
      await expect(gps).toHaveAttribute('data-gps-tracker-status', /paused|stopped|idle/, { timeout: 15_000 });

      // Pause offers -> resume -> online -> offline.
      await page.getByTestId('rider-pause-offers').click();
      await expect(availability).toHaveAttribute('data-status', 'PAUSED', { timeout: 15_000 });
      await expect(page.getByTestId('rider-availability-status')).toContainText(/Paused/i);
      await page.getByTestId('rider-go-online').click();
      await expect(availability).toHaveAttribute('data-status', /ONLINE|IDLE/, { timeout: 15_000 });

      // SOS + device registration real dev endpoints.
      await page.getByTestId('rider-sos-button').click();
      await expect(
        page.getByTestId('rider-shift-notice').or(page.getByTestId('rider-shift-error')).first(),
      ).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('rider-shift-notice')).toContainText(/SOS alert raised/i, {
        timeout: 20_000,
      });
      await page.getByTestId('rider-register-device').click();
      await expect(page.getByTestId('rider-shift-notice')).toContainText(/registered|Device/i, {
        timeout: 20_000,
      });
      await expect(page.getByTestId('rider-shift-error')).toHaveCount(0);

      await page.getByTestId('rider-go-offline').click();
      await expect(availability).toHaveAttribute('data-status', 'OFFLINE', { timeout: 15_000 });
      await assertNoHorizontalOverflow(page, 'rider shift');

      // Logout returns to the phone OTP auth screen and clears the session token.
      await page.getByTestId('rider-logout').click();
      await expect(page.getByTestId('rider-auth-screen')).toBeVisible({ timeout: 20_000 });
      const storedToken = await page.evaluate(() => localStorage.getItem('wh-rider-access-token'));
      expect(storedToken ?? '').toBe('');
      assertNoPageErrors(monitor);
    } finally {
      if (token) await apiRiderOffline(request, token).catch(() => undefined);
    }
  });

  test('admin/ops (desktop): live ops board, rider directory, rider plans, payouts, observability + mobile ops overflow check', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const monitor = attachErrorMonitor(page, 'admin-ops');
    await loginStaffViaUi(page, ADMIN_CREDENTIALS.email, ADMIN_CREDENTIALS.password);
    await expect(page).toHaveURL(/\/admin\//);

    // Live ops board.
    await page.goto('/admin/delivery/ops', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Delivery live ops/i })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('ops-summary')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('ops-riders-board')).toBeVisible();
    await expect(page.getByTestId('ops-zone-heatmap')).toBeVisible();
    await expect(page.getByTestId('ops-zone-zone_blr_pilot')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('ops-job-list')).toBeVisible();
    await expect(page.getByTestId('ops-generated-at')).toBeVisible();
    await page.getByTestId('ops-refresh').click();
    await expect(page.getByTestId('ops-generated-at')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'admin live ops desktop');

    // Rider directory: seeded riders visible + detail opens (read-only).
    await page.goto('/admin/riders', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Rider directory/i })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('riders-list')).toBeVisible({ timeout: 20_000 });
    const seededRider = page.getByTestId(`rider-row-${RIDERS.bengaluru.riderId}`);
    await expect(seededRider).toBeVisible({ timeout: 20_000 });
    await expect(seededRider).toContainText('E2E Realtime Rider One');
    await seededRider.getByRole('button', { name: /View rider E2E Realtime Rider One/i }).click();
    const riderDetail = page.getByTestId('rider-detail');
    await expect(riderDetail).toBeVisible({ timeout: 20_000 });
    await expect(riderDetail).toContainText('E2E Realtime Rider One');
    await expect(riderDetail).toContainText('KYC approved');
    await expect(page.getByTestId('rider-kyc-form')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'admin riders');

    // Rider plans list: seeded weekly plan visible; refresh (no mutation).
    await page.goto('/admin/rider-plans', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Rider plans/i })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('plans-list')).toBeVisible({ timeout: 20_000 });
    const planRow = page.getByTestId('plan-row-plan_e2e_realtime_weekly');
    await expect(planRow).toBeVisible({ timeout: 20_000 });
    await expect(planRow).toContainText('E2E Weekly Plan');
    await expect(planRow).toContainText('E2E_WEEKLY');
    await page.getByTestId('plans-refresh').click();
    await expect(planRow).toBeVisible();
    await assertNoHorizontalOverflow(page, 'admin rider plans');

    // Payout batches + reconciliation (empty dev ledger is honest; page must load).
    await page.goto('/admin/rider-payouts', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Rider payouts/i })).toBeVisible({ timeout: 30_000 });
    const payoutBatchesOrEmpty = page
      .getByTestId('payouts-list')
      .or(page.getByText('No payout batches yet.', { exact: false }));
    await expect(payoutBatchesOrEmpty.first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('payouts-reconciliation')).toBeVisible();
    const reconBodyOrEmpty = page
      .getByTestId('payouts-recon-list')
      .or(page.getByText('No batches available to reconcile yet.', { exact: false }));
    await expect(reconBodyOrEmpty.first()).toBeVisible();
    await page.getByTestId('payouts-refresh').click();
    await expect(page.getByTestId('payouts-reconciliation')).toBeVisible();
    await expect(page.getByTestId('payouts-reconciliation')).not.toContainText(/Something went wrong|Failed to load/i);
    await assertNoHorizontalOverflow(page, 'admin payouts');

    // Observability dashboard.
    await page.goto('/admin/delivery/observability', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Delivery observability/i })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('obs-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('obs-overall-status')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('obs-slos')).toBeVisible();
    await expect(page.getByTestId('obs-alerts')).toBeVisible();
    await expect(page.getByTestId('obs-runbooks')).toBeVisible();
    await expect(page.getByTestId('obs-traces')).toBeVisible();
    await expect(page.getByTestId('obs-error')).toHaveCount(0);
    await page.getByTestId('obs-refresh').click();
    await expect(page.getByTestId('obs-overall-status')).toBeVisible({ timeout: 25_000 });
    await assertNoHorizontalOverflow(page, 'admin observability');

    // Mobile admin ops: no horizontal overflow, heading visible.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/admin/delivery/ops', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Delivery live ops/i })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('ops-riders-board')).toBeVisible({ timeout: 20_000 });
    await assertNoHorizontalOverflow(page, 'admin live ops mobile');
    assertNoPageErrors(monitor);
  });
});
