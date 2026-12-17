import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { apiDelete, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 300_000 });

const SHOT_DIR = path.resolve(process.cwd(), 'test-results', 'demo-phase5');

type TempTenant = {
  tenantId: string;
  companyId: string;
  slug: string;
  name: string;
  customerName: string;
  customerEmail: string;
};

async function provisionTenantWithCustomer(
  request: APIRequestContext,
  platformToken: string,
  input: {
    suffix: string;
    tag: string;
    customerName: string;
    customerEmail: string;
    customerPassword: string;
    phone: string;
  },
): Promise<TempTenant> {
  const name = `P5 Login ${input.tag} ${input.suffix}`;
  const adminEmail = `e2e.p5login.${input.tag.toLowerCase()}.${input.suffix}@example.com`;
  const adminPassword = 'VedaOwner#2026!';
  const created = await apiPost(request, platformToken, '/superadmin/tenants', {
    name,
    adminEmail,
    adminName: `P5 ${input.tag} Owner`,
    adminPhone: '9876543210',
    adminPassword,
    planCode: 'starter_single',
  });
  expect(created.status, JSON.stringify(created.body).slice(0, 600)).toBe(201);
  const tenant = created.body?.tenant || {};
  const tenantId = String(tenant._id || '');
  const companyId = String(tenant.companyId || created.body?.adminUser?.companyId || '');
  const slug = String(tenant.slug || '');
  expect(tenantId, 'tenant id').toBeTruthy();
  expect(companyId, 'tenant companyId').toBeTruthy();
  expect(slug, 'tenant slug').toBeTruthy();
  const activated = await apiPatch(request, platformToken, `/superadmin/tenants/${tenantId}/activate-subscription`, {
    days: 7,
  });
  expect(activated.status).toBe(200);

  const login = await apiPost(request, undefined, '/auth/login', { email: adminEmail, password: adminPassword });
  expect(login.status, JSON.stringify(login.body).slice(0, 400)).toBe(200);
  const token = String(login.body?.accessToken || '');
  const complete = await apiPost(request, token, '/onboarding/complete', {
    business: { companyName: name, city: 'Hyderabad', state: 'Telangana' },
    branch: { name: `${input.tag} Hub`, code: `${input.tag.toUpperCase()}-01`, city: 'Hyderabad' },
    enabledAssetClasses: ['car'],
    rentalModels: ['selfDrive'],
  });
  expect(complete.status, JSON.stringify(complete.body).slice(0, 500)).toBeLessThan(300);

  const custRes = await apiPost(request, token, '/customers', {
    name: input.customerName,
    phone: input.phone,
    email: input.customerEmail,
  });
  expect(custRes.status, JSON.stringify(custRes.body).slice(0, 400)).toBeLessThan(300);
  const inviteUrl = String(custRes.body?.portalInviteUrl || '');
  expect(inviteUrl).toContain('/accept-invite?token=');
  const invite = new URL(inviteUrl);
  expect(invite.searchParams.get('company'), 'invite link carries the tenant slug').toBe(slug);
  const accepted = await apiPost(request, undefined, '/auth/accept-invite', {
    token: String(invite.searchParams.get('token') || ''),
    newPassword: input.customerPassword,
  });
  expect(accepted.status, JSON.stringify(accepted.body).slice(0, 400)).toBe(200);

  return {
    tenantId,
    companyId,
    slug,
    name,
    customerName: input.customerName,
    customerEmail: input.customerEmail,
  };
}

async function submitPortalLogin(page: Page, email: string, password: string) {
  await page.getByRole('button', { name: /email address/i }).click();
  await page.locator('#portal-email').fill(email);
  await page.locator('#portal-password').fill(password);
  await page.getByRole('button', { name: /sign in to customer portal/i }).click();
}

async function closeWelcomeGuide(page: Page) {
  const guide = page.getByRole('dialog', { name: 'Welcome Guide' });
  const visible = await guide
    .waitFor({ state: 'visible', timeout: 4_000 })
    .then(() => true)
    .catch(() => false);
  if (!visible) return;
  await guide.getByRole('button', { name: 'Close dialog' }).click().catch(() => undefined);
  await guide.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined);
}

async function resetBrowserSession(page: Page) {
  await page.context().clearCookies();
  await page.evaluate(() => {
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {
      /* storage unavailable */
    }
  });
}

async function readIdentity(page: Page) {
  return page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('wh-customer-identity') || 'null');
    } catch {
      return null;
    }
  });
}

test.describe('Phase 5 — tenant-aware customer portal login', () => {
  test('shared email across tenants gets a verified workspace picker, workspace links sign in directly, and single-tenant customers never see the picker', async ({
    page,
    request,
  }) => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const shot = async (name: string) => {
      await page.screenshot({ path: path.join(SHOT_DIR, name), fullPage: true });
    };

    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const sharedEmail = `e2e.p5shared.${suffix}@example.com`;
    const sharedPassword = 'SharedCustomer#2026!';
    const uniqueEmail = `e2e.p5unique.${suffix}@example.com`;
    const uniquePassword = 'UniqueCustomer#2026!';
    const tenants: TempTenant[] = [];

    try {
      const alpha = await provisionTenantWithCustomer(request, platform.token, {
        suffix,
        tag: 'Alpha',
        customerName: 'Alpha Customer',
        customerEmail: sharedEmail,
        customerPassword: sharedPassword,
        phone: '9876501111',
      });
      tenants.push(alpha);
      const beta = await provisionTenantWithCustomer(request, platform.token, {
        suffix,
        tag: 'Beta',
        customerName: 'Beta Customer',
        customerEmail: sharedEmail,
        customerPassword: sharedPassword,
        phone: '9876502222',
      });
      tenants.push(beta);
      const betaUnique = await provisionTenantWithCustomer(request, platform.token, {
        suffix,
        tag: 'Gamma',
        customerName: 'Gamma Unique Customer',
        customerEmail: uniqueEmail,
        customerPassword: uniquePassword,
        phone: '9876503333',
      });
      tenants.push(betaUnique);

      // ---- 1. Wrong password must not reveal the workspace list ----
      await page.goto('/customer/login');
      await submitPortalLogin(page, sharedEmail, 'WrongPassword#2026!');
      await expect(page.getByRole('alert')).toContainText(/Invalid credentials|Too many failed attempts/i, {
        timeout: 15_000,
      });
      await expect(page.getByTestId('portal-workspace-picker')).toHaveCount(0);

      // ---- 2. Shared email + right password → typed workspace picker ----
      await page.locator('#portal-password').fill(sharedPassword);
      await page.getByRole('button', { name: /sign in to customer portal/i }).click();
      await expect(page.getByRole('heading', { name: 'Choose your workspace' })).toBeVisible({ timeout: 15_000 });
      const picker = page.getByTestId('portal-workspace-picker');
      await expect(picker).toBeVisible();
      const alphaOption = picker.getByRole('button', { name: new RegExp(alpha.name) });
      const betaOption = picker.getByRole('button', { name: new RegExp(beta.name) });
      await expect(alphaOption).toBeVisible();
      await expect(betaOption).toBeVisible();
      await expect(picker).not.toContainText(betaUnique.name);
      await expect(picker).not.toContainText('Gamma Unique Customer');
      // 2 workspace buttons + "use a different email" helper button.
      await expect(picker.getByRole('button')).toHaveCount(3);
      await shot('08-portal-workspace-picker.png');

      // Picking Beta signs the customer into Beta's workspace, not the first one.
      await betaOption.click();
      await page.waitForURL(/\/customer\/dashboard/, { timeout: 25_000 });
      await expect(page.locator('main')).toContainText('Beta Customer', { timeout: 20_000 });
      await expect(page.locator('main')).not.toContainText('Alpha Customer');
      const betaIdentity = await readIdentity(page);
      expect(betaIdentity?.companyId).toBe(beta.companyId);
      expect(betaIdentity?.user?.companyId).toBe(beta.companyId);
      await closeWelcomeGuide(page);

      // ---- 3. Workspace link (?company=slug) signs in directly to that tenant ----
      await resetBrowserSession(page);
      await page.goto(`/customer/login?company=${encodeURIComponent(alpha.slug)}`);
      await expect(page.getByTestId('portal-workspace-hint')).toContainText(alpha.slug);
      await submitPortalLogin(page, sharedEmail, sharedPassword);
      await page.waitForURL(/\/customer\/dashboard/, { timeout: 25_000 });
      await expect(page.locator('main')).toContainText('Alpha Customer', { timeout: 20_000 });
      await expect(page.locator('main')).not.toContainText('Beta Customer');
      const alphaIdentity = await readIdentity(page);
      expect(alphaIdentity?.companyId).toBe(alpha.companyId);
      await expect(page.getByTestId('portal-workspace-picker')).toHaveCount(0);
      await closeWelcomeGuide(page);
      await shot('09-portal-workspace-link-dashboard.png');

      // ---- 4. Customer belonging to a single tenant sails straight through ----
      await resetBrowserSession(page);
      await page.goto('/customer/login');
      await submitPortalLogin(page, uniqueEmail, uniquePassword);
      await page.waitForURL(/\/customer\/dashboard/, { timeout: 25_000 });
      await expect(page.locator('main')).toContainText('Gamma Unique Customer', { timeout: 20_000 });
      const gammaIdentity = await readIdentity(page);
      expect(gammaIdentity?.companyId).toBe(betaUnique.companyId);
      await expect(page.getByTestId('portal-workspace-picker')).toHaveCount(0);
      await closeWelcomeGuide(page);
    } finally {
      for (const tenant of tenants) {
        await apiDelete(request, platform.token, `/superadmin/tenants/${tenant.tenantId}`).catch(() => undefined);
      }
    }
  });
});
