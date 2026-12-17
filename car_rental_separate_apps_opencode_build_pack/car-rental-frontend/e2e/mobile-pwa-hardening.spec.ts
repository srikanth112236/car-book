import { test, expect, type APIRequestContext } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 300_000 });
test.use({ viewport: { width: 390, height: 844 } });

const SHOT_DIR = path.resolve(process.cwd(), 'test-results', 'mobile-pwa');

function listOf(body: any): any[] {
  return Array.isArray(body) ? body : body?.data ?? [];
}

async function deleteTenantAndVerify(
  request: APIRequestContext,
  platformToken: string,
  tenantId: string,
  companyId: string,
) {
  const report: any = { tenantId, companyId, deleted: false, removedFromList: false, checkedAt: null };
  if (!tenantId) return report;
  const del = await apiDelete(request, platformToken, `/superadmin/tenants/${tenantId}`).catch(() => ({ status: 0 }));
  report.deleteStatus = (del as any).status;
  report.deleted = (del as any).status === 200;
  await new Promise((resolve) => setTimeout(resolve, 300));
  const listRes = await apiGet(request, platformToken, '/superadmin/tenants').catch(() => ({ body: [] }));
  const rows = listOf(listRes.body);
  report.removedFromList = !rows.some(
    (row: any) => String(row._id) === tenantId || String(row.companyId) === companyId,
  );
  report.checkedAt = new Date().toISOString();
  return report;
}

test.describe('Phase 11 — mobile/PWA hardening', () => {
  test('service worker build is versioned, admin shell exposes install/offline/update affordances and mobile navigation renders online/offline', async ({
    page,
    request,
    context,
  }) => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    page.setDefaultTimeout(20_000);
    const shot = async (name: string) => {
      await page.screenshot({ path: path.join(SHOT_DIR, name), fullPage: false }).catch(() => undefined);
    };

    // ---------- PWA build artifacts ----------
    const swRes = await request.get('/sw.js');
    expect(swRes.status()).toBe(200);
    const swText = await swRes.text();
    const cacheMatch = swText.match(/const CACHE = 'wh-shell-(\d{10,})';/);
    expect(cacheMatch, 'service worker cache is versioned per build').toBeTruthy();
    expect(swText).not.toContain("wh-shell-v6");
    expect(swText).toContain('Promise.allSettled');
    expect(swText).toContain('WH_SKIP_WAITING');
    expect(swText).toContain('WH_SYNC_INSPECTIONS');
    expect(swText).not.toMatch(/caches\.match[^\n]*\/api\//);

    const assetsRes = await request.get('/sw-assets.json');
    expect(assetsRes.status()).toBe(200);
    const assets: string[] = await assetsRes.json();
    expect(Array.isArray(assets)).toBe(true);
    expect(assets).toEqual(
      expect.arrayContaining(['/index.html', '/offline.html', '/manifest.webmanifest', '/favicon.svg']),
    );
    expect(assets.some((asset) => /^\/assets\/index-.*\.js$/.test(asset))).toBe(true);

    for (const manifestPath of [
      '/manifest.webmanifest',
      '/manifest-customer.webmanifest',
      '/manifest-driver.webmanifest',
    ]) {
      const res = await request.get(manifestPath);
      expect(res.status(), manifestPath).toBe(200);
      const manifest = await res.json();
      expect(manifest.display, manifestPath).toBe('standalone');
      expect(Array.isArray(manifest.icons) && manifest.icons.length > 0, manifestPath).toBe(true);
    }

    // ---------- Temporary workspace ----------
    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const businessName = `P11 Mobile PWA Rentals ${suffix}`;
    const adminEmail = `e2e.p11.pwa.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    let tenantId = '';
    let companyId = '';
    let cleanupReport: any = null;

    try {
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName,
        adminEmail,
        adminName: 'P11 PWA Owner',
        adminPhone: '9876543210',
        adminPassword,
        planCode: 'starter_single',
      });
      expect(created.status, JSON.stringify(created.body).slice(0, 600)).toBe(201);
      const tenant = created.body?.tenant || {};
      tenantId = String(tenant._id || '');
      companyId = String(tenant.companyId || created.body?.adminUser?.companyId || '');
      expect(tenantId && companyId).toBeTruthy();
      expect(
        (
          await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/activate-subscription`, {
            days: 7,
          })
        ).status,
      ).toBe(200);
      const ownerLogin = await apiPost(request, undefined, '/auth/login', {
        email: adminEmail,
        password: adminPassword,
      });
      expect(ownerLogin.status, JSON.stringify(ownerLogin.body).slice(0, 300)).toBe(200);
      const ownerToken = String(ownerLogin.body?.accessToken || '');
      await apiPost(request, ownerToken, '/onboarding/splash-seen', {});
      const complete = await apiPost(request, ownerToken, '/onboarding/complete', {
        business: { companyName: businessName, city: 'Hyderabad', state: 'Telangana' },
        branch: { name: 'Mobile PWA Hub', code: 'MPW-01', city: 'Hyderabad' },
        enabledAssetClasses: ['car'],
        rentalModels: ['selfDrive'],
        offerings: [
          {
            rentalModel: 'selfDrive',
            enabled: true,
            assetClasses: ['car'],
            tripTypes: ['daily'],
            defaults: { rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 0, driverIncluded: false },
          },
        ],
      });
      expect(complete.status, JSON.stringify(complete.body).slice(0, 500)).toBeLessThan(300);

      // ---------- Mobile admin shell ----------
      await page.goto('/login', { waitUntil: 'domcontentloaded' });
      await page.locator('#email').fill(adminEmail);
      await page.locator('#password').fill(adminPassword);
      await page.getByRole('button', { name: /sign in/i }).click();
      await page.waitForURL(/\/admin\/dashboard/, { timeout: 30_000 });
      await expect(page.locator('main')).toBeVisible();
      await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');

      // Service worker registers and controls the app shell.
      const swState = await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        return {
          active: Boolean(registration.active),
          scope: registration.scope,
        };
      });
      expect(swState.active).toBe(true);
      expect(swState.scope).toMatch(/\/$/);

      // Install affordance for the admin PWA.
      await page.evaluate(() => {
        const event: any = new Event('beforeinstallprompt', { cancelable: true });
        event.prompt = () => {
          (window as any).__adminInstallPrompt = true;
          return Promise.resolve();
        };
        window.dispatchEvent(event);
      });
      const adminInstall = page.getByTestId('admin-install-app');
      await expect(adminInstall).toBeVisible();
      await adminInstall.click();
      expect(await page.evaluate(() => (window as any).__adminInstallPrompt)).toBe(true);
      await expect(adminInstall).toHaveCount(0);

      // Update-available affordance talks to the waiting service worker.
      await page.evaluate(() => {
        const waiting = {
          postMessage: (message: any) => {
            (window as any).__swSkipMessage = message?.type;
          },
        };
        window.dispatchEvent(
          new CustomEvent('wh:sw-update', { detail: { registration: { waiting } } }),
        );
      });
      await expect(page.getByText('A new version of WheelHouse is available.')).toBeVisible();
      await page.getByRole('button', { name: 'Update now' }).click();
      expect(await page.evaluate(() => (window as any).__swSkipMessage)).toBe('WH_SKIP_WAITING');
      await expect(page.getByText('A new version of WheelHouse is available.')).toHaveCount(0);

      // Mobile navigation drawer works at phone width.
      const overflowBefore = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflowBefore).toBeLessThanOrEqual(2);
      await page.getByRole('button', { name: 'Open navigation' }).click();
      const mobileNav = page.locator('[aria-label="Mobile Navigation"]');
      await expect(mobileNav).toBeVisible();
      await mobileNav.getByRole('button', { name: /^Bookings/ }).click();
      const bookingsLink = mobileNav.getByRole('link', { name: 'All bookings' });
      await bookingsLink.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await bookingsLink.click({ timeout: 10_000 }).catch(async () => {
        // Some mobile browsers report transformed drawer items outside the
        // viewport even when painted; trigger the same in-app navigation.
        await bookingsLink.evaluate((el) => (el as HTMLElement).click());
      });
      await expect(page).toHaveURL(/\/admin\/bookings$/);
      await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
      const overflowBookings = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflowBookings).toBeLessThanOrEqual(2);

      // Offline indicator + cached shell reload.
      await context.setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await expect(page.getByTestId('admin-offline-badge')).toBeVisible();
      await expect(page.getByTestId('admin-offline-badge')).toContainText(/Offline/i);
      await shot('02-admin-mobile-offline.png');

      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.locator('#root')).toBeAttached({ timeout: 20_000 });
      await expect(page.locator('body')).not.toHaveText(/^\s*Offline\s*$/, { timeout: 20_000 });
      await expect(page.getByTestId('admin-offline-badge')).toBeVisible({ timeout: 20_000 });

      await context.setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(page.getByTestId('admin-offline-badge')).toHaveCount(0);
    } finally {
      if (tenantId) {
        cleanupReport = await deleteTenantAndVerify(request, platform.token, tenantId, companyId);
        try {
          fs.mkdirSync(SHOT_DIR, { recursive: true });
          fs.writeFileSync(
            path.join(SHOT_DIR, 'mobile-pwa-cleanup.json'),
            JSON.stringify(cleanupReport, null, 2),
          );
        } catch {
          /* evidence best-effort */
        }
      }
    }

    expect(cleanupReport, 'cleanup ran').toBeTruthy();
    expect(cleanupReport.deleted, 'temp tenant deleted').toBe(true);
    expect(cleanupReport.removedFromList, 'temp tenant gone from platform list').toBe(true);
  });
});
