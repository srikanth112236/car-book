import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } });

const NOW = new Date('2026-12-19T10:00:00.000Z');

function json(status: number, body: any) {
  return { status, contentType: 'application/json', body: JSON.stringify(body) };
}

function baseMe(overrides: Record<string, any> = {}) {
  return {
    riderId: 'rider_1',
    fullName: 'Asha Rider',
    phoneMasked: '98765**210',
    email: 'asha@example.test',
    city: 'Bengaluru',
    onboardingStatus: 'active',
    kycStatus: 'approved',
    availabilityStatus: 'OFFLINE',
    canGoOnline: true,
    blockingReasons: [],
    documentsVerified: true,
    shiftSelfieVerified: false,
    emergencyContactName: 'Ravi',
    emergencyContactPhoneMasked: '90******10',
    ...overrides,
  };
}

function baseSummary() {
  return {
    today: 450.5,
    week: 1250,
    month: 4200,
    completedJobs: 32,
    rating: 4.8,
    acceptanceRate: 92,
    completionRate: 97,
    planStatus: 'active',
    planCode: 'WEEKLY',
    nextRenewalAt: '2026-12-20T10:00:00.000Z',
    availableBalance: 850.5,
    lifetimeEarnings: 12500,
    lifetimePenalties: 150,
    totalPaidOut: 11000,
  };
}

function baseNotifications() {
  return [
    {
      notificationId: 'ntf_1',
      type: 'delivery.rider.document_expiring',
      title: 'Vehicle insurance expiring soon',
      body: 'Your vehicle insurance expires in 7 days.',
      createdAt: '2026-12-19T09:00:00.000Z',
      read: false,
    },
    {
      notificationId: 'ntf_2',
      type: 'delivery.rider.subscription_expiring',
      title: 'Plan expiring soon',
      body: 'Your WEEKLY plan expires in 1 day.',
      createdAt: '2026-12-19T08:00:00.000Z',
      read: false,
    },
  ];
}

test.describe('rider PWA auth + mobile screens (Chunk 5.10)', () => {
  test.use({ serviceWorkers: 'block' });

  test('phone OTP login opens the rider shell with rider manifest and mobile navigation', async ({ page }) => {
    const calls: Array<{ path: string; method: string; body?: any; key?: string }> = [];
    const me = baseMe();
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const method = request.method();
      const body = (() => {
        try {
          return request.postDataJSON() ?? {};
        } catch {
          return {};
        }
      })();
      calls.push({ path, method, body, key: request.headers()['idempotency-key'] });
      if (method === 'POST' && path.endsWith('/rider/auth/otp/request')) {
        expect(body).toMatchObject({ phone: '9876543210', channel: 'sms' });
        expect(body.deviceId).toMatch(/^rider-pwa-/);
        return route.fulfill(
          json(200, {
            requestId: 'rotp_e2e_1',
            expiresAt: '2026-12-19T10:05:00.000Z',
            channel: 'sms',
            resendAfterSec: 60,
          }),
        );
      }
      if (method === 'POST' && path.endsWith('/rider/auth/otp/verify')) {
        expect(body).toMatchObject({ phone: '9876543210', otp: '123456', otpRequestId: 'rotp_e2e_1' });
        expect(request.headers()['idempotency-key']).toMatch(/^rider-otp-verify-/);
        return route.fulfill(
          json(200, {
            accessToken: 'rider-e2e-token',
            refreshToken: 'rider-e2e-refresh',
            expiresIn: 900,
            riderId: 'rider_1',
            isNewRider: false,
            onboardingStatus: 'active',
          }),
        );
      }
      if (method === 'GET' && path.endsWith('/rider/me')) return route.fulfill(json(200, me));
      if (method === 'GET' && path.endsWith('/rider/earnings/summary')) return route.fulfill(json(200, baseSummary()));
      if (method === 'GET' && path.endsWith('/rider/notifications')) return route.fulfill(json(200, []));
      if (method === 'GET' && path.endsWith('/rider/offers')) return route.fulfill(json(200, []));
      if (method === 'GET' && path.endsWith('/rider/jobs/active')) {
        return route.fulfill(json(404, { code: 'NO_ACTIVE_JOB', message: 'No active delivery job' }));
      }
      return route.fulfill(json(200, {}));
    });

    await page.goto('/rider', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-auth-screen')).toBeVisible();
    await page.getByTestId('rider-phone-input').fill('9876543210');
    await page.getByTestId('rider-request-otp').click();
    await expect(page.getByTestId('rider-auth-notice')).toContainText('OTP sent on SMS');
    await page.getByTestId('rider-otp-input').fill('123456');
    await page.getByTestId('rider-verify-otp').click();

    await expect(page.getByTestId('rider-app-shell')).toBeVisible();
    await expect(page.getByTestId('rider-home-page')).toBeVisible();
    await expect(page.getByTestId('rider-home-today')).toContainText('₹450.50');
    await expect(page.getByTestId('rider-home-plan-status')).toContainText('WEEKLY');
    await expect(page.getByTestId('rider-home-plan-status')).toContainText('Active');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest-rider.webmanifest');

    const token = await page.evaluate(() => window.localStorage.getItem('wh-rider-access-token'));
    expect(token).toBe('rider-e2e-token');
    const refresh = await page.evaluate(() => window.localStorage.getItem('wh-rider-refresh-token'));
    expect(refresh).toBe('rider-e2e-refresh');

    for (const id of [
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
      await expect(page.getByTestId(id)).toBeVisible();
    }
    // Mobile viewport has no horizontal page overflow.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(2);
  });

  test('legacy vehicle without CBM is flagged and fixed through the idempotent PATCH route', async ({ page }) => {
    const calls: Array<{ path: string; method: string; body?: any; key?: string }> = [];
    let vehicles: any[] = [
      {
        vehicleId: 'veh_legacy',
        vehicleClass: '2W',
        registrationNumber: 'KA09LEG001',
        capacityKg: 25,
        status: 'active',
      },
    ];
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const method = request.method();
      const body = (() => {
        try {
          return request.postDataJSON() ?? {};
        } catch {
          return {};
        }
      })();
      calls.push({ path, method, body, key: request.headers()['idempotency-key'] });
      if (method === 'GET' && path.endsWith('/rider/me')) {
        return route.fulfill(
          json(
            200,
            baseMe({
              canGoOnline: false,
              blockingReasons: ['VEHICLE_CAPACITY_VOLUME_MISSING'],
              activeVehicleId: 'veh_legacy',
            }),
          ),
        );
      }
      if (method === 'GET' && path.endsWith('/rider/documents')) return route.fulfill(json(200, []));
      if (method === 'GET' && path.endsWith('/rider/vehicles')) return route.fulfill(json(200, vehicles));
      if (method === 'PATCH' && path.endsWith('/rider/vehicles/veh_legacy')) {
        const updated = { ...vehicles[0], capacityCbm: body.capacityCbm };
        vehicles = [updated];
        return route.fulfill(json(200, updated));
      }
      if (method === 'GET' && path.endsWith('/rider/earnings/summary')) {
        return route.fulfill(json(200, baseSummary()));
      }
      if (method === 'GET' && path.endsWith('/rider/notifications')) return route.fulfill(json(200, []));
      if (method === 'GET' && path.endsWith('/rider/offers')) return route.fulfill(json(200, []));
      if (method === 'GET' && path.endsWith('/rider/jobs/active')) {
        return route.fulfill(json(404, { code: 'NO_ACTIVE_JOB', message: 'No active delivery job' }));
      }
      return route.fulfill(json(200, {}));
    });

    await page.addInitScript(() => {
      window.localStorage.setItem('wh-rider-access-token', 'rider-legacy-token');
    });
    await page.goto('/rider/documents', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-vehicle-volume-missing')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rider-vehicle-item')).toContainText('volume not set');
    await expect(page.getByTestId('rider-vehicle-item')).toContainText('25 kg');

    await page.getByTestId('rider-vehicle-cbm-input-veh_legacy').fill('0');
    await page.getByTestId('rider-vehicle-cbm-save-veh_legacy').click();
    await expect(page.getByTestId('rider-documents-error')).toContainText(/greater than 0/i);
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);

    await page.getByTestId('rider-vehicle-cbm-input-veh_legacy').fill('0.35');
    await page.getByTestId('rider-vehicle-cbm-save-veh_legacy').click();
    await expect(page.getByTestId('rider-documents-notice')).toContainText(
      'Volume capacity saved for KA09LEG001.',
    );
    await expect(page.getByTestId('rider-vehicle-item')).toContainText('0.35 cbm');
    await expect(page.getByTestId('rider-vehicle-volume-missing')).toHaveCount(0);
    const patchCall = calls.find(
      (call) => call.method === 'PATCH' && call.path.endsWith('/rider/vehicles/veh_legacy'),
    );
    expect(patchCall?.body).toEqual({ capacityCbm: 0.35 });
    expect(patchCall?.key).toMatch(/^rider-vehicle-cbm-/);
  });

  test('mobile screens cover earnings/appeal, plan store, shift/selfie/SOS, documents, inbox and support', async ({
    page,
  }) => {
    const calls: Array<{ path: string; method: string; body?: any; key?: string }> = [];
    let me: any = baseMe();
    let currentSub: any = {
      subscriptionId: 'rsub_1',
      planCode: 'WEEKLY',
      planName: 'Weekly Saver',
      status: 'active',
      startsAt: '2026-12-13T10:00:00.000Z',
      endsAt: '2026-12-20T10:00:00.000Z',
      jobsUsed: 5,
      jobQuota: 50,
      fairUseRemaining: 45,
      fairUseExhausted: false,
    };
    let notifications = baseNotifications();
    let documents: any[] = [
      {
        documentId: 'doc_ins',
        type: 'insurance',
        status: 'approved',
        expiresAt: '2026-12-26T00:00:00.000Z',
        expiryState: 'expiring_soon',
        daysUntilExpiry: 7,
        numberMasked: '***1234',
        uploadedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    let vehicles: any[] = [
      {
        vehicleId: 'veh_1',
        vehicleClass: '2W',
        registrationNumber: 'KA01AB1234',
        capacityKg: 25,
        capacityCbm: 0.2,
        status: 'active',
      },
    ];
    let penalties: any[] = [
      {
        penaltyId: 'pen_1',
        riderId: 'rider_1',
        type: 'no_show',
        amount: 30,
        status: 'applied',
        reason: 'Customer reported rider no-show',
        createdAt: '2026-12-18T10:00:00.000Z',
      },
    ];
    let availability: any = {
      status: 'OFFLINE',
      acceptingJobs: false,
      stale: false,
      heartbeatAt: new Date(Date.now() - 5000).toISOString(),
      version: 1,
    };
    const plans = [
      {
        planId: 'plan_d',
        code: 'DAILY',
        name: 'Daily Saver',
        durationType: 'daily',
        durationHours: 24,
        price: 399,
        gstPct: 18,
        taxAmount: 71.82,
        totalPrice: 470.82,
        jobQuotaFairUse: 20,
        vehicleClasses: ['2W', '3W'],
        commissionRate: 12,
        autoRenewAllowed: false,
      },
      {
        planId: 'plan_w',
        code: 'WEEKLY',
        name: 'Weekly Saver',
        durationType: 'weekly',
        durationHours: 168,
        price: 1499,
        gstPct: 18,
        taxAmount: 269.82,
        totalPrice: 1768.82,
        jobQuotaFairUse: 50,
        vehicleClasses: ['2W', '3W'],
        commissionRate: 10,
        autoRenewAllowed: true,
      },
    ];
    const invoices = [
      {
        invoiceId: 'rinv_1',
        invoiceNumber: 'WH/RINV/2026-27/0001',
        amount: 1768.82,
        tax: 269.82,
        totalAmount: 1768.82,
        baseAmount: 1499,
        status: 'paid',
        issuedAt: '2026-12-13T10:00:00.000Z',
        planName: 'Weekly Saver',
        planCode: 'WEEKLY',
      },
    ];
    const ledger = [
      {
        entryId: 'rle_1',
        type: 'job_earning',
        direction: 'credit',
        amount: 96.4,
        balanceAfter: 850.5,
        createdAt: '2026-12-19T09:10:00.000Z',
        description: 'Delivery earning for DEL-1',
      },
      {
        entryId: 'rle_2',
        type: 'penalty',
        direction: 'debit',
        amount: -30,
        balanceAfter: 820.5,
        createdAt: '2026-12-18T10:30:00.000Z',
        description: 'Penalty (no_show)',
      },
    ];
    const payouts = [
      {
        payoutId: 'rpi_1',
        batchId: 'rpay_1',
        amount: 2500,
        status: 'pending',
        method: 'upi',
        createdAt: '2026-12-14T10:00:00.000Z',
        reference: 'dev_payout_abc123',
        devMode: true,
        disclosure: 'Dev payout adapter (no-op): no real bank/UPI transfer was initiated.',
      },
    ];

    const record = (route: any, path: string, method: string, body: any) => {
      calls.push({
        path,
        method,
        body,
        key: route.request().headers()['idempotency-key'],
      });
    };

    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const method = request.method();
      let body: any = {};
      try {
        body = request.postDataJSON() ?? {};
      } catch {
        body = {};
      }
      record(route, path, method, body);

      if (method === 'GET' && path.endsWith('/rider/me')) return route.fulfill(json(200, me));
      if (method === 'PATCH' && path.endsWith('/rider/me')) {
        me = {
          ...me,
          ...(body.fullName ? { fullName: body.fullName } : {}),
          ...(body.city ? { city: body.city } : {}),
          ...(body.email ? { email: body.email } : {}),
          ...(body.emergencyContact ? { emergencyContactName: body.emergencyContact.name, emergencyContactPhoneMasked: '90******10' } : {}),
        };
        return route.fulfill(json(200, me));
      }
      if (method === 'GET' && path.endsWith('/rider/earnings/summary')) return route.fulfill(json(200, baseSummary()));
      if (method === 'GET' && path.endsWith('/rider/ledger')) return route.fulfill(json(200, ledger));
      if (method === 'GET' && path.endsWith('/rider/payouts')) return route.fulfill(json(200, payouts));
      if (method === 'GET' && path.endsWith('/rider/penalties')) return route.fulfill(json(200, penalties));
      if (method === 'POST' && path.includes('/rider/penalties/pen_1/appeal')) {
        penalties = penalties.map((p) =>
          p.penaltyId === 'pen_1'
            ? { ...p, status: 'appealed', appealReason: body.reason, appealSubmittedAt: new Date().toISOString() }
            : p,
        );
        return route.fulfill(json(200, penalties[0]));
      }
      if (method === 'GET' && path.endsWith('/rider/subscription/plans')) return route.fulfill(json(200, plans));
      if (method === 'GET' && path.endsWith('/rider/subscription/current')) return route.fulfill(json(200, currentSub));
      if (method === 'GET' && path.endsWith('/rider/subscription/invoices')) return route.fulfill(json(200, invoices));
      if (method === 'POST' && path.endsWith('/rider/subscription/cancel')) {
        currentSub = { ...currentSub, status: 'cancelled_at_period_end', cancelAtPeriodEnd: true };
        return route.fulfill(json(200, currentSub));
      }
      if (method === 'POST' && path.includes('/rider/subscription/plans/') && path.endsWith('/purchase')) {
        currentSub = {
          subscriptionId: 'rsub_new',
          planCode: 'DAILY',
          planName: 'Daily Saver',
          status: 'scheduled',
          startsAt: '2026-12-19T10:00:00.000Z',
          endsAt: '2026-12-20T10:00:00.000Z',
          paymentStatus: 'pending',
          devMode: true,
          disclosure: 'Dev payment adapter (no-op): signed payment webhook activates the plan.',
        };
        return route.fulfill(json(201, currentSub));
      }
      if (method === 'GET' && path.endsWith('/rider/documents')) return route.fulfill(json(200, documents));
      if (method === 'POST' && path.endsWith('/rider/documents')) {
        const doc = {
          documentId: 'doc_new',
          type: body.type,
          status: 'pending',
          expiresAt: body.expiresAt,
          expiryState: 'valid',
          daysUntilExpiry: 20,
          numberMasked: '***9999',
          uploadedAt: new Date().toISOString(),
        };
        documents = [doc, ...documents];
        return route.fulfill(json(201, doc));
      }
      if (method === 'GET' && path.endsWith('/rider/vehicles')) return route.fulfill(json(200, vehicles));
      if (method === 'POST' && path.endsWith('/rider/vehicles')) {
        const vehicle = {
          vehicleId: 'veh_new',
          vehicleClass: body.vehicleClass,
          registrationNumber: body.registrationNumber,
          capacityKg: body.capacityKg,
          capacityCbm: body.capacityCbm,
          status: 'active',
        };
        vehicles = [...vehicles, vehicle];
        return route.fulfill(json(201, vehicle));
      }
      if (method === 'PATCH' && /\/rider\/vehicles\/[^/]+$/.test(path)) {
        const vehicleId = path.split('/').pop();
        const index = vehicles.findIndex((item) => item.vehicleId === vehicleId);
        if (index < 0) return route.fulfill(json(404, { code: 'VEHICLE_NOT_FOUND', message: 'Vehicle not found' }));
        const updated = { ...vehicles[index], ...body };
        vehicles = vehicles.map((item, itemIndex) => (itemIndex === index ? updated : item));
        return route.fulfill(json(200, updated));
      }
      if (method === 'GET' && path.endsWith('/rider/notifications')) return route.fulfill(json(200, notifications));
      if (method === 'POST' && path.endsWith('/rider/notifications/read-all')) {
        notifications = notifications.map((n) => ({ ...n, read: true }));
        return route.fulfill(json(200, { ok: true, status: 'read', message: '2 notification(s) marked read' }));
      }
      if (method === 'POST' && /\/rider\/notifications\/[^/]+\/read$/.test(path)) {
        const id = path.split('/').slice(-2)[0];
        notifications = notifications.map((n) => (n.notificationId === id ? { ...n, read: true } : n));
        return route.fulfill(json(200, { ok: true, id, status: 'read' }));
      }
      if (method === 'POST' && path.endsWith('/rider/availability/online')) {
        availability = {
          ...availability,
          status: 'ONLINE',
          acceptingJobs: true,
          heartbeatAt: new Date().toISOString(),
          version: 2,
        };
        me = { ...me, availabilityStatus: 'ONLINE', canGoOnline: true };
        return route.fulfill(json(200, availability));
      }
      if (method === 'POST' && path.endsWith('/rider/availability/pause')) {
        availability = { ...availability, status: 'PAUSED', acceptingJobs: false };
        return route.fulfill(json(200, availability));
      }
      if (method === 'POST' && path.endsWith('/rider/availability/offline')) {
        availability = { ...availability, status: 'OFFLINE', acceptingJobs: false };
        return route.fulfill(json(200, availability));
      }
      if (method === 'POST' && path.endsWith('/rider/shift/selfie-verify')) {
        if (body.challengeNonce === 'nonce_e2e') {
          me = { ...me, shiftSelfieVerified: true, shiftSelfieExpiresAt: '2026-12-19T18:00:00.000Z' };
          return route.fulfill(json(200, { verified: true }));
        }
        return route.fulfill(
          json(200, { verified: false, reasonCode: 'CHALLENGE_REQUIRED', challengeNonce: 'nonce_e2e' }),
        );
      }
      if (method === 'POST' && path.endsWith('/rider/sos')) {
        expect(body.geo).toMatchObject({ lat: expect.any(Number), lng: expect.any(Number) });
        return route.fulfill(json(201, { ok: true, id: 'sos_e2e_1', status: 'open', message: 'SOS raised' }));
      }
      if (method === 'POST' && path.endsWith('/rider/devices')) {
        return route.fulfill(json(201, { ok: true, id: 'rider-pwa-device', status: 'active', message: 'Device registered (pwa)' }));
      }
      if (method === 'GET' && path.endsWith('/rider/offers')) return route.fulfill(json(200, []));
      if (method === 'GET' && path.endsWith('/rider/jobs/active')) {
        return route.fulfill(json(404, { code: 'NO_ACTIVE_JOB', message: 'No active delivery job' }));
      }
      return route.fulfill(json(200, {}));
    });

    await page.addInitScript(() => {
      window.localStorage.setItem('wh-rider-access-token', 'rider-e2e-token');
      window.localStorage.setItem('wh-rider-refresh-token', 'rider-e2e-refresh');
    });
    await page.context().grantPermissions(['geolocation']);
    await page.context().setGeolocation({ latitude: 12.9716, longitude: 77.5946, accuracy: 8 });

    await page.goto('/rider', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-home-page')).toBeVisible();
    await expect(page.getByTestId('rider-home-unread')).toContainText('2 unread');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest-rider.webmanifest');

    // ---- Earnings + penalty appeal -----------------------------------------
    await page.getByTestId('rider-nav-earnings').click();
    await expect(page.getByTestId('rider-earnings-page')).toBeVisible();
    await expect(page.getByTestId('rider-earnings-today')).toContainText('₹450.50');
    await expect(page.getByTestId('rider-earnings-balance')).toContainText('₹850.50');
    await expect(page.getByTestId('rider-ledger-list')).toContainText('Job earning');
    await expect(page.getByTestId('rider-payouts-list')).toContainText('₹2500.00');
    await expect(page.getByTestId('rider-payouts-list')).toContainText('dev_payout_abc123');
    await expect(page.getByTestId('rider-penalty-pen_1')).toContainText('Applied');
    await page.getByTestId('rider-penalty-appeal-pen_1').click();
    await expect(page.getByTestId('rider-appeal-form')).toBeVisible();
    await page.getByTestId('rider-appeal-reason').fill('Customer changed the drop address after I reached pickup');
    await page.getByLabel('Appeal evidence references').fill('photo:1, chat:thread_1');
    await page.getByTestId('rider-appeal-submit').click();
    await expect(page.getByTestId('rider-earnings-notice')).toContainText('Appeal submitted');
    await expect(page.getByTestId('rider-penalty-pen_1')).toContainText('Appeal pending');
    const appealCall = calls.find((call) => call.path.includes('/penalties/pen_1/appeal'))!;
    expect(appealCall.key).toMatch(/^rider-penalty-appeal-/);
    expect(appealCall.body).toMatchObject({
      reason: 'Customer changed the drop address after I reached pickup',
      evidenceRefs: ['photo:1', 'chat:thread_1'],
    });

    // ---- Plan store + cancel + invoices ------------------------------------
    await page.getByTestId('rider-nav-plan').click();
    await expect(page.getByTestId('rider-plan-page')).toBeVisible();
    await expect(page.getByTestId('rider-current-plan')).toContainText('Weekly Saver');
    await expect(page.getByTestId('rider-plan-card')).toHaveCount(2);
    await expect(page.getByTestId('rider-invoices-list')).toContainText('WH/RINV/2026-27/0001');
    await page.getByTestId('rider-cancel-plan').click();
    await expect(page.getByTestId('rider-plan-notice')).toContainText('auto-renew');
    await page.getByTestId('rider-buy-DAILY').click();
    await expect(page.getByTestId('rider-plan-notice')).toContainText('Purchase order created');
    await expect(page.getByTestId('rider-plan-notice')).toContainText('signed payment webhook activates the plan');
    expect(calls.find((call) => call.path.includes('/subscription/cancel'))!.key).toMatch(/^rider-plan-cancel-/);
    expect(calls.find((call) => call.path.includes('/plans/DAILY/purchase'))!.key).toMatch(/^rider-plan-buy-/);

    // ---- Shift: go online, selfie challenge, SOS, device -------------------
    await page.getByTestId('rider-nav-shift').click();
    await expect(page.getByTestId('rider-shift-page')).toBeVisible();
    await expect(page.getByTestId('rider-availability-panel')).toBeVisible();
    await expect(page.getByTestId('rider-gps-status-panel')).toBeVisible();
    await expect(page.getByTestId('rider-gps-status-panel')).toHaveAttribute('data-gps-runtime', 'pwa');
    await expect(page.getByTestId('rider-gps-status-panel')).toHaveAttribute('data-gps-foreground-only', 'true');
    await expect(page.getByTestId('rider-gps-disclosure')).toContainText('foreground GPS only');
    await expect(page.getByTestId('rider-gps-pwa-limitation')).toContainText('Background tracking is not available in the PWA');
    await page.getByTestId('rider-go-online').click();
    await expect(page.getByTestId('rider-availability-status')).toContainText('Online');
    await expect(page.getByTestId('rider-shift-notice')).toContainText('ONLINE');
    await expect(page.getByTestId('rider-gps-start')).toBeEnabled();
    await page.getByTestId('rider-selfie-start').click();
    await expect(page.getByTestId('rider-selfie-challenge')).toBeVisible();
    await expect(page.getByTestId('rider-shift-notice')).toContainText('Liveness challenge created');
    await page.getByTestId('rider-selfie-complete').click();
    await expect(page.getByTestId('rider-shift-notice')).toContainText('Shift selfie verified');
    await expect(page.getByTestId('rider-selfie-verified')).toBeVisible();
    await page.getByTestId('rider-sos-button').click();
    await expect(page.getByTestId('rider-shift-notice')).toContainText('SOS alert raised');
    await page.getByTestId('rider-register-device').click();
    await expect(page.getByTestId('rider-shift-notice')).toContainText('Device registered');
    const selfieCalls = calls.filter((call) => call.path.includes('/shift/selfie-verify'));
    expect(selfieCalls).toHaveLength(2);
    expect(selfieCalls[1].body).toMatchObject({ challengeNonce: 'nonce_e2e' });
    expect(selfieCalls[0].key).toMatch(/^rider-selfie-start-/);
    expect(selfieCalls[1].key).toMatch(/^rider-selfie-complete-/);

    // ---- Documents/onboarding: profile, doc upload, vehicle ----------------
    await page.getByTestId('rider-nav-documents').click();
    await expect(page.getByTestId('rider-documents-page')).toBeVisible();
    await expect(page.getByTestId('rider-onboarding-status')).toContainText('Activation checklist');
    await expect(page.getByTestId('rider-doc-item')).toContainText('Vehicle insurance');
    await expect(page.getByTestId('rider-doc-item')).toContainText('Expires in 7 days');
    await expect(page.getByTestId('rider-vehicle-item')).toContainText('KA01AB1234');
    await page.getByLabel('Rider full name').fill('Asha Rider Updated');
    await page.getByTestId('rider-profile-save').click();
    await expect(page.getByTestId('rider-documents-notice')).toContainText('Profile and emergency contact saved');
    await page.getByTestId('rider-doc-type-rc').click();
    await page.getByTestId('rider-doc-number').fill('KA01AB1234');
    await page.getByTestId('rider-doc-ref').fill('upload:rider/rc_new.jpg');
    await page.getByTestId('rider-doc-expiry').fill('2099-12-31');
    await page.getByTestId('rider-doc-submit').click();
    await expect(page.getByTestId('rider-documents-notice')).toContainText('Vehicle RC submitted');
    await expect(page.getByTestId('rider-doc-item')).toHaveCount(2);
    await page.getByTestId('rider-vehicle-class-2W').click();
    await page.getByTestId('rider-vehicle-registration').fill('KA01XY9999');
    await page.getByTestId('rider-vehicle-capacity').fill('25');
    await page.getByTestId('rider-vehicle-capacity-cbm').fill('0.3');
    await page.getByTestId('rider-vehicle-submit').click();
    await expect(page.getByTestId('rider-documents-notice')).toContainText('KA01XY9999 registered');
    await expect(page.getByTestId('rider-vehicle-item')).toHaveCount(2);
    await expect(page.getByTestId('rider-vehicle-item').filter({ hasText: 'KA01XY9999' })).toContainText('0.3 cbm');
    const docCall = calls.find((call) => call.path.endsWith('/rider/documents') && call.method === 'POST')!;
    expect(docCall.key).toMatch(/^rider-doc-upload-/);
    expect(docCall.body).toMatchObject({ type: 'rc', fileReference: 'upload:rider/rc_new.jpg' });
    const vehicleCall = calls.find((call) => call.path.endsWith('/rider/vehicles') && call.method === 'POST')!;
    expect(vehicleCall.key).toMatch(/^rider-vehicle-create-/);
    expect(vehicleCall.body).toMatchObject({ capacityKg: 25, capacityCbm: 0.3 });

    // ---- Inbox: mark one / mark all read -----------------------------------
    await page.getByTestId('rider-nav-inbox').click();
    await expect(page.getByTestId('rider-inbox-page')).toBeVisible();
    await expect(page.getByTestId('rider-inbox-item')).toHaveCount(2);
    await page.getByTestId('rider-notification-read-ntf_1').click();
    const firstItem = page.locator('[data-testid="rider-inbox-item"]').filter({ hasText: 'Vehicle insurance expiring' });
    await expect(firstItem).toHaveAttribute('data-read', 'true');
    await page.getByTestId('rider-inbox-mark-all').click();
    await expect(page.getByTestId('rider-inbox-notice')).toContainText('2 notification(s) marked read');
    expect(calls.find((call) => /\/rider\/notifications\/[^/]+\/read$/.test(call.path))!.key).toMatch(
      /^rider-notif-read-/,
    );
    expect(calls.find((call) => call.path.endsWith('/rider/notifications/read-all'))!.key).toMatch(
      /^rider-notif-read-all-/,
    );

    // ---- Support screen + SOS ----------------------------------------------
    await page.getByTestId('rider-nav-support').click();
    await expect(page.getByTestId('rider-support-page')).toBeVisible();
    await expect(page.getByTestId('rider-support-page')).toContainText('Safety basics');
    await page.getByTestId('rider-support-sos').click();
    await expect(page.getByTestId('rider-support-notice')).toContainText('SOS alert raised');

    // ---- Jobs screen --------------------------------------------------------
    await page.getByTestId('rider-nav-jobs').click();
    await expect(page.getByTestId('rider-job-flow-page')).toBeVisible();
    await expect(page.getByTestId('rider-no-offers')).toBeVisible();

    // Every rider mutation carried an Idempotency-Key.
    const riderMutations = calls.filter(
      (call) => call.method === 'POST' && call.path.includes('/rider/'),
    );
    expect(riderMutations.length).toBeGreaterThanOrEqual(10);
    for (const mutation of riderMutations) {
      expect(mutation.key, `missing Idempotency-Key on ${mutation.path}`).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    }
  });
});

test.describe('rider PWA manifest + offline shell (Chunk 5.10)', () => {
  test('serves the rider manifest and renders the cached app shell offline', async ({ page, context }) => {
    const manifest = await (await page.request.get('/manifest-rider.webmanifest')).json();
    expect(manifest.name).toBe('Kwiqdo Rider');
    expect(manifest.start_url).toBe('/rider');
    expect(manifest.scope).toBe('/rider');
    expect(manifest.display).toBe('standalone');
    expect((manifest.icons ?? []).map((icon: any) => icon.src)).toEqual(
      expect.arrayContaining(['/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png']),
    );

    await page.addInitScript(() => {
      window.localStorage.setItem('wh-rider-access-token', 'rider-offline-token');
    });
    // Mock API so the shell renders cleanly before going offline.
    await page.route('**/api/v1/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/rider/me')) {
        return route.fulfill(json(200, baseMe()));
      }
      if (url.pathname.endsWith('/rider/earnings/summary')) {
        return route.fulfill(json(200, baseSummary()));
      }
      if (url.pathname.endsWith('/rider/notifications')) return route.fulfill(json(200, []));
      if (url.pathname.endsWith('/rider/offers')) return route.fulfill(json(200, []));
      if (url.pathname.endsWith('/rider/jobs/active')) {
        return route.fulfill(json(404, { code: 'NO_ACTIVE_JOB', message: 'No active delivery job' }));
      }
      return route.fulfill(json(200, {}));
    });

    await page.goto('/rider', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-app-shell')).toBeVisible();
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest-rider.webmanifest');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-app-shell')).toBeVisible();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });

    await context.setOffline(true);
    await page.goto('/rider', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#root')).toBeAttached({ timeout: 20_000 });
    await expect(page.getByTestId('rider-app-shell')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rider-offline-banner')).toContainText('You are offline');
    await expect(page.locator('body')).not.toHaveText(/^\s*Offline\s*$/);
    await context.setOffline(false);
  });
});
