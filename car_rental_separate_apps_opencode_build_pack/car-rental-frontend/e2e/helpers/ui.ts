import { expect, type Page } from '@playwright/test';
import { COMPANY_ID, CREDENTIALS, type Role } from '../helpers';

async function waitForSession(page: Page, key: string, expectedPath: RegExp) {
  await page.waitForURL(expectedPath, { timeout: 20_000 });
  await page.waitForFunction(
    ([storageKey]) => Boolean(sessionStorage.getItem(storageKey) || localStorage.getItem(storageKey)),
    [key],
    { timeout: 12_000 },
  );
  // Let the auth store hydrate and finish its first refresh before the test
  // navigates again. Navigating mid-refresh can otherwise rotate the token
  // and intermittently land the next page back on the sign-in screen.
  await page.locator('main').waitFor({ state: 'visible', timeout: 12_000 }).catch(() => {});
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(900);
}

export async function staffLogin(page: Page, role: Exclude<Role, 'customer'>) {
  const creds = CREDENTIALS[role];
  const expected =
    role === 'platform'
      ? /\/superadmin\/dashboard/
      : role === 'billing'
        ? /\/superadmin\/payouts-settlements/
        : role === 'driver'
          ? /\/driver\/duty/
          : role === 'vendor'
            ? /\/vendor\/dashboard/
            : role === 'partner'
            ? /\/partner\/dashboard/
            : role === 'support'
              ? /\/support\/workspace/
              : role === 'sales'
                ? /\/sales\/dashboard/
                : /\/admin\/dashboard/;
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.goto('/login');
    // Hydration can swap the form node mid-fill; retry the fill with a short
    // timeout instead of burning the whole test timeout on a detached node.
    const fillWithRetry = async (selector: string, value: string) => {
      for (let i = 0; i < 3; i += 1) {
        try {
          await page.locator(selector).fill(value, { timeout: 8_000 });
          return;
        } catch {
          await page.waitForTimeout(500);
        }
      }
      await page.locator(selector).fill(value, { timeout: 15_000 });
    };
    await fillWithRetry('#email', creds.email);
    await fillWithRetry('#password', creds.password);
    await page.getByRole('button', { name: /sign in/i }).click();
    try {
      // Multi-workspace identities whose password matches several tenants land
      // on the "Choose a business" picker; select the demo tenant these suites
      // use. Poll briefly so direct logins don't burn the full timeout.
      const picker = page.getByRole('heading', { name: 'Choose a business' });
      for (let polled = 0; polled < 6; polled += 1) {
        if (await picker.isVisible().catch(() => false)) {
          await page.locator('button', { hasText: COMPANY_ID }).first().click();
          await page.getByRole('button', { name: 'Continue to workspace' }).click();
          break;
        }
        if (!page.url().includes('/login')) break;
        await page.waitForTimeout(500);
      }
      await waitForSession(page, 'wh-staff-user', expected);
      await expect(page.locator('body')).not.toContainText('Invalid credentials');
      return;
    } catch (error) {
      lastError = error;
      const body = await page.locator('body').innerText().catch(() => '');
      if (/Too Many Requests|ThrottlerException/i.test(body)) {
        await page.waitForTimeout(6_000);
        continue;
      }
      await page.waitForTimeout(1_000);
    }
  }
  throw lastError;
}

/**
 * Navigate to an authenticated staff page and recover once if the lazy auth
 * hydrate races with the route change and briefly lands on /login.
 */
export async function staffGoto(page: Page, role: Exclude<Role, 'customer'>, path: string) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    const outcome = await Promise.race([
      page.locator('main').waitFor({ state: 'visible', timeout: 15_000 }).then(() => 'main').catch(() => null),
      page.locator('#email').waitFor({ state: 'visible', timeout: 15_000 }).then(() => 'login').catch(() => null),
    ]);
    if (outcome === 'main') return;
    if (outcome === 'login') {
      await staffLogin(page, role);
      await page.waitForTimeout(1_500);
      continue;
    }
  }
  await page.goto(path, { waitUntil: 'domcontentloaded' });
}

export async function customerLogin(page: Page) {
  const creds = CREDENTIALS.customer;
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.goto('/customer/login');
    await page.getByRole('button', { name: /email address/i }).click();
    await page.locator('#portal-email').fill(creds.email);
    await page.locator('#portal-password').fill(creds.password);
    await page.getByRole('button', { name: /sign in to customer portal/i }).click();
    try {
      // Current storage contract: login persists wh-customer-identity (+ wh-portal);
      // the legacy wh-customer-session key is only removed on logout.
      await waitForSession(page, 'wh-customer-identity', /\/customer\/dashboard/);
      return;
    } catch (error) {
      lastError = error;
      const body = await page.locator('body').innerText().catch(() => '');
      if (/Too Many Requests|ThrottlerException/i.test(body)) {
        await page.waitForTimeout(6_000);
        continue;
      }
      await page.waitForTimeout(1_000);
    }
  }
  throw lastError;
}

export async function expectNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${label} horizontal overflow`).toBeLessThanOrEqual(1);
}

export async function expectNoBrokenImages(page: Page, label: string) {
  const broken = await page.evaluate(() =>
    [...document.querySelectorAll('img')]
      .filter((img) => img.complete && img.naturalWidth === 0)
      .map((img) => img.getAttribute('src')),
  );
  expect(broken, `${label} broken images`).toHaveLength(0);
}
