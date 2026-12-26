import { test, expect } from '@playwright/test';
import {
  API_BASE,
  BLR,
  COMPANY_ID,
  RIDERS,
  adminAuthHeaders,
  adminRedispatch,
  apiRiderAcceptOffer,
  apiRiderArrive,
  apiRiderDeliverVerify,
  apiRiderLocationPing,
  apiRiderOffline,
  apiRiderOnline,
  apiRiderPickupVerify,
  apiRiderSession,
  apiTracking,
  createDeliveryBookingApi,
  publicCancelBooking,
} from './helpers/realtime-e2e';

/**
 * Phase 5 integrated four-gaps E2E (real backend + seeded scratch DB).
 *
 * One API-level journey proves the four closed gaps work together without
 * browser mocks:
 *  - Phase 2 login-to-book: anonymous portal booking 401 + retired guest route
 *    404; verified seeded customer books through the authenticated portal.
 *  - Phase 1 vehicle CBM: seeded active vehicle has positive capacityCbm;
 *    creating a vehicle without CBM and patching CBM to zero are rejected.
 *  - Phase 4 masked-call boundary: open job call-session returns 201 with the
 *    non-production stub provider (devMode:true, non-dialable placeholder, no
 *    raw customer/rider phone). Production/none fail-closed is unit-covered.
 *  - Phase 3 milestones/incentives: real completedJobs increments by one;
 *    summary/achieved counts stay consistent; delivery alone creates no
 *    automatic incentive entry; an admin-credited incentive appears in the
 *    rider's real incentives list.
 */
const HOP = {
  pinA: BLR.pinA,
  areaA: 'MG Road',
  pinB: BLR.pinA,
  areaB: 'Tasker Town',
};

test('four-gaps integration (real backend): login-to-book, CBM vehicle, masked call boundary, milestones/incentive', async ({
  request,
}) => {
  test.setTimeout(180_000);
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const rider = RIDERS.bengaluru;
  const deviceId = `e2e-four-gaps-${runId}`;
  const session = await apiRiderSession(request, rider.phone, deviceId);
  let booking: Awaited<ReturnType<typeof createDeliveryBookingApi>> | null = null;
  let delivered = false;

  const auth = { Authorization: `Bearer ${session.accessToken}` };
  const stripeHeaders = (extra: Record<string, string> = {}) => ({
    ...auth,
    'Idempotency-Key': `e2e-four-gaps-${runId}-${Math.random().toString(36).slice(2, 8)}`,
    ...extra,
  });

  try {
    // ---------- Phase 2: login-to-book gate ----------
    const anonBook = await request.post(`${API_BASE}/portal/marketplace/delivery/book`, {
      headers: { 'Idempotency-Key': `e2e-four-gaps-anon-${runId}` },
      data: {
        quoteToken: 'x'.repeat(24),
        contact: { name: 'Asha Rao', phone: '9876543210' },
        termsAccepted: true,
        paymentMode: 'prepaid',
      },
    });
    expect(anonBook.status()).toBe(401);
    const retiredGuest = await request.post(
      `${API_BASE}/public/marketplace/delivery/book?companyId=${COMPANY_ID}`,
      {
        headers: { 'Idempotency-Key': `e2e-four-gaps-guest-${runId}` },
        data: {},
      },
    );
    expect(retiredGuest.status()).toBe(404);

    // ---------- Phase 1: vehicle CBM invariant ----------
    const vehiclesRes = await request.get(`${API_BASE}/rider/vehicles?companyId=${COMPANY_ID}`, {
      headers: auth,
    });
    expect(vehiclesRes.status(), await vehiclesRes.text()).toBe(200);
    const vehicles = await vehiclesRes.json();
    const activeVehicle = (Array.isArray(vehicles) ? vehicles : []).find(
      (row: any) => Number(row?.capacityCbm) > 0,
    );
    expect(activeVehicle, 'seeded rider must have an active vehicle with capacityCbm').toBeTruthy();
    expect(Number(activeVehicle.capacityCbm)).toBeGreaterThan(0);

    const missingCbm = await request.post(`${API_BASE}/rider/vehicles?companyId=${COMPANY_ID}`, {
      headers: stripeHeaders(),
      data: {
        vehicleClass: '2W',
        registrationNumber: 'KA01ZZ0001',
        capacityKg: 25,
      },
    });
    expect(missingCbm.status()).toBe(400);
    expect(JSON.stringify(await missingCbm.json())).toMatch(/capacityCbm/i);

    const zeroCbmPatch = await request.patch(
      `${API_BASE}/rider/vehicles/${encodeURIComponent(activeVehicle.vehicleId)}?companyId=${COMPANY_ID}`,
      {
        headers: stripeHeaders(),
        data: { capacityCbm: 0 },
      },
    );
    expect(zeroCbmPatch.status()).toBe(400);

    // ---------- Phase 3 baseline: real rider counters + no synthetic incentives ----------
    const [beforeMilestonesRes, beforeSummaryRes, beforeIncentivesRes] = await Promise.all([
      request.get(`${API_BASE}/rider/milestones`, { headers: auth }),
      request.get(`${API_BASE}/rider/earnings/summary`, { headers: auth }),
      request.get(`${API_BASE}/rider/incentives?page=1&limit=100`, { headers: auth }),
    ]);
    expect(beforeMilestonesRes.status(), await beforeMilestonesRes.text()).toBe(200);
    expect(beforeSummaryRes.status(), await beforeSummaryRes.text()).toBe(200);
    expect(beforeIncentivesRes.status(), await beforeIncentivesRes.text()).toBe(200);
    const beforeMilestones = await beforeMilestonesRes.json();
    const beforeSummary = await beforeSummaryRes.json();
    const beforeIncentives = await beforeIncentivesRes.json();
    const beforeCompleted = Number(beforeMilestones.summary?.completedJobs);
    expect(beforeCompleted).toBeGreaterThanOrEqual(20);
    expect(Number(beforeSummary.completedJobs)).toBe(beforeCompleted);
    expect(beforeMilestones.summary.total).toBe(beforeMilestones.milestones.length);
    expect(beforeMilestones.summary.achieved).toBe(
      beforeMilestones.milestones.filter((item: any) => item.achieved === true).length,
    );
    expect(Array.isArray(beforeIncentives)).toBe(true);
    expect(beforeIncentives.every((entry: any) => entry.type === 'incentive')).toBe(true);
    const beforeIncentiveCount = beforeIncentives.length;

    // ---------- Phase 2 (continued) + Phase 1: verified customer books, CBM rider dispatches ----------
    await apiRiderOnline(request, session.accessToken, BLR.pickup);
    booking = await createDeliveryBookingApi(request, {
      ...HOP,
      description: `Four-gaps integrated ${runId}`,
    });
    expect(booking.jobId).toBeTruthy();
    expect(booking.trackingToken).toBeTruthy();

    const redispatch = await adminRedispatch(
      request,
      booking.jobId,
      `Four-gaps integrated dispatch ${runId}`,
    );
    const offer = (redispatch.dispatchedOffers ?? []).find(
      (row: any) => String(row.riderId) === rider.riderId,
    );
    expect(offer, `CBM rider was not offered the job: ${JSON.stringify(redispatch).slice(0, 1200)}`).toBeTruthy();
    const accept = await apiRiderAcceptOffer(request, session.accessToken, offer.offerId);
    expect(['rider_assigned', 'en_route_pickup']).toContain(String(accept.status));

    // ---------- Phase 4: masked-call provider boundary (stub only, no raw phones) ----------
    const callRes = await request.post(
      `${API_BASE}/rider/jobs/${encodeURIComponent(booking.jobId)}/call-session?companyId=${COMPANY_ID}`,
      {
        headers: stripeHeaders(),
        data: { purpose: 'pickup' },
      },
    );
    expect(callRes.status(), await callRes.text()).toBe(201);
    const callBody = await callRes.json();
    expect(callBody).toMatchObject({
      maskedNumber: '+910000000000',
      purpose: 'pickup',
      provider: 'stub-masked-call',
      devMode: true,
    });
    expect(String(callBody.callSessionId || '')).toMatch(/^call_/);
    expect(String(callBody.expiresAt || '').length).toBeGreaterThan(10);
    const callJson = JSON.stringify(callBody);
    expect(callJson).not.toContain(booking.phone);
    expect(callJson).not.toContain(rider.phone);

    // ---------- Complete the real delivery (used by Phase 3 counters) ----------
    // Use current-epoch sequences so pings stay monotonic even if an earlier
    // realtime spec already advanced this rider's lastSeq in the shared DB.
    const seqBase = Date.now();
    const pingPickup = await apiRiderLocationPing(request, session.accessToken, {
      lat: BLR.pickup.lat,
      lng: BLR.pickup.lng,
      seq: seqBase,
      jobId: booking.jobId,
      deviceId,
    });
    expect(pingPickup.body?.accepted, JSON.stringify(pingPickup.body)).toBe(true);
    const arrivedPickup = await apiRiderArrive(
      request,
      session.accessToken,
      booking.jobId,
      'pickup',
      BLR.pickup,
      8,
    );
    expect(arrivedPickup.status, JSON.stringify(arrivedPickup.body)).toBe(200);
    expect(arrivedPickup.body?.status).toBe('arrived_pickup');
    const pickup = await apiRiderPickupVerify(request, session.accessToken, booking.jobId, {
      otp: '123456',
      photoIds: ['pickup_photo_1'],
      sealIntact: true,
    });
    expect(pickup.status, JSON.stringify(pickup.body)).toBe(200);
    expect(pickup.body?.status).toBe('in_transit');

    const pingDrop = await apiRiderLocationPing(request, session.accessToken, {
      lat: BLR.pickup.lat,
      lng: BLR.pickup.lng,
      seq: seqBase + 1,
      jobId: booking.jobId,
      deviceId,
    });
    expect(pingDrop.body?.accepted, JSON.stringify(pingDrop.body)).toBe(true);
    const arrivedDrop = await apiRiderArrive(
      request,
      session.accessToken,
      booking.jobId,
      'drop',
      BLR.pickup,
      8,
    );
    expect(arrivedDrop.status, JSON.stringify(arrivedDrop.body)).toBe(200);
    expect(arrivedDrop.body?.status).toBe('arrived_drop');
    const deliveredAck = await apiRiderDeliverVerify(request, session.accessToken, booking.jobId, {
      otp: '123456',
      photoIds: ['drop_photo_1'],
      signatureId: `signature_ref_${runId}`,
      receiverName: 'Asha Rao',
    });
    expect(deliveredAck.status, JSON.stringify(deliveredAck.body)).toBe(200);
    expect(deliveredAck.body?.status).toBe('delivered');
    delivered = true;

    const tracked = await apiTracking(request, booking.trackingToken);
    expect(tracked.status, JSON.stringify(tracked.body)).toBe(200);
    expect(tracked.body?.status).toBe('delivered');

    // ---------- Phase 3 after delivery: real progress, no auto-credit, real admin incentive ----------
    const [afterMilestonesRes, afterSummaryRes, afterIncentivesBeforeCreditRes] =
      await Promise.all([
        request.get(`${API_BASE}/rider/milestones`, { headers: auth }),
        request.get(`${API_BASE}/rider/earnings/summary`, { headers: auth }),
        request.get(`${API_BASE}/rider/incentives?page=1&limit=100`, { headers: auth }),
      ]);
    expect(afterMilestonesRes.status(), await afterMilestonesRes.text()).toBe(200);
    expect(afterSummaryRes.status(), await afterSummaryRes.text()).toBe(200);
    expect(afterIncentivesBeforeCreditRes.status(), await afterIncentivesBeforeCreditRes.text()).toBe(200);
    const afterMilestones = await afterMilestonesRes.json();
    const afterSummary = await afterSummaryRes.json();
    const afterIncentivesBeforeCredit = await afterIncentivesBeforeCreditRes.json();

    expect(afterMilestones.summary.completedJobs).toBe(beforeCompleted + 1);
    expect(Number(afterSummary.completedJobs)).toBe(beforeCompleted + 1);
    expect(afterMilestones.summary.total).toBe(afterMilestones.milestones.length);
    expect(afterMilestones.summary.achieved).toBe(
      afterMilestones.milestones.filter((item: any) => item.achieved === true).length,
    );
    expect(
      afterMilestones.milestones.find((item: any) => item.id === 'lifetime_1')?.achieved,
    ).toBe(true);
    expect(Number.isFinite(Number(afterMilestones.milestones[0]?.progressPct))).toBe(true);
    // Milestones are recognition only: delivering a job must not auto-credit money.
    expect(afterIncentivesBeforeCredit).toHaveLength(beforeIncentiveCount);
    expect(afterIncentivesBeforeCredit.every((entry: any) => entry.type === 'incentive')).toBe(true);

    const incentiveReason = `Four-gaps integrated incentive ${runId}`;
    const incentiveRes = await request.post(
      `${API_BASE}/admin/riders/${encodeURIComponent(rider.riderId)}/incentives`,
      {
        headers: {
          ...(await adminAuthHeaders(request)),
          'Idempotency-Key': `e2e-four-gaps-incentive-${runId}`,
        },
        data: {
          type: 'streak',
          amount: 11,
          reason: incentiveReason,
          referenceId: `four-gaps-${runId}`,
        },
      },
    );
    expect(incentiveRes.status(), await incentiveRes.text()).toBe(201);

    const afterCreditRes = await request.get(`${API_BASE}/rider/incentives?page=1&limit=100`, {
      headers: auth,
    });
    expect(afterCreditRes.status(), await afterCreditRes.text()).toBe(200);
    const afterCredit = await afterCreditRes.json();
    expect(afterCredit).toHaveLength(beforeIncentiveCount + 1);
    expect(afterCredit.every((entry: any) => entry.type === 'incentive')).toBe(true);
    expect(
      afterCredit.find((entry: any) => String(entry.description || '').includes(incentiveReason)),
    ).toMatchObject({
      type: 'incentive',
      amount: 11,
    });
  } finally {
    if (booking && !delivered) {
      await publicCancelBooking(
        request,
        booking.jobId,
        booking.trackingToken,
        'changed_plan',
        `e2e-four-gaps-cleanup-${runId}`,
      ).catch(() => undefined);
    }
    await apiRiderOffline(request, session.accessToken).catch(() => undefined);
  }
});
