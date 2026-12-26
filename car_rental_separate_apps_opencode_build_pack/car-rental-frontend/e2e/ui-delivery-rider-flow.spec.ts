import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const JOB_ID = 'job_rider_e2e_1';

function activeDetail(status = 'en_route_pickup') {
  return {
    jobId: JOB_ID,
    jobNumber: 'DEL-20261219-RIDER1',
    status,
    assignmentId: 'asg_rider_1',
    leaseToken: 'lease_rider_token',
    vehicleClass: '2W',
    distanceKm: 6.5,
    pickupAddress: '12 100ft road, Indiranagar, Bengaluru, 560038',
    dropAddress: '99 80ft road, Koramangala, Bengaluru, 560034',
    pickupLat: 12.9716,
    pickupLng: 77.5946,
    dropLat: 12.9352,
    dropLng: 77.6245,
    pickupContactName: 'Asha',
    pickupContactPhone: '9876543210',
    dropContactName: 'Ravi',
    dropContactPhone: '9123456780',
    itemCategory: 'small_parcel',
    itemDescription: 'Books',
    weightKg: 2,
    paymentMode: 'prepaid',
    total: 139.24,
    earnings: 96.4,
    pickupOtpRequired: true,
    dropOtpRequired: true,
    pickupOtpHint: 'Ask the customer for the 4-digit pickup OTP at handover',
    pickupPhotos: [] as string[],
    dropPhotos: [] as string[],
    leaseExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
  };
}

test.describe('rider offer + active job flow E2E (Chunk 5.8)', () => {
  test('expired offer shown disabled; rider accepts live offer, captures OTP+photo proof and completes job', async ({
    page,
  }) => {
    const calls: Array<{ path: string; method: string; key?: string; body?: any }> = [];
    let job: any = null;
    let chatMessages: any[] = [];
    let offers: any[] = [
      {
        offerId: 'off_expired',
        jobId: 'job_expired',
        pickupArea: 'Indiranagar, Bengaluru',
        dropArea: 'Koramangala, Bengaluru',
        distanceKm: 6.5,
        fare: 139.24,
        earnings: 96.4,
        weightKg: 2,
        itemType: 'small_parcel',
        paymentMode: 'prepaid',
        expiresAt: new Date(Date.now() - 2000).toISOString(),
        vehicleClass: '2W',
        durationMin: 18,
        roadDistanceApproximate: true,
      },
      {
        offerId: 'off_live',
        jobId: JOB_ID,
        pickupArea: 'Indiranagar, Bengaluru',
        dropArea: 'Koramangala, Bengaluru',
        distanceKm: 6.5,
        fare: 139.24,
        earnings: 96.4,
        weightKg: 2,
        itemType: 'small_parcel',
        paymentMode: 'prepaid',
        expiresAt: new Date(Date.now() + 15000).toISOString(),
        vehicleClass: '2W',
        durationMin: 18,
        roadDistanceApproximate: true,
      },
    ];

    const json = (status: number, body: any) => ({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });

    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const method = request.method();
      const body = request.postDataJSON?.() ?? {};
      const key = request.headers()['idempotency-key'];
      calls.push({ path, method, key, body });

      if (method === 'GET' && path.endsWith('/rider/offers')) {
        return route.fulfill(json(200, offers));
      }
      if (method === 'GET' && path.endsWith('/rider/jobs/active')) {
        if (!job || job.status === 'delivered') {
          return route.fulfill(json(404, { code: 'NO_ACTIVE_JOB', message: 'No active delivery job' }));
        }
        return route.fulfill(json(200, job));
      }
      if (method === 'POST' && path.endsWith('/rider/offers/off_live/accept')) {
        job = activeDetail('en_route_pickup');
        offers = [];
        return route.fulfill(
          json(200, {
            assignmentId: job.assignmentId,
            jobId: JOB_ID,
            leaseToken: job.leaseToken,
            leaseExpiresAt: job.leaseExpiresAt,
            status: 'en_route_pickup',
            pickupOtpHint: job.pickupOtpHint,
          }),
        );
      }
      if (method === 'POST' && path.endsWith(`/rider/jobs/${JOB_ID}/arrived-pickup`)) {
        expect(body.geo).toMatchObject({ lat: expect.any(Number), lng: expect.any(Number) });
        expect(body.accuracyM).toEqual(expect.any(Number));
        job = { ...job, status: 'arrived_pickup' };
        return route.fulfill(json(200, { ok: true, jobId: JOB_ID, status: 'arrived_pickup', otpRequired: true }));
      }
      if (method === 'POST' && path.endsWith(`/rider/jobs/${JOB_ID}/pickup-verify`)) {
        if (body.otp !== '123456') {
          return route.fulfill(
            json(401, { code: 'PICKUP_OTP_INVALID', message: 'Invalid pickup OTP', remainingAttempts: 4 }),
          );
        }
        expect(Array.isArray(body.photoIds)).toBe(true);
        expect(body.photoIds.length).toBeGreaterThan(0);
        job = {
          ...job,
          status: 'in_transit',
          pickupVerifiedAt: new Date().toISOString(),
          pickupPhotos: body.photoIds,
        };
        return route.fulfill(json(200, { ok: true, jobId: JOB_ID, status: 'in_transit', otpRequired: true }));
      }
      if (method === 'POST' && path.endsWith(`/rider/jobs/${JOB_ID}/arrived-drop`)) {
        expect(body.geo).toMatchObject({ lat: expect.any(Number), lng: expect.any(Number) });
        job = { ...job, status: 'arrived_drop' };
        return route.fulfill(json(200, { ok: true, jobId: JOB_ID, status: 'arrived_drop', otpRequired: true }));
      }
      if (method === 'GET' && path.endsWith(`/rider/jobs/${JOB_ID}/chat`)) {
        return route.fulfill(json(200, { messages: chatMessages }));
      }
      if (method === 'POST' && path.endsWith(`/rider/jobs/${JOB_ID}/chat`)) {
        expect(method).toBe('POST');
        expect(key).toMatch(/^rider-chat-send-/);
        expect(String(body.text ?? '').trim().length).toBeGreaterThan(0);
        const message = {
          messageId: `msg_e2e_${chatMessages.length + 1}`,
          jobId: JOB_ID,
          senderRole: 'rider',
          text: String(body.text).trim(),
          ...(body.quickReply ? { quickReply: String(body.quickReply) } : {}),
          createdAt: new Date().toISOString(),
        };
        chatMessages = [...chatMessages, message];
        return route.fulfill(json(201, message));
      }
      if (method === 'POST' && path.endsWith(`/rider/jobs/${JOB_ID}/call-session`)) {
        expect(key).toMatch(/^rider-call-session-/);
        expect(['pickup', 'drop', 'support']).toContain(body.purpose);
        return route.fulfill(
          json(201, {
            callSessionId: 'call_e2e_1',
            maskedNumber: '+910000000000',
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
            purpose: body.purpose,
            provider: 'stub-masked-call',
            devMode: true,
          }),
        );
      }
      if (method === 'POST' && path.endsWith(`/rider/jobs/${JOB_ID}/deliver-verify`)) {
        expect(body.otp).toBe('123456');
        expect(body.photoIds).toEqual(['drop_photo_1']);
        expect(body.signatureId).toBe('signature_ref_1');
        expect(body.receiverName).toBe('Asha');
        job = {
          ...job,
          status: 'delivered',
          dropVerifiedAt: new Date().toISOString(),
          dropPhotos: body.photoIds,
        };
        return route.fulfill(
          json(200, {
            ok: true,
            jobId: JOB_ID,
            status: 'delivered',
            otpRequired: false,
            message: 'Delivery completed and proof captured.',
          }),
        );
      }
      return route.fulfill(json(200, {}));
    });

    await page.addInitScript(() => {
      window.localStorage.setItem('wh-rider-access-token', 'rider-e2e-token');
    });
    await page.context().grantPermissions(['geolocation']);
    await page.context().setGeolocation({ latitude: 12.9716, longitude: 77.5946, accuracy: 8 });

    await page.goto('/rider', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-job-flow-page')).toBeVisible();
    await expect(page.getByTestId('rider-offer-card')).toHaveCount(2);

    // Expired offer is clearly marked and cannot be accepted.
    const expiredCard = page.locator('[data-testid="rider-offer-card"][data-offer-id="off_expired"]');
    await expect(expiredCard).toHaveAttribute('data-expired', 'true');
    await expect(expiredCard.getByTestId('rider-offer-expired')).toBeVisible();
    await expect(expiredCard.getByTestId('rider-offer-accept')).toBeDisabled();
    await expect(expiredCard.getByTestId('rider-offer-decline')).toBeDisabled();

    // Live offer shows the upfront card and no full customer address before accept.
    const liveCard = page.locator('[data-testid="rider-offer-card"][data-offer-id="off_live"]');
    await expect(liveCard).toContainText('Indiranagar, Bengaluru');
    await expect(liveCard).toContainText('₹139.24');
    await expect(liveCard).toContainText('₹96.40');
    await expect(liveCard).toContainText('Prepaid');
    await expect(liveCard).not.toContainText('100ft road');
    await expect(liveCard.getByTestId('rider-offer-countdown')).toContainText('Expires in');

    await liveCard.getByTestId('rider-offer-accept').click();
    await expect(page.getByTestId('rider-active-job-panel')).toBeVisible();
    await expect(page.getByTestId('rider-active-job-panel')).toHaveAttribute('data-status', 'en_route_pickup');
    await expect(page.getByTestId('rider-job-pickup-address')).toContainText('12 100ft road');
    await expect(page.getByTestId('rider-job-drop-address')).toContainText('99 80ft road');
    await expect(page.getByTestId('rider-navigation-link')).toHaveAttribute('href', /^geo:12\.9716,77\.5946/);
    const acceptCall = calls.find((call) => call.path.endsWith('/off_live/accept'));
    expect(acceptCall?.key).toMatch(/^rider-offer-accept-/);

    // Masked chat + masked call panel (formerly 404 manifest gaps) now works end-to-end.
    const comm = page.getByTestId('rider-comm-panel');
    await expect(comm).toBeVisible();
    await expect(comm.getByTestId('rider-masked-contact-disclosure')).toContainText('masked relay');
    await comm.getByTestId('rider-chat-open').click();
    await expect(comm.getByTestId('rider-chat-thread')).toBeVisible();
    await expect(comm.getByTestId('rider-chat-empty')).toBeVisible();
    await comm.getByTestId('rider-chat-input').fill('Reached the pickup gate');
    await comm.getByTestId('rider-quick-reply').filter({ hasText: 'At the gate' }).click();
    await comm.getByTestId('rider-chat-send').click();
    await expect(comm.getByTestId('rider-chat-messages')).toContainText('Reached the pickup gate');
    await expect(comm.getByTestId('rider-chat-messages')).toContainText('At the gate');
    await expect(comm.getByTestId('rider-comm-notice')).toContainText('Message sent over masked chat');
    const chatPost = calls.find(
      (call) => call.method === 'POST' && call.path.endsWith(`/rider/jobs/${JOB_ID}/chat`),
    );
    expect(chatPost?.key).toMatch(/^rider-chat-send-/);
    expect(chatPost?.body).toEqual({ text: 'Reached the pickup gate', quickReply: 'At the gate' });
    expect(chatMessages).toHaveLength(1);

    await comm.getByTestId('rider-call-masked').click();
    const callSession = comm.getByTestId('rider-call-session');
    await expect(callSession).toBeVisible();
    await expect(callSession).toHaveAttribute('data-dev-mode', 'true');
    await expect(comm.getByTestId('rider-call-masked-number')).toContainText('+910000000000');
    await expect(callSession).toContainText('Dev placeholder relay number');
    await expect(callSession.getByTestId('rider-call-dial-link')).toHaveCount(0);
    const callPost = calls.find(
      (call) => call.method === 'POST' && call.path.endsWith(`/rider/jobs/${JOB_ID}/call-session`),
    );
    expect(callPost?.key).toMatch(/^rider-call-session-/);
    expect(callPost?.body).toEqual({ purpose: 'pickup' });
    const commText = await comm.innerText();
    expect(commText).not.toContain('9876543210');
    expect(commText).not.toContain('9123456780');

    await page.getByTestId('rider-mark-arrived-pickup').click();
    await expect(page.getByTestId('rider-active-job-panel')).toHaveAttribute('data-status', 'arrived_pickup');
    await expect(page.getByTestId('rider-pickup-form')).toBeVisible();

    // Wrong OTP is rejected; proof is not submitted until corrected.
    await page.getByLabel('Pickup OTP').fill('0000');
    await page.getByLabel('Pickup photo references').fill('pickup_photo_1, pickup_photo_2');
    await page.getByTestId('rider-pickup-submit').click();
    await expect(page.getByTestId('rider-page-error')).toContainText('Invalid pickup OTP');
    await expect(page.getByTestId('rider-active-job-panel')).toHaveAttribute('data-status', 'arrived_pickup');

    await page.getByLabel('Pickup OTP').fill('123456');
    await page.getByLabel('Pickup photo references').fill('pickup_photo_1, pickup_photo_2');
    await page.getByTestId('rider-pickup-submit').click();
    await expect(page.getByTestId('rider-active-job-panel')).toHaveAttribute('data-status', 'in_transit');
    await expect(page.getByTestId('rider-job-status-label')).toContainText('In transit to drop');
    await expect(page.getByTestId('rider-navigation-link')).toHaveAttribute('href', /^geo:12\.9352,77\.6245/);
    const pickupCalls = calls.filter((call) => call.path.endsWith('/pickup-verify'));
    const pickupCall = pickupCalls[pickupCalls.length - 1];
    expect(pickupCall?.key).toMatch(/^rider-pickup-verify-/);
    expect(pickupCall?.body).toMatchObject({
      otp: '123456',
      photoIds: ['pickup_photo_1', 'pickup_photo_2'],
      sealIntact: true,
    });

    await page.context().setGeolocation({ latitude: 12.9352, longitude: 77.6245, accuracy: 9 });
    await page.getByTestId('rider-mark-arrived-drop').click();
    await expect(page.getByTestId('rider-active-job-panel')).toHaveAttribute('data-status', 'arrived_drop');
    await expect(page.getByTestId('rider-deliver-form')).toBeVisible();

    await page.getByLabel('Drop OTP').fill('123456');
    await page.getByLabel('Delivery photo references').fill('drop_photo_1');
    await page.getByLabel('Signature reference').fill('signature_ref_1');
    await page.getByLabel('Receiver name').fill('Asha');
    await page.getByTestId('rider-deliver-submit').click();

    await expect(page.getByTestId('rider-page-notice')).toContainText('Delivery completed and proof captured.');
    await expect(page.getByTestId('rider-no-active-job')).toBeVisible();
    await expect(page.getByTestId('rider-active-job-panel')).toHaveCount(0);
    const deliverCall = calls.find((call) => call.path.endsWith('/deliver-verify'));
    expect(deliverCall?.key).toMatch(/^rider-deliver-verify-/);
    expect(deliverCall?.body).toMatchObject({
      otp: '123456',
      photoIds: ['drop_photo_1'],
      signatureId: 'signature_ref_1',
      receiverName: 'Asha',
    });
    // Every rider mutation used an Idempotency-Key.
    const riderMutations = calls.filter(
      (call) => call.method === 'POST' && call.path.includes('/rider/'),
    );
    expect(riderMutations.length).toBeGreaterThanOrEqual(5);
    for (const mutation of riderMutations) {
      expect(mutation.key, `missing Idempotency-Key on ${mutation.path}`).toMatch(
        /^[A-Za-z0-9._:-]{8,128}$/,
      );
    }
  });
});
