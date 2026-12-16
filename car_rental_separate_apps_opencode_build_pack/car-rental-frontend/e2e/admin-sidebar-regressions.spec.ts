import { test, expect } from '@playwright/test';
import { apiGet, apiPatch, loginAs } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 180_000 });

test.describe('Admin sidebar live audit regressions', () => {
  test('pipeline board clips horizontal scrolling inside the page and has no console CSP warning', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/leads/pipeline');
    await expect(page.getByRole('heading', { name: 'Lead pipeline' })).toBeVisible();
    const metrics = await page.evaluate(() => {
      const board = document.querySelector('main .overflow-x-auto') as HTMLElement | null;
      if (!board) return null;
      const before = board.scrollLeft;
      board.scrollLeft = 500;
      return {
        innerWidth: window.innerWidth,
        docScrollWidth: document.documentElement.scrollWidth,
        boardClientWidth: board.clientWidth,
        boardScrollWidth: board.scrollWidth,
        boardScrollLeft: board.scrollLeft,
        before,
      };
    });
    expect(metrics).toBeTruthy();
    expect(metrics!.docScrollWidth).toBeLessThanOrEqual(metrics!.innerWidth + 1);
    expect(metrics!.boardScrollWidth).toBeGreaterThan(metrics!.boardClientWidth);
    expect(metrics!.boardScrollLeft).toBeGreaterThan(0);
    expect(consoleErrors.filter((line) => /frame-ancestors/i.test(line))).toEqual([]);
  });

  test('AI optimizer excludes relay parent journeys from single and batch dispatch proposals', async ({ page, request }) => {
    const owner = await loginAs(request, 'tenant');
    const bookings = await apiGet(request, owner.token, '/bookings?limit=100');
    const rows: any[] = bookings.body?.data ?? [];
    const relayParents = rows.filter(
      (b: any) => b.isRelay && ['Pending', 'Confirmed', 'Draft'].includes(String(b.status)),
    );
    expect(relayParents.length).toBeGreaterThan(0);

    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/ai-optimizer');
    await expect(page.getByRole('heading', { name: /AI Driver Shift & Route Optimizer/i })).toBeVisible();
    const text = await page.locator('main').innerText();
    for (const relay of relayParents) {
      expect(text, `relay parent ${relay.bookingNumber} must not be dispatched as a single journey`).not.toContain(
        String(relay.bookingNumber),
      );
    }
    const nonRelay = rows.find(
      (b: any) => !b.isRelay && ['Pending', 'Confirmed', 'Draft'].includes(String(b.status)),
    );
    expect(nonRelay).toBeTruthy();
    expect(text).toContain(String(nonRelay.bookingNumber));
  });

  test('offer Pause/Activate uses the accepted inactive status and keeps the control usable', async ({ page, request }) => {
    const owner = await loginAs(request, 'tenant');
    const listed = await apiGet(request, owner.token, '/offers?active=false');
    const offers: any[] = Array.isArray(listed.body) ? listed.body : listed.body?.data ?? [];
    const target = offers.find((offer: any) => offer.status === 'active');
    expect(target).toBeTruthy();
    const title = String(target.title);
    const id = String(target._id);

    try {
      await staffLogin(page, 'tenant');
      await staffGoto(page, 'tenant', '/admin/offers');
      await expect(page.getByRole('heading', { name: /Marketing Offers/i })).toBeVisible();
      const card = page
        .getByText(title, { exact: true })
        .locator('xpath=ancestor::section[1]');
      await expect(card).toBeVisible();
      const [pauseResponse] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().endsWith(`/offers/${id}`) &&
            res.request().method() === 'PATCH',
          { timeout: 15_000 },
        ),
        card.getByRole('button', { name: 'Pause', exact: true }).click(),
      ]);
      expect(pauseResponse.status()).toBe(200);
      expect((await pauseResponse.json()).status).toBe('inactive');
      await expect(card.getByRole('button', { name: 'Activate', exact: true })).toBeVisible();

      const [activateResponse] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().endsWith(`/offers/${id}`) &&
            res.request().method() === 'PATCH',
          { timeout: 15_000 },
        ),
        card.getByRole('button', { name: 'Activate', exact: true }).click(),
      ]);
      expect(activateResponse.status()).toBe(200);
      expect((await activateResponse.json()).status).toBe('active');
      await expect(card.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    } finally {
      await apiPatch(request, owner.token, `/offers/${id}`, { status: 'active' }).catch(() => undefined);
    }
  });

  test('saving messaging settings keeps masked secrets, webhook URL and verification', async ({ page, request }) => {
    const owner = await loginAs(request, 'tenant');
    const beforeRes = await apiGet(request, owner.token, '/messaging/settings');
    expect(beforeRes.status).toBe(200);
    const before = beforeRes.body;

    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/messaging');
    await expect(page.getByRole('heading', { name: 'Messaging and delivery' })).toBeVisible();

    for (const [channel, buttonName] of [
      ['sms', 'Save SMS / DLT'],
      ['email', 'Save Email'],
    ] as const) {
      const [response] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/messaging/settings/${channel}`) &&
            res.request().method() === 'POST',
          { timeout: 15_000 },
        ),
        page.getByRole('button', { name: buttonName, exact: true }).click(),
      ]);
      expect(response.status(), await response.text()).toBe(201);
    }

    const afterRes = await apiGet(request, owner.token, '/messaging/settings');
    expect(afterRes.status).toBe(200);
    const after = afterRes.body;
    for (const channel of ['sms', 'email'] as const) {
      expect(after[channel].enabled).toBe(before[channel].enabled);
      expect(after[channel].webhookConfigured).toBe(before[channel].webhookConfigured);
      expect(after[channel].secrets).toEqual(before[channel].secrets);
      expect(after[channel].senderVerified).toBe(before[channel].senderVerified);
      expect(after[channel].provider).toBe(before[channel].provider);
      expect(after[channel].from).toBe(before[channel].from);
    }
  });

  test('plan and usage page renders the shared feature catalogue and live usage counts', async ({ page, request }) => {
    const owner = await loginAs(request, 'tenant');
    const ent = await apiGet(request, owner.token, '/saas/entitlements');
    expect(ent.status).toBe(200);
    expect(ent.body?.catalogue?.features?.length).toBeGreaterThanOrEqual(17);
    const usedBranches = Number(ent.body?.usage?.branch ?? 0);
    const branchLimit = Number(ent.body?.limits?.maxLocations ?? 0);
    expect(usedBranches).toBeGreaterThan(0);
    expect(branchLimit).toBeGreaterThan(0);

    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/entitlements');
    await expect(page.getByRole('heading', { name: 'Plan and usage' })).toBeVisible();
    const main = page.locator('main');
    await expect(main).toContainText('CRM, quotes and bookings');
    await expect(main).toContainText('Rewards programme');
    await expect(main).toContainText('Referral programme');
    await expect(main).toContainText(`${usedBranches.toLocaleString()} of ${branchLimit.toLocaleString()} used`);
  });
});
