import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  API_BASE,
  BLR,
  COMPANY_ID,
  RIDERS,
  adminAuthHeaders,
  adminRedispatch,
  apiBookFromQuote,
  apiPublicProofVerify,
  apiPublicRate,
  apiQuote,
  apiRiderAcceptOffer,
  apiRiderActiveJob,
  apiRiderArrive,
  apiRiderDeliverVerify,
  apiRiderLocationPing,
  apiRiderOffers,
  apiRiderOffline,
  apiRiderOnline,
  apiRiderPickupVerify,
  apiRiderSession,
  apiTracking,
  createDeliveryBookingApi,
  findJobByNumber,
  publicCancelBooking,
} from './helpers/realtime-e2e';

test.describe.configure({ mode: 'serial' });

const HOP = { pinA: BLR.pinA, areaA: 'MG Road', pinB: BLR.pinA, areaB: 'Tasker Town' };
const JOB_OTP = '123456';

async function adminJob(request: APIRequestContext, jobId: string): Promise<any> {
  const res = await request.get(`${API_BASE}/admin/delivery/jobs/${encodeURIComponent(jobId)}`, {
    headers: await adminAuthHeaders(request),
  });
  expect(res.status(), `admin job detail failed: ${await res.text()}`).toBe(200);
  const body = await res.json();
  return body?.job ?? body;
}

async function adminRider(request: APIRequestContext, riderId: string): Promise<any> {
  const res = await request.get(`${API_BASE}/admin/riders/${encodeURIComponent(riderId)}`, {
    headers: await adminAuthHeaders(request),
  });
  expect(res.status(), `admin rider detail failed: ${await res.text()}`).toBe(200);
  const body = await res.json();
  return body?.rider ?? body?.detail ?? body;
}

test.describe('Realtime E2E — Chunk 6.8 public actions, fail-closed gaps & security boundaries (real backend)', () => {
  test('public actions: proof-verify is non-consuming (pickup & drop), rate is once-only and updates weighted rider rating, OTP actions respect job status', async ({
    request,
  }) => {
    test.setTimeout(120_000);
    const deviceId = 'e2e-actions-device';
    const session = await apiRiderSession(request, RIDERS.actions.phone, deviceId);
    let jobId = '';
    let trackingToken = '';
    let delivered = false;
    try {
      await apiRiderOnline(request, session.accessToken, BLR.pickup);
      const riderBefore = await adminRider(request, RIDERS.actions.riderId);
      const beforeCount = Number(riderBefore.performance?.ratingCount ?? riderBefore.ratingCount);
      const beforeRating = Number(riderBefore.performance?.rating ?? riderBefore.rating);
      expect(beforeCount).toBeGreaterThanOrEqual(20);
      expect(beforeRating).toBeGreaterThan(0);

      const booking = await createDeliveryBookingApi(request, {
        ...HOP,
        description: `E2E 6.8 actions ${Date.now().toString(36)}`,
      });
      jobId = booking.jobId;
      trackingToken = booking.trackingToken;

      const redispatch = await adminRedispatch(request, jobId, 'E2E actions dispatch');
      const offer = (redispatch.dispatchedOffers ?? []).find(
        (row: any) => String(row.riderId) === RIDERS.actions.riderId,
      );
      expect(offer, `no offer for ${RIDERS.actions.riderId}`).toBeTruthy();
      const accept = await apiRiderAcceptOffer(request, session.accessToken, offer.offerId);
      expect(['rider_assigned', 'en_route_pickup']).toContain(String(accept.status));

      const pingPickup = await apiRiderLocationPing(request, session.accessToken, {
        lat: BLR.pickup.lat,
        lng: BLR.pickup.lng,
        seq: 1,
        jobId,
        deviceId,
      });
      expect(pingPickup.body?.accepted, `ping rejected: ${JSON.stringify(pingPickup.body)}`).toBe(true);
      const arrivedPickup = await apiRiderArrive(
        request,
        session.accessToken,
        jobId,
        'pickup',
        BLR.pickup,
        8,
      );
      expect(arrivedPickup.status, JSON.stringify(arrivedPickup.body)).toBe(200);
      expect(arrivedPickup.body?.status).toBe('arrived_pickup');

      // --- Proof verify (pickup) ---
      // Wrong OTP rejected, no consumption, job stays at arrived_pickup.
      const wrongPickup = await apiPublicProofVerify(request, jobId, trackingToken, {
        stage: 'pickup',
        otp: '000000',
      });
      expect(wrongPickup.status, JSON.stringify(wrongPickup.body)).toBeGreaterThanOrEqual(400);
      expect(wrongPickup.status).toBeLessThan(500);
      expect((await apiTracking(request, trackingToken)).body?.status).toBe('arrived_pickup');

      const pickupProof = await apiPublicProofVerify(request, jobId, trackingToken, {
        stage: 'pickup',
        otp: JOB_OTP,
      });
      expect(pickupProof.status, JSON.stringify(pickupProof.body)).toBe(200);
      expect(pickupProof.body).toMatchObject({
        verified: true,
        stage: 'pickup',
        jobStatus: 'arrived_pickup',
      });
      expect(String(pickupProof.body.message)).toMatch(/customer proof check/i);
      // Repeat the same customer check: non-consuming (still verified, still arrived_pickup).
      const pickupProofAgain = await apiPublicProofVerify(request, jobId, trackingToken, {
        stage: 'pickup',
        otp: JOB_OTP,
      });
      expect(pickupProofAgain.status).toBe(200);
      expect(pickupProofAgain.body.verified).toBe(true);
      expect((await apiTracking(request, trackingToken)).body?.status).toBe('arrived_pickup');

      // Rider handover verify still consumes the same OTP and is authoritative.
      const riderPickup = await apiRiderPickupVerify(request, session.accessToken, jobId, {
        otp: JOB_OTP,
        photoIds: ['pickup_photo_1'],
        sealIntact: true,
      });
      expect(riderPickup.status, JSON.stringify(riderPickup.body)).toBe(200);
      expect(riderPickup.body?.status).toBe('in_transit');

      // --- Rating is refused before delivery ---
      const earlyRate = await apiPublicRate(request, jobId, trackingToken, { rating: 5 });
      expect(earlyRate.status).toBe(409);
      expect(earlyRate.body?.code).toBe('JOB_NOT_RATEABLE');

      // --- Drop leg + non-consuming proof verify ---
      const pingDrop = await apiRiderLocationPing(request, session.accessToken, {
        lat: BLR.pickup.lat,
        lng: BLR.pickup.lng,
        seq: 2,
        jobId,
        deviceId,
      });
      expect(pingDrop.body?.accepted, `drop ping rejected: ${JSON.stringify(pingDrop.body)}`).toBe(true);
      const arrivedDrop = await apiRiderArrive(
        request,
        session.accessToken,
        jobId,
        'drop',
        BLR.pickup,
        8,
      );
      expect(arrivedDrop.status, JSON.stringify(arrivedDrop.body)).toBe(200);
      expect(arrivedDrop.body?.status).toBe('arrived_drop');

      const wrongDrop = await apiPublicProofVerify(request, jobId, trackingToken, {
        stage: 'drop',
        otp: '000000',
      });
      expect(wrongDrop.status).toBeGreaterThanOrEqual(400);
      expect(wrongDrop.status).toBeLessThan(500);
      const dropProof = await apiPublicProofVerify(request, jobId, trackingToken, {
        stage: 'drop',
        otp: JOB_OTP,
      });
      expect(dropProof.status, JSON.stringify(dropProof.body)).toBe(200);
      expect(dropProof.body).toMatchObject({
        verified: true,
        stage: 'drop',
        jobStatus: 'arrived_drop',
      });
      const dropProofAgain = await apiPublicProofVerify(request, jobId, trackingToken, {
        stage: 'drop',
        otp: JOB_OTP,
      });
      expect(dropProofAgain.status).toBe(200);
      expect((await apiTracking(request, trackingToken)).body?.status).toBe('arrived_drop');

      const deliveredAck = await apiRiderDeliverVerify(request, session.accessToken, jobId, {
        otp: JOB_OTP,
        photoIds: ['drop_photo_1'],
        signatureId: 'signature_ref_1',
        receiverName: 'Asha Rao',
      });
      expect(deliveredAck.status, JSON.stringify(deliveredAck.body)).toBe(200);
      expect(deliveredAck.body?.status).toBe('delivered');
      delivered = true;

      // --- Rating validation + one-time rating + aggregate update ---
      const invalidRate = await apiPublicRate(request, jobId, trackingToken, { rating: 6 });
      expect(invalidRate.status).toBe(400);

      const validRate = await apiPublicRate(request, jobId, trackingToken, {
        rating: 5,
        comment: 'Careful handling and on-time drop',
        tags: ['on_time', 'careful'],
      });
      expect(validRate.status, JSON.stringify(validRate.body)).toBe(201);
      expect(validRate.body).toMatchObject({ ok: true, id: jobId, status: 'delivered' });

      const duplicateRate = await apiPublicRate(request, jobId, trackingToken, { rating: 4 });
      expect(duplicateRate.status).toBe(409);
      expect(duplicateRate.body?.code).toBe('JOB_ALREADY_RATED');

      // Duplicate-rate conflict above proves the one-time rating persisted; the
      // admin job detail stays tenant-scoped and reports the delivered state.
      const jobAfter = await adminJob(request, jobId);
      expect(jobAfter.status).toBe('delivered');
      expect(Array.isArray(jobAfter.proof) ? jobAfter.proof.length : 0).toBeGreaterThanOrEqual(2);

      const riderAfter = await adminRider(request, RIDERS.actions.riderId);
      const afterCount = Number(riderAfter.performance?.ratingCount ?? riderAfter.ratingCount);
      const afterRating = Number(riderAfter.performance?.rating ?? riderAfter.rating);
      expect(afterCount).toBe(beforeCount + 1);
      const expectedRating = Math.round(((beforeRating * beforeCount + 5) / (beforeCount + 1)) * 100) / 100;
      expect(afterRating).toBeCloseTo(expectedRating, 1);
    } finally {
      if (!delivered && jobId && trackingToken) {
        await publicCancelBooking(request, jobId, trackingToken, 'changed_plan').catch(() => undefined);
      }
      await apiRiderOffline(request, session.accessToken).catch(() => undefined);
    }
  });

  test('cancel action: pre-assignment persists a zero-fee snapshot + idempotent replay; after-assignment charges 20% of base fare, cleans rider offers/assignment; after-pickup cancel is refused', async ({
    request,
  }) => {
    test.setTimeout(120_000);
    const deviceId = 'e2e-cancel-device';
    const session = await apiRiderSession(request, RIDERS.negative.phone, deviceId);
    let openJobId = '';
    let openTrackingToken = '';
    try {
      await apiRiderOnline(request, session.accessToken, BLR.pickup);

      // --- A) Cancel before assignment (no fee) + replay + already cancelled ---
      const jobA = await createDeliveryBookingApi(request, { ...HOP, description: 'E2E cancel pre-assign' });
      const cancelKey = `e2e-cancel-replay-${Date.now().toString(36)}`;
      const cancelA = await publicCancelBooking(
        request,
        jobA.jobId,
        jobA.trackingToken,
        'changed_plan',
        cancelKey,
      );
      expect(cancelA.status, JSON.stringify(cancelA.body)).toBe(200);
      expect(cancelA.body?.status).toBe('cancelled_by_customer');
      expect(cancelA.body?.cancellation).toMatchObject({
        stage: 'before_assign',
        cancellationFee: 0,
        refundExecution: 'not_executed',
        cancelledBy: 'customer',
        reason: 'changed_plan',
      });
      expect(Number(cancelA.body.cancellation.refundableAmount)).toBeCloseTo(jobA.total, 2);
      expect(String(cancelA.body.cancellation.refundDisclosure)).toMatch(/no payment refund was executed/i);

      const cancelAReplay = await publicCancelBooking(
        request,
        jobA.jobId,
        jobA.trackingToken,
        'changed_plan',
        cancelKey,
      );
      expect(cancelAReplay.status, JSON.stringify(cancelAReplay.body)).toBe(200);
      expect(cancelAReplay.body?.jobId).toBe(jobA.jobId);
      expect(cancelAReplay.body?.status).toBe('cancelled_by_customer');

      const cancelAAgain = await publicCancelBooking(
        request,
        jobA.jobId,
        jobA.trackingToken,
        'changed_plan',
      );
      expect(cancelAAgain.status).toBe(409);
      expect(cancelAAgain.body?.code).toBe('JOB_ALREADY_CANCELLED');

      const trackA = await apiTracking(request, jobA.trackingToken);
      expect(trackA.status).toBe(200);
      expect(trackA.body?.status).toBe('cancelled_by_customer');
      const timelineA = Array.isArray(trackA.body?.timeline) ? trackA.body.timeline : [];
      expect(timelineA.some((entry: any) => entry.status === 'cancelled_by_customer')).toBe(true);

      // --- B) Cancel after assignment before pickup (fee = 20% of base fare) ---
      const jobB = await createDeliveryBookingApi(request, { ...HOP, description: 'E2E cancel after assign' });
      openJobId = jobB.jobId;
      openTrackingToken = jobB.trackingToken;
      const redB = await adminRedispatch(request, jobB.jobId, 'E2E cancel after assign dispatch');
      const offerB = (redB.dispatchedOffers ?? []).find(
        (row: any) => String(row.riderId) === RIDERS.negative.riderId,
      );
      expect(offerB, `no offer for ${RIDERS.negative.riderId}`).toBeTruthy();
      const acceptB = await apiRiderAcceptOffer(request, session.accessToken, offerB.offerId);
      expect(['rider_assigned', 'en_route_pickup']).toContain(String(acceptB.status));
      expect(await apiRiderActiveJob(request, session.accessToken)).toBeTruthy();

      const cancelB = await publicCancelBooking(
        request,
        jobB.jobId,
        jobB.trackingToken,
        'wrong_address',
      );
      expect(cancelB.status, JSON.stringify(cancelB.body)).toBe(200);
      expect(cancelB.body?.status).toBe('cancelled_by_customer');
      expect(cancelB.body?.cancellation).toMatchObject({
        stage: 'after_assign_before_pickup',
        refundExecution: 'not_executed',
        reason: 'wrong_address',
      });
      const feeB = Number(cancelB.body.cancellation.cancellationFee);
      expect(feeB).toBeGreaterThan(0);
      expect(feeB).toBeCloseTo(6, 2); // base fare ₹30 * 20%
      expect(Number(cancelB.body.cancellation.refundableAmount)).toBeCloseTo(jobB.total - feeB, 2);
      const adminJobB = await adminJob(request, jobB.jobId);
      expect(adminJobB.status).toBe('cancelled_by_customer');
      const timelineB = Array.isArray(adminJobB.timeline) ? adminJobB.timeline : [];
      expect(timelineB.some((entry: any) => entry.status === 'cancelled_by_customer')).toBe(true);
      expect(timelineB.length).toBeGreaterThan(0);
      expect(String(timelineB[timelineB.length - 1]?.status)).toBe('cancelled_by_customer');
      expect(await apiRiderActiveJob(request, session.accessToken)).toBeNull();
      expect(await apiRiderOffers(request, session.accessToken)).toEqual([]);
      openJobId = '';
      openTrackingToken = '';

      // --- C) Cancel after pickup is refused (in_transit stays) and job can be completed ---
      const jobC = await createDeliveryBookingApi(request, { ...HOP, description: 'E2E cancel after pickup' });
      openJobId = jobC.jobId;
      openTrackingToken = jobC.trackingToken;
      const redC = await adminRedispatch(request, jobC.jobId, 'E2E after-pickup dispatch');
      const offerC = (redC.dispatchedOffers ?? []).find(
        (row: any) => String(row.riderId) === RIDERS.negative.riderId,
      );
      expect(offerC, `no offer for ${RIDERS.negative.riderId} after release`).toBeTruthy();
      await apiRiderAcceptOffer(request, session.accessToken, offerC.offerId);
      const ping1 = await apiRiderLocationPing(request, session.accessToken, {
        lat: BLR.pickup.lat,
        lng: BLR.pickup.lng,
        seq: 1,
        jobId: jobC.jobId,
        deviceId,
      });
      expect(ping1.body?.accepted, `ping rejected: ${JSON.stringify(ping1.body)}`).toBe(true);
      expect((await apiRiderArrive(request, session.accessToken, jobC.jobId, 'pickup', BLR.pickup, 8)).status).toBe(200);
      expect(
        (
          await apiRiderPickupVerify(request, session.accessToken, jobC.jobId, {
            otp: JOB_OTP,
            photoIds: ['pickup_photo_1'],
            sealIntact: true,
          })
        ).status,
      ).toBe(200);

      const cancelC = await publicCancelBooking(request, jobC.jobId, jobC.trackingToken, 'changed_plan');
      expect(cancelC.status).toBe(409);
      expect(cancelC.body?.code).toBe('CANCELLATION_NOT_ALLOWED');
      expect((await apiTracking(request, jobC.trackingToken)).body?.status).toBe('in_transit');

      // Complete the refused-cancel job so the rider is released cleanly.
      const ping2 = await apiRiderLocationPing(request, session.accessToken, {
        lat: BLR.pickup.lat,
        lng: BLR.pickup.lng,
        seq: 2,
        jobId: jobC.jobId,
        deviceId,
      });
      expect(ping2.body?.accepted, `drop ping rejected: ${JSON.stringify(ping2.body)}`).toBe(true);
      expect((await apiRiderArrive(request, session.accessToken, jobC.jobId, 'drop', BLR.pickup, 8)).status).toBe(200);
      const deliverC = await apiRiderDeliverVerify(request, session.accessToken, jobC.jobId, {
        otp: JOB_OTP,
        photoIds: ['drop_photo_1'],
        signatureId: 'signature_ref_1',
        receiverName: 'Asha Rao',
      });
      expect(deliverC.status, JSON.stringify(deliverC.body)).toBe(200);
      expect(deliverC.body?.status).toBe('delivered');
      openJobId = '';
      openTrackingToken = '';
    } finally {
      if (openJobId && openTrackingToken) {
        await publicCancelBooking(request, openJobId, openTrackingToken, 'changed_plan').catch(
          () => undefined,
        );
      }
      await apiRiderOffline(request, session.accessToken).catch(() => undefined);
    }
  });

  test('security boundaries, auth-scoped masked chat/call, COD-off fail-closed, and missing-token/missing-key refusals', async ({
    request,
  }) => {
    test.setTimeout(120_000);
    const deviceId = 'e2e-security-device';
    const session = await apiRiderSession(request, RIDERS.security.phone, deviceId);
    let jobId = '';
    let trackingToken = '';
    let jobNumber = '';
    try {
      // Admin endpoints: no bearer / wrong-namespace bearer rejected.
      const adminNoAuth = await request.get(`${API_BASE}/admin/delivery/jobs`);
      expect(adminNoAuth.status()).toBe(401);
      const adminRiderToken = await request.get(`${API_BASE}/admin/delivery/jobs`, {
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      expect([401, 403]).toContain(adminRiderToken.status());

      // Rider namespace: no bearer rejected.
      const riderNoAuth = await request.get(`${API_BASE}/rider/offers?companyId=${COMPANY_ID}`);
      expect(riderNoAuth.status()).toBe(401);

      // Book a real job for public-action auth checks.
      const booking = await createDeliveryBookingApi(request, {
        ...HOP,
        description: `E2E security ${Date.now().toString(36)}`,
      });
      jobId = booking.jobId;
      trackingToken = booking.trackingToken;
      jobNumber = booking.jobNumber;

      // Public action without tracking token is refused; job stays booked.
      const noTokenCancel = await request.post(
        `${API_BASE}/public/marketplace/delivery/bookings/${encodeURIComponent(jobId)}/cancel`,
        {
          headers: { 'Idempotency-Key': `e2e-notoken-${Date.now().toString(36)}` },
          data: { reason: 'changed_plan' },
        },
      );
      expect([400, 401, 403]).toContain(noTokenCancel.status());
      expect((await apiTracking(request, trackingToken)).body?.status).toBe('booked');

      // Public rate without Idempotency-Key is refused with no rating written.
      const noKeyRate = await request.post(
        `${API_BASE}/public/marketplace/delivery/bookings/${encodeURIComponent(jobId)}/rate?token=${encodeURIComponent(trackingToken)}`,
        { data: { rating: 5 } },
      );
      expect(noKeyRate.status(), await noKeyRate.text()).toBe(400);
      const jobAfterNoKey = await adminJob(request, jobId);
      expect(jobAfterNoKey.status).toBe('booked');

      // Cross-rider IDOR: a different rider cannot read this job (404, no job data leak).
      const idor = await request.get(
        `${API_BASE}/rider/jobs/${encodeURIComponent(jobId)}?companyId=${COMPANY_ID}`,
        { headers: { Authorization: `Bearer ${session.accessToken}` } },
      );
      expect(idor.status()).toBe(404);
      const idorText = await idor.text();
      expect(idorText).not.toContain(jobNumber);
      expect(idorText).not.toContain(booking.phone);

      // Masked chat/call routes are implemented and rider/tenant access-scoped:
      // an unassigned rider gets 404 (no job existence/data leak) and no bearer gets 401.
      const chatNoAuth = await request.get(
        `${API_BASE}/rider/jobs/${encodeURIComponent(jobId)}/chat?companyId=${COMPANY_ID}`,
      );
      expect(chatNoAuth.status()).toBe(401);
      const callNoAuth = await request.post(
        `${API_BASE}/rider/jobs/${encodeURIComponent(jobId)}/call-session?companyId=${COMPANY_ID}`,
        {
          headers: { 'Idempotency-Key': `e2e-call-noauth-${Date.now().toString(36)}` },
          data: {},
        },
      );
      expect(callNoAuth.status()).toBe(401);
      const chat = await request.get(
        `${API_BASE}/rider/jobs/${encodeURIComponent(jobId)}/chat?companyId=${COMPANY_ID}`,
        { headers: { Authorization: `Bearer ${session.accessToken}` } },
      );
      expect(chat.status(), 'unassigned rider must not read job chat').toBe(404);
      expect(await chat.text()).not.toContain(jobNumber);
      const callSession = await request.post(
        `${API_BASE}/rider/jobs/${encodeURIComponent(jobId)}/call-session?companyId=${COMPANY_ID}`,
        {
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            'Idempotency-Key': `e2e-call-${Date.now().toString(36)}`,
          },
          data: { purpose: 'pickup' },
        },
      );
      expect(callSession.status(), 'unassigned rider must not create masked call session').toBe(404);
      const callText = await callSession.text();
      expect(callText).not.toContain(jobNumber);
      expect(callText).not.toContain(booking.phone);
      const chatSend = await request.post(
        `${API_BASE}/rider/jobs/${encodeURIComponent(jobId)}/chat?companyId=${COMPANY_ID}`,
        {
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            'Idempotency-Key': `e2e-chat-${Date.now().toString(36)}`,
          },
          data: { text: 'Should not be stored' },
        },
      );
      expect(chatSend.status(), 'unassigned rider must not send chat').toBe(404);

      // COD is disabled by decision D7: booking with cod fails closed and creates no job.
      const quote = await apiQuote(request, HOP);
      expect(quote.status, JSON.stringify(quote.body)).toBe(200);
      const codBook = await apiBookFromQuote(request, quote.body.quoteToken, {
        ...HOP,
        description: 'E2E COD off',
        paymentMode: 'cod',
      });
      expect(codBook.status, JSON.stringify(codBook.body)).toBeGreaterThanOrEqual(400);
      expect(codBook.status).toBeLessThan(500);
      expect(JSON.stringify(codBook.body ?? {})).toMatch(/cod|cash|disabled|not (enabled|supported|available)/i);
      expect(codBook.body?.jobId).toBeUndefined();

      // Clean up the booked job through the real cancel route.
      const cleanup = await publicCancelBooking(request, jobId, trackingToken, 'changed_plan');
      expect(cleanup.status, JSON.stringify(cleanup.body)).toBe(200);
      expect(cleanup.body?.status).toBe('cancelled_by_customer');
      jobId = '';
      trackingToken = '';
    } finally {
      if (jobId && trackingToken) {
        await publicCancelBooking(request, jobId, trackingToken, 'changed_plan').catch(() => undefined);
      }
    }
  });
});
