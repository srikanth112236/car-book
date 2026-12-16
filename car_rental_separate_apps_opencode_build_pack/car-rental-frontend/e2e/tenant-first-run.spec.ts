import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 180_000 });

test.describe('Tenant first-run onboarding, setup splash and guided tours', () => {
  test('new tenant completes setup, sees the 10s splash, dashboard tour and per-page tours', async ({ page, request }) => {
    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const businessName = `Sunrise First Run Rentals ${suffix}`;
    const adminName = 'First Run Owner';
    const adminEmail = `e2e.firstrun.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    const inviteeEmail = `priya.${suffix}@sunrise.test`;
    let tenantId = '';

    try {
      // 1. Provision a brand-new workspace and make it an active paid workspace
      //    so the completed onboarding is allowed into the dashboard.
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName,
        adminEmail,
        adminName,
        adminPhone: '9876543210',
        adminPassword,
        planCode: 'starter_single',
      });
      expect(created.status, JSON.stringify(created.body).slice(0, 600)).toBe(201);
      tenantId = String(created.body?.tenant?._id || '');
      expect(tenantId).toBeTruthy();

      const activated = await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/activate-subscription`, {
        days: 7,
      });
      expect(activated.status, JSON.stringify(activated.body).slice(0, 400)).toBe(200);

      // Tours are opt-in inside browser automation; the init script enables
      // them for this suite only.
      await page.addInitScript(() => {
        try {
          sessionStorage.setItem('__e2e_tours__', '1');
        } catch {
          /* ignore */
        }
      });

      // 2. First login must land on the full-screen onboarding wizard.
      await page.goto('/login');
      await page.locator('#email').fill(adminEmail);
      await page.locator('#password').fill(adminPassword);
      await page.getByRole('button', { name: /sign in/i }).click();
      await page.waitForURL(/\/admin\/get-started/, { timeout: 25_000 });
      await expect(page.getByRole('heading', { name: 'Your business' })).toBeVisible({ timeout: 15_000 });

      // Step 1 — Business & primary hub
      await page.locator('#ob-company').fill(businessName);
      await page.locator('#ob-phone').fill('+91 98765 43210');
      await page.locator('#ob-email').fill(`hello.${suffix}@sunrise.test`);
      await page.locator('#ob-website').fill('https://sunrise.test');
      await page.locator('#ob-gstin').fill('36AAAAA0000A1Z5');
      await page.locator('#ob-address').fill('12 Main Road, Hitech City');
      await page.locator('#ob-city').fill('Hyderabad');
      await page.locator('#ob-state').fill('Telangana');
      await page.locator('#ob-pin').fill('500032');
      await page.locator('#ob-branch-name').fill('First Run Hub');
      await page.locator('#ob-branch-code').fill('FR-01');
      await page.locator('#ob-branch-city').fill('Hyderabad');
      await page.locator('#ob-branch-phone').fill('+91 98765 43210');
      await page.locator('#ob-branch-address').fill('12 Main Road, Hitech City');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Your fleet' })).toBeVisible();

      // Step 2 — Fleet types + quick-add vehicle
      await page.getByRole('button', { name: /Add vehicle/ }).click();
      await page.locator('#veh-reg-0').fill('TS09FR1234');
      await page.locator('#veh-model-0').fill('Honda City');
      await page.locator('#veh-seats-0').fill('5');
      await page.locator('#veh-price-0').fill('2500');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'What you rent' })).toBeVisible();

      // Step 3 — Rental models
      await page.getByRole('button', { name: /Self-drive rentals/ }).click();
      await page.getByRole('button', { name: /Chauffeur-driven/ }).click();
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Rental packages' })).toBeVisible();

      // Step 4 — Packages are suggested automatically and remain editable
      await expect(page.locator('#pkg-name-0')).toHaveValue('Sedan 8H / 80KM');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Timings & costs' })).toBeVisible();

      // Step 5 — Timings and costs
      await page.locator('#ob-min-hours').fill('6');
      await page.locator('#ob-deposit').fill('3500');
      await page.locator('#ob-extra-km').fill('16');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Your team' })).toBeVisible();

      // Step 6 — Optional team invite
      await page.getByRole('button', { name: /Add team member/ }).click();
      await page.locator('#team-name-0').fill('Priya Sharma');
      await page.locator('#team-email-0').fill(inviteeEmail);
      await page.locator('#team-phone-0').fill('8888888888');
      await page.locator('#team-role-0').selectOption('branchManager');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Review & finish' })).toBeVisible();
      await expect(page.getByText('Everything look right?')).toBeVisible({ timeout: 10_000 });

      // Step 7 — Review summary then finish
      const reviewText = await page.locator('main').innerText();
      expect(reviewText).toContain(businessName);
      expect(reviewText).toContain('TS09FR1234');
      expect(reviewText).toContain('Sedan 8H / 80KM');
      expect(reviewText).toContain('Chauffeur-driven');
      expect(reviewText).toContain(inviteeEmail);
      await page.getByRole('button', { name: /Finish setup/ }).click();

      // Team invite credentials are shown before the splash.
      await expect(page.getByRole('dialog', { name: 'Team invitations created' })).toBeVisible({ timeout: 20_000 });
      const inviteDialog = page.getByRole('dialog', { name: 'Team invitations created' });
      await expect(inviteDialog).toContainText(inviteeEmail);
      await expect(inviteDialog).toContainText('Branch Manager');
      await inviteDialog.getByRole('button', { name: /Continue to dashboard/ }).click();

      // 3. The one-time setup animation appears with real milestones and can be skipped after 2s.
      const splash = page.getByTestId('workspace-setup-splash');
      await expect(splash).toBeVisible({ timeout: 15_000 });
      await expect(splash).toContainText(`Setting up ${businessName}`);
      await expect(splash).toContainText('Securing your workspace');
      const skipSplash = page.getByRole('button', { name: 'Skip animation' });
      await expect(skipSplash).toBeEnabled({ timeout: 8_000 });
      await skipSplash.click();

      // 4. Dashboard opens and its story tour auto-starts once.
      await page.waitForURL(/\/admin\/dashboard/, { timeout: 20_000 });
      await expect(page.locator('main')).toBeVisible();
      const tourOverlay = page.getByTestId('tour-overlay');
      await expect(tourOverlay).toBeVisible({ timeout: 15_000 });
      await expect(tourOverlay).toHaveAttribute('data-tour-id', 'dashboard');
      const tourDialog = page.getByRole('dialog', { name: /Guided tour: Your command centre/ });
      await expect(tourDialog).toContainText('Welcome to your operations overview');
      await tourDialog.getByRole('button', { name: /Next/ }).click();
      await expect(tourDialog).toContainText('Start with today at a glance');
      await tourDialog.getByRole('button', { name: /Next/ }).click();
      await expect(tourDialog).toContainText('Numbers that actually matter');
      await tourDialog.getByRole('button', { name: /Next/ }).click();
      await expect(tourDialog).toContainText('Everything else lives in the sidebar');
      await tourDialog.getByRole('button', { name: /Next/ }).click();
      await expect(tourDialog).toContainText('Stay in control from the header');
      await tourDialog.getByRole('button', { name: /Finish/ }).click();
      await expect(tourOverlay).toHaveCount(0);

      // 5. Verify the whole setup through APIs with the new owner's token.
      const ownerLogin = await apiPost(request, undefined, '/auth/login', { email: adminEmail, password: adminPassword });
      expect(ownerLogin.status, JSON.stringify(ownerLogin.body).slice(0, 400)).toBe(200);
      const ownerToken = String(ownerLogin.body?.accessToken || '');
      expect(ownerToken).toBeTruthy();

      const stateRes = await apiGet(request, ownerToken, '/onboarding/state');
      expect(stateRes.status).toBe(200);
      expect(stateRes.body?.completed).toBe(true);
      expect(stateRes.body?.splashSeen).toBe(true);
      expect(stateRes.body?.skipped).toBe(false);

      await expect.poll(async () => {
        const progress = await apiGet(request, ownerToken, '/tours/progress');
        return progress.body?.progress?.find((row: any) => row.tourId === 'dashboard')?.status;
      }, { timeout: 5_000 }).toBe('completed');

      const vehicleRes = await apiGet(request, ownerToken, '/vehicles?limit=10');
      const vehicleRows = Array.isArray(vehicleRes.body) ? vehicleRes.body : vehicleRes.body?.data ?? [];
      expect(vehicleRows.some((vehicle: any) => vehicle.registrationNumber === 'TS09FR1234')).toBe(true);

      const packagesRes = await apiGet(request, ownerToken, '/packages/all');
      const packageRows = Array.isArray(packagesRes.body) ? packagesRes.body : packagesRes.body?.data ?? [];
      expect(packageRows.some((pkg: any) => pkg.name === 'Sedan 8H / 80KM')).toBe(true);

      const settingsRes = await apiGet(request, ownerToken, '/settings');
      expect(settingsRes.body?.companyName).toBe(businessName);
      expect(settingsRes.body?.website).toBe('https://sunrise.test');
      expect(settingsRes.body?.city).toBe('Hyderabad');
      expect(settingsRes.body?.pincode).toBe('500032');
      expect(settingsRes.body?.rentalModels).toEqual(expect.arrayContaining(['selfDrive', 'chauffeur']));
      expect(settingsRes.body?.bookingRules?.minRentalHours).toBe(6);
      expect(settingsRes.body?.bookingRules?.securityDeposit).toBe(3500);
      expect(settingsRes.body?.paymentSettings?.acceptedPaymentMethods).toEqual(expect.arrayContaining(['Cash', 'UPI']));

      const usersRes = await apiGet(request, ownerToken, '/users?limit=50');
      const userRows = Array.isArray(usersRes.body) ? usersRes.body : usersRes.body?.data ?? [];
      expect(userRows.some((row: any) => String(row.email).toLowerCase() === inviteeEmail)).toBe(true);

      const branchesRes = await apiGet(request, ownerToken, '/branches');
      const branchRows = Array.isArray(branchesRes.body) ? branchesRes.body : branchesRes.body?.data ?? [];
      expect(branchRows.some((branch: any) => branch.name === 'First Run Hub' && branch.code === 'FR-01')).toBe(true);

      // 6. Reloading Dashboard does not replay the completed tour.
      await page.goto('/admin/dashboard');
      await expect(page.locator('main')).toBeVisible();
      await page.waitForTimeout(1_300);
      await expect(tourOverlay).toHaveCount(0);

      // 7. Complex pages auto-start their own tour once and skip is remembered.
      await page.goto('/admin/vehicles');
      await expect(page.locator('main')).toBeVisible();
      const vehiclesDialog = page.getByRole('dialog', { name: /Guided tour: Vehicles & fleet/ });
      await expect(vehiclesDialog).toBeVisible({ timeout: 15_000 });
      await expect(tourOverlay).toHaveAttribute('data-tour-id', 'vehicles');
      await vehiclesDialog.getByRole('button', { name: 'Skip tour' }).click();
      await expect(tourOverlay).toHaveCount(0);
      await expect.poll(async () => {
        const progress = await apiGet(request, ownerToken, '/tours/progress');
        return progress.body?.progress?.find((row: any) => row.tourId === 'vehicles')?.status;
      }, { timeout: 5_000 }).toBe('dismissed');

      await page.goto('/admin/vehicles');
      await expect(page.locator('main')).toBeVisible();
      await page.waitForTimeout(1_300);
      await expect(tourOverlay).toHaveCount(0);

      // 8. Help menu replays the page tour, and the global auto-start switch persists.
      await page.getByRole('button', { name: 'Help and tours' }).click();
      const helpDialog = page.getByRole('dialog', { name: 'Help and guided tours' });
      await expect(helpDialog).toBeVisible();
      await expect(helpDialog).toContainText('Vehicles & fleet');
      await helpDialog.getByRole('button', { name: 'Take the tour' }).click();
      await expect(tourOverlay).toBeVisible({ timeout: 8_000 });
      await expect(tourOverlay).toHaveAttribute('data-tour-id', 'vehicles');
      await page.getByRole('dialog', { name: /Guided tour: Vehicles & fleet/ }).getByRole('button', { name: 'Skip tour' }).click();
      await expect(tourOverlay).toHaveCount(0);

      await page.getByRole('button', { name: 'Help and tours' }).click();
      const helpDialog2 = page.getByRole('dialog', { name: 'Help and guided tours' });
      await expect(helpDialog2).toBeVisible();
      const autoToggle = helpDialog2.getByRole('checkbox');
      await expect(autoToggle).toBeChecked();
      await autoToggle.click();
      await expect.poll(async () => {
        const progress = await apiGet(request, ownerToken, '/tours/progress');
        return progress.body?.autoDisabled;
      }, { timeout: 5_000 }).toBe(true);
      await expect(autoToggle).not.toBeChecked();
      await autoToggle.click();
      await expect.poll(async () => {
        const progress = await apiGet(request, ownerToken, '/tours/progress');
        return progress.body?.autoDisabled;
      }, { timeout: 5_000 }).toBe(false);
      await page.keyboard.press('Escape');

      // 9. Everything entered in the wizard remains editable in Company Settings.
      await page.goto('/admin/settings');
      await expect(page.locator('#st-name')).toHaveValue(businessName);
      await expect(page.locator('#st-website')).toHaveValue('https://sunrise.test');
      await expect(page.locator('#st-city')).toHaveValue('Hyderabad');
      await expect(page.locator('#st-pincode')).toHaveValue('500032');
      await expect(page.getByRole('button', { name: /Chauffeur-driven/ })).toHaveAttribute('aria-pressed', 'true');
    } finally {
      if (tenantId) {
        const cleanupSession = await loginAs(request, 'platform');
        await apiDelete(request, cleanupSession.token, `/superadmin/tenants/${tenantId}`).catch(() => undefined);
      }
    }
  });

  test('skipping setup keeps a finish-setup banner and allows resuming the wizard', async ({ page, request }) => {
    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const adminEmail = `e2e.firstrun.skip.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    let tenantId = '';

    try {
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: `Skip Setup Rentals ${suffix}`,
        adminEmail,
        adminName: 'Skip Owner',
        adminPhone: '9876543210',
        adminPassword,
        planCode: 'starter_single',
      });
      expect(created.status, JSON.stringify(created.body).slice(0, 500)).toBe(201);
      tenantId = String(created.body?.tenant?._id || '');
      expect(tenantId).toBeTruthy();

      await page.goto('/login');
      await page.locator('#email').fill(adminEmail);
      await page.locator('#password').fill(adminPassword);
      await page.getByRole('button', { name: /sign in/i }).click();
      await page.waitForURL(/\/admin\/get-started/, { timeout: 25_000 });
      await expect(page.getByRole('heading', { name: 'Your business' })).toBeVisible({ timeout: 15_000 });

      await page.getByRole('button', { name: 'Skip for now' }).click();
      await page.waitForURL(/\/admin\/saas-billing/, { timeout: 20_000 });
      const banner = page.getByRole('region', { name: 'Finish workspace setup' });
      await expect(banner).toBeVisible({ timeout: 15_000 });
      await expect(banner).toContainText('Finish your workspace setup.');

      // The banner takes the owner back to the wizard with progress intact.
      await banner.getByRole('button', { name: /Finish setup/ }).click();
      await page.waitForURL(/\/admin\/get-started/, { timeout: 20_000 });
      await expect(page.getByRole('heading', { name: 'Your business' })).toBeVisible({ timeout: 15_000 });

      const login = await apiPost(request, undefined, '/auth/login', { email: adminEmail, password: adminPassword });
      const token = String(login.body?.accessToken || '');
      const state = await apiGet(request, token, '/onboarding/state');
      expect(state.body?.completed).toBe(false);
      expect(state.body?.skipped).toBe(true);
    } finally {
      if (tenantId) {
        const cleanupSession = await loginAs(request, 'platform');
        await apiDelete(request, cleanupSession.token, `/superadmin/tenants/${tenantId}`).catch(() => undefined);
      }
    }
  });
});
