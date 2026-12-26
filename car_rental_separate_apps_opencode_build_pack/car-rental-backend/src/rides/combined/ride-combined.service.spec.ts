import { createInMemoryModel } from '../rides/ride-test.models';
import { CombinedAssignmentService } from './combined-assignment.service';
import { RideCombinedService } from './ride-combined.service';

const NOW = new Date('2026-12-23T07:00:00.000Z');
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_ENABLED: 'true',
  RIDES_COMBINED_PARCEL_ENABLED: 'true',
  RIDES_GATEWAY_PROVIDER: 'dev',
};
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1', userId: 'user_1', phone: '9876543210' } as any;
const OTHER = { companyId: 'comp_a', customerId: 'cust_2', userId: 'user_2' } as any;

function setup() {
  const combined = createInMemoryModel({
    name: 'combined_bookings',
    unique: [
      { name: 'ux_combined_bookings_combined_id', fields: ['combinedId'] },
      { name: 'ux_combined_bookings_company_ride', fields: ['companyId', 'rideId'] },
      { name: 'ux_combined_bookings_company_job', fields: ['companyId', 'jobId'] },
    ],
  });
  const rides = createInMemoryModel({
    name: 'rides',
    unique: [{ name: 'ux_rides_ride_id', fields: ['rideId'] }],
  });
  const jobs = createInMemoryModel({
    name: 'deliveryjobs',
    unique: [],
  });
  const assignments = createInMemoryModel({
    name: 'delivery_assignments',
    unique: [{ name: 'ux_delivery_assignments_assignment_id', fields: ['assignmentId'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const jobsState = {
    transitionJob: jest.fn(async (input: any) => {
      const job = jobs.rows.find((row) => row.jobId === input.jobId);
      if (!job) throw new Error('job missing');
      if (input.from && String(job.status) !== input.from) {
        throw new Error(`invalid transition from ${String(job.status)} to ${input.to}`);
      }
      job.status = input.to;
      if (input.patch?.assignment) job.assignment = { ...input.patch.assignment };
      job.version = Number(job.version ?? 0) + 1;
      return { ...job };
    }),
  } as any;
  const assignmentService = new CombinedAssignmentService(
    combined.model,
    jobs.model,
    assignments.model,
    rides.model,
    jobsState,
    audit as any,
  );
  function makeCombinedService() {
    const rideQuotes = {
      createQuote: jest.fn(async (input: any) => ({
        quoteId: 'rq_1',
        quoteToken: 'ride-token-1234567890',
        expiresAt: new Date(NOW.getTime() + 300_000).toISOString(),
        vehicleClass: input.vehicleClass,
        distanceKm: 8,
        durationMin: 20,
        approximate: false,
        payableTotalPaise: 18500,
        discountAppliedPaise: 1500,
        fare: { totalChargePaise: 20000, fareSubtotalPaise: 18000 },
      })),
      verifyQuoteToken: jest.fn(async () => ({
        quoteId: 'rq_1',
        quoteToken: 'ride-token-1234567890',
        companyId: 'comp_a',
        vehicleClass: 'CAB_SUV',
        fare: { totalChargePaise: 20000 },
        discountAppliedPaise: 1500,
        payableTotalPaise: 18500,
      })),
    } as any;
    const deliveryQuotes = {
      createQuote: jest.fn(async (input: any) => ({
        quoteId: 'dq_1',
        quoteToken: 'parcel-token-1234567890',
        expiresAt: new Date(NOW.getTime() + 300_000).toISOString(),
        vehicleClass: input.vehicleClass,
        distanceKm: 8,
        durationMin: 25,
        approximate: false,
        total: 139.24,
        lineItems: [{ code: 'base', label: 'Base', amount: 139.24 }],
      })),
      verifyQuoteToken: jest.fn(async () => ({
        quoteId: 'dq_1',
        companyId: 'comp_a',
        vehicleClass: '3W',
        parcel: { category: 'small_parcel', weightKg: 5 },
        total: 139.24,
      })),
    } as any;
    const rideCreate = {
      createRide: jest.fn(async () => {
        await rides.model.create({
          rideId: 'rd_1',
          companyId: 'comp_a',
          customerId: 'cust_1',
          status: 'searching_driver',
          paymentMode: 'online',
          version: 0,
        });
        return { rideId: 'rd_1', status: 'searching_driver' };
      }),
    } as any;
    const rideDispatch = {
      startDispatch: jest.fn(async () => ({ status: 'searching_driver' })),
    } as any;
    const rideCancel = {
      cancelByCustomer: jest.fn(async () => {
        const ride = rides.rows.find((row) => row.rideId === 'rd_1');
        if (ride) ride.status = 'cancelled_by_customer';
        return { status: 'cancelled_by_customer' };
      }),
    } as any;
    const deliveryBooking = {
      book: jest.fn(async () => {
        await jobs.model.create({
          jobId: 'job_1',
          companyId: 'comp_a',
          status: 'booked',
          parcel: { category: 'small_parcel', weightKg: 5 },
          pricingSnapshot: { payoutPreview: 68.5 },
          tracking: {
            issuedAt: NOW.toISOString(),
            expiresAt: new Date(NOW.getTime() + 3_600_000).toISOString(),
            tokenHash: 'hash_1',
            revokedAt: null,
          },
          version: 0,
        });
        return { jobId: 'job_1', status: 'booked' };
      }),
    } as any;
    const tracking = {
      reissueFromStored: jest.fn(() => ({
        token: 'track-token',
        trackingUrl: 'https://wheelhouse.test/track/track-token',
        tokenHash: 'hash_1',
      })),
    } as any;
    const service = new RideCombinedService(
      combined.model,
      rides.model,
      jobs.model,
      assignments.model,
      rideQuotes,
      deliveryQuotes,
      rideCreate,
      rideDispatch,
      rideCancel,
      deliveryBooking,
      tracking,
      jobsState,
      audit as any,
    );
    return {
      service,
      rideQuotes,
      deliveryQuotes,
      rideCreate,
      rideDispatch,
      rideCancel,
      deliveryBooking,
      tracking,
    };
  }
  return { combined, rides, jobs, assignments, audit, jobsState, assignmentService, makeCombinedService };
}

async function errorOf(promise: Promise<any>) {
  try {
    await promise;
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? (error.getResponse() as any) : error,
    };
  }
  throw new Error('Expected promise to reject');
}

async function seedLinkedTrip(h: ReturnType<typeof setup>) {
  await h.rides.model.create({
    rideId: 'rd_1',
    companyId: 'comp_a',
    status: 'searching_driver',
    paymentMode: 'online',
    version: 0,
  });
  await h.jobs.model.create({
    jobId: 'job_1',
    companyId: 'comp_a',
    status: 'searching_rider',
    parcel: { category: 'small_parcel', weightKg: 5 },
    pricingSnapshot: { payoutPreview: 68.5 },
    tracking: {
      issuedAt: NOW.toISOString(),
      expiresAt: new Date(NOW.getTime() + 3_600_000).toISOString(),
      tokenHash: 'hash_1',
      revokedAt: null,
    },
    version: 0,
  });
  return h.combined.model.create({
    combinedId: 'rcb_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    customerUserId: 'user_1',
    rideId: 'rd_1',
    jobId: 'job_1',
    status: 'searching_captain',
    rideStatus: 'searching_driver',
    parcelStatus: 'searching_rider',
    fareBreakdown: {
      currency: 'INR',
      ridePayablePaise: 18500,
      fareBeforeDiscountPaise: 20000,
      rideDiscountPaise: 1500,
      parcelTotalPaise: 13924,
      combinedTotalPaise: 32424,
      pricingRule: 'additive_locked_legs',
      disclosure: 'sum',
    },
    sequence: [],
    policy: {},
    timeline: [{ status: 'created', at: NOW.toISOString() }],
    version: 0,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

describe('Ride + Parcel combined (P2.2)', () => {
  it('bundles ride + parcel quotes into an additive breakdown and enforces combined eligibility', async () => {
    const h = setup();
    const { service, rideQuotes, deliveryQuotes } = h.makeCombinedService();
    const res = await service.quote(
      CUSTOMER,
      {
        pickup: { lat: 17.44, lng: 78.38, label: 'Hitech City', pincode: '500081' },
        drop: { lat: 17.41, lng: 78.44, label: 'Banjara Hills', pincode: '500034' },
        vehicleClass: 'CAB_SUV',
        paymentMode: 'online',
        parcel: { category: 'small_parcel', weightKg: 5, description: 'Books' },
      },
      { now: NOW, env: ENV },
    );
    expect(res.breakdown).toMatchObject({
      ridePayablePaise: 18500,
      parcelTotalPaise: 13924,
      combinedTotalPaise: 32424,
      pricingRule: 'additive_locked_legs',
    });
    expect(res).toMatchObject({
      capacityKg: 35,
      deliveryVehicleClass: '3W',
      combinedQuote: { rideQuoteToken: 'ride-token-1234567890', parcelQuoteToken: 'parcel-token-1234567890' },
    });
    expect(res.sequence.map((s: any) => s.key)).toEqual([
      'ride_pickup',
      'parcel_pickup',
      'ride_drop',
      'parcel_delivery',
    ]);
    expect(rideQuotes.createQuote).toHaveBeenCalledWith(
      expect.objectContaining({ vehicleClass: 'CAB_SUV', paymentMode: 'online' }),
      expect.objectContaining({ customer: { companyId: 'comp_a', customerId: 'cust_1' } }),
    );
    expect(deliveryQuotes.createQuote).toHaveBeenCalledWith(
      expect.objectContaining({ vehicleClass: '3W' }),
      expect.objectContaining({ companyId: 'comp_a' }),
    );

    // Bike can't carry a combined parcel; heavy parcel fails capacity; missing pincode fails.
    const bike = await errorOf(
      service.quote(
        CUSTOMER,
        {
          pickup: { lat: 17.44, lng: 78.38, pincode: '500081' },
          drop: { lat: 17.41, lng: 78.44, pincode: '500034' },
          vehicleClass: 'BIKE',
          parcel: { weightKg: 2 },
        },
        { now: NOW, env: ENV },
      ),
    );
    expect(bike.status).toBe(422);
    expect(bike.body.code).toBe('RIDE_COMBINED_VEHICLE_NOT_ELIGIBLE');
    const heavy = await errorOf(
      service.quote(
        CUSTOMER,
        {
          pickup: { lat: 17.44, lng: 78.38, pincode: '500081' },
          drop: { lat: 17.41, lng: 78.44, pincode: '500034' },
          vehicleClass: 'CAB_ECONOMY',
          parcel: { weightKg: 14 },
        },
        { now: NOW, env: ENV },
      ),
    );
    expect(heavy.status).toBe(422);
    expect(heavy.body.code).toBe('RIDE_COMBINED_PARCEL_TOO_HEAVY');
    const noPin = await errorOf(
      service.quote(
        CUSTOMER,
        {
          pickup: { lat: 17.44, lng: 78.38, label: 'No pin' },
          drop: { lat: 17.41, lng: 78.44, label: 'No pin' },
          vehicleClass: 'CAB_MINI',
          parcel: { weightKg: 2 },
        },
        { now: NOW, env: ENV },
      ),
    );
    expect(noPin.status).toBe(400);
    expect(noPin.body.reasonCode).toBe('PINCODE_REQUIRED');
    const off = await errorOf(
      service.quote(
        CUSTOMER,
        {
          pickup: { lat: 17.44, lng: 78.38, pincode: '500081' },
          drop: { lat: 17.41, lng: 78.44, pincode: '500034' },
          vehicleClass: 'CAB_MINI',
          parcel: { weightKg: 2 },
        },
        { now: NOW, env: { ...ENV, RIDES_COMBINED_PARCEL_ENABLED: 'false' } },
      ),
    );
    expect(off.status).toBe(503);
    expect(off.body.flag).toBe('RIDES_COMBINED_PARCEL_ENABLED');
  });

  it('creates both legs linked, defers dispatch until linked, and derives completion only when both legs verify', async () => {
    const h = setup();
    const { service, rideCreate, deliveryBooking, rideDispatch, rideCancel } = h.makeCombinedService();
    const created = await service.create(
      CUSTOMER,
      {
        rideQuoteToken: 'ride-token-1234567890',
        parcelQuoteToken: 'parcel-token-1234567890',
        contact: { name: 'Asha', phone: '9876543210' },
        termsAccepted: true,
        paymentMode: 'online',
      },
      { now: NOW, env: ENV },
    );
    expect(created).toMatchObject({
      rideId: 'rd_1',
      jobId: 'job_1',
      status: 'searching_captain',
      rideStatus: 'searching_driver',
      parcelStatus: 'searching_rider',
      fareBreakdown: { combinedTotalPaise: 32424 },
    });
    expect(rideCreate.createRide).toHaveBeenCalledWith(
      CUSTOMER,
      { quoteToken: 'ride-token-1234567890', paymentMode: 'online' },
      expect.objectContaining({ skipDispatch: true }),
    );
    expect(deliveryBooking.book).toHaveBeenCalledWith(
      expect.objectContaining({
        quoteToken: 'parcel-token-1234567890',
        paymentMode: 'prepaid',
        contact: expect.objectContaining({ name: 'Asha', phone: '9876543210' }),
      }),
      expect.objectContaining({ skipAutoDispatch: true, companyId: 'comp_a' }),
    );
    expect(rideDispatch.startDispatch).toHaveBeenCalledTimes(1);
    expect(rideCancel.cancelByCustomer).not.toHaveBeenCalled();
    // Linked documents carry the combined summaries (offer snapshot + captain active view).
    expect(h.rides.rows[0].combined).toMatchObject({
      combinedId: created.combinedId,
      jobId: 'job_1',
      parcel: { category: 'small_parcel', weightKg: 5 },
    });
    expect(h.jobs.rows[0]).toMatchObject({ combinedId: created.combinedId, status: 'searching_rider' });

    // Ride completed alone is NOT completed; parcel must be delivered too.
    h.rides.rows[0].status = 'completed';
    h.rides.rows[0].completedAt = NOW;
    h.jobs.rows[0].status = 'in_transit';
    h.jobs.rows[0].proofOfPickup = { otpVerified: true };
    const waiting = await service.getCombined(CUSTOMER, 'rd_1', { now: NOW, env: ENV });
    expect(waiting).toMatchObject({
      status: 'ride_completed_waiting_parcel',
      rideStatus: 'completed',
      parcelStatus: 'in_transit',
    });
    expect(waiting.steps[3].status).toBe('active');
    expect(h.combined.rows[0].status).toBe('ride_completed_waiting_parcel');

    // Parcel delivered alone after ride completed => completed.
    h.jobs.rows[0].status = 'delivered';
    const done = await service.getCombined(CUSTOMER, 'rd_1', { now: NOW, env: ENV });
    expect(done).toMatchObject({
      status: 'completed',
      rideStatus: 'completed',
      parcelStatus: 'delivered',
      parcel: { trackingToken: 'track-token' },
    });
    expect(done.steps.every((step: any) => step.status === 'completed')).toBe(true);
    expect(h.combined.rows[0].status).toBe('completed');

    // Non-owner cannot view.
    const forbidden = await errorOf(service.getCombined(OTHER, 'rd_1', { now: NOW, env: ENV }));
    expect(forbidden.status).toBe(403);
  });

  it('derives partial failure states and cancels both legs only before pickup', async () => {
    const h = setup();
    const { service, rideCancel } = h.makeCombinedService();
    await service.create(
      CUSTOMER,
      {
        rideQuoteToken: 'ride-token-1234567890',
        parcelQuoteToken: 'parcel-token-1234567890',
        contact: { name: 'Asha', phone: '9876543210' },
        termsAccepted: true,
      },
      { now: NOW, env: ENV },
    );
    const cancelled = await service.cancelCombined(CUSTOMER, 'rd_1', { now: NOW, env: ENV });
    expect(cancelled).toMatchObject({ status: 'cancelled' });
    expect(rideCancel.cancelByCustomer).toHaveBeenCalledTimes(1);
    expect(h.jobs.rows[0].status).toBe('cancelled_by_customer');
    const replay = await service.cancelCombined(CUSTOMER, 'rd_1', { now: NOW, env: ENV });
    expect(replay).toMatchObject({ status: 'cancelled', replayed: true });

    // Once started, cancel is rejected with the partial-failure policy.
    const h2 = setup();
    const m2 = h2.makeCombinedService();
    await m2.service.create(
      CUSTOMER,
      {
        rideQuoteToken: 'ride-token-1234567890',
        parcelQuoteToken: 'parcel-token-1234567890',
        contact: { name: 'Asha', phone: '9876543210' },
        termsAccepted: true,
      },
      { now: NOW, env: ENV },
    );
    h2.rides.rows[0].status = 'in_progress';
    h2.rides.rows[0].startedAt = NOW;
    const started = await errorOf(
      m2.service.cancelCombined(CUSTOMER, 'rd_1', { now: NOW, env: ENV }),
    );
    expect(started.status).toBe(409);
    expect(started.body).toMatchObject({
      code: 'RIDE_COMBINED_ALREADY_STARTED',
      reasonCode: 'PARTIAL_FAILURE_POLICY_APPLIES',
    });

    // Ride completed + parcel failed => partially_completed.
    h2.rides.rows[0].status = 'completed';
    h2.jobs.rows[0].status = 'failed';
    const partial = await m2.service.getCombined(CUSTOMER, 'rd_1', { now: NOW, env: ENV });
    expect(partial).toMatchObject({ status: 'partially_completed' });
  });

  it('binds the parcel job to the same captain on ride accept and guards the sequential OTP order', async () => {
    const h = setup();
    const seeded = await seedLinkedTrip(h);
    // Before ride pickup: parcel pickup guard blocks.
    const earlyPickup = await errorOf(
      h.assignmentService.assertParcelPickupAllowed({ companyId: 'comp_a', jobId: 'job_1' }),
    );
    expect(earlyPickup.status).toBe(409);
    expect(earlyPickup.body.reasonCode).toBe('COMBINED_RIDE_PICKUP_REQUIRED');

    // Ride accepted -> parcel bound to same rider with assignment + lease.
    const bound = await h.assignmentService.onRideAccepted({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      rideAssignmentId: 'rasgn_1',
      vehicleId: 'veh_1',
      now: NOW,
      env: ENV,
    });
    expect(bound).toMatchObject({
      status: 'assigned',
      riderId: 'rider_1',
      rideAssignmentId: 'rasgn_1',
    });
    expect(bound.deliveryAssignmentId).toMatch(/^dasn_comb_/);
    expect(h.assignments.rows).toHaveLength(1);
    expect(h.assignments.rows[0]).toMatchObject({
      jobId: 'job_1',
      riderId: 'rider_1',
      status: 'assigned',
      isActive: true,
    });
    expect(h.jobs.rows[0]).toMatchObject({
      status: 'rider_assigned',
      assignment: {
        assignmentId: bound.deliveryAssignmentId,
        riderId: 'rider_1',
        leaseToken: expect.any(String),
      },
    });
    // Idempotent replay does not create a second assignment.
    const replay = await h.assignmentService.onRideAccepted({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      rideAssignmentId: 'rasgn_1',
      now: NOW,
      env: ENV,
    });
    expect(replay.deliveryAssignmentId).toBe(bound.deliveryAssignmentId);
    expect(h.assignments.rows).toHaveLength(1);

    // Ride pickup verified (in_progress) -> parcel pickup allowed.
    h.rides.rows[0].status = 'in_progress';
    h.rides.rows[0].startedAt = NOW;
    h.rides.rows[0].pickupOtpVerifiedAt = NOW;
    const allowPickup = await h.assignmentService.assertParcelPickupAllowed({
      companyId: 'comp_a',
      jobId: 'job_1',
    });
    expect(allowPickup).toBeTruthy();
    // Drop OTP before parcel pickup is blocked (sequential stops).
    const earlyDrop = await errorOf(
      h.assignmentService.assertRideDropAllowed({ companyId: 'comp_a', rideId: 'rd_1' }),
    );
    expect(earlyDrop.status).toBe(409);
    expect(earlyDrop.body.reasonCode).toBe('COMBINED_PARCEL_PICKUP_REQUIRED');
    await h.assignmentService.markParcelPickedUp({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: NOW,
    });
    await h.assignmentService.assertRideDropAllowed({ companyId: 'comp_a', rideId: 'rd_1' });

    // Parcel delivery before ride completion is blocked.
    const earlyDeliver = await errorOf(
      h.assignmentService.assertParcelDeliveryAllowed({ companyId: 'comp_a', jobId: 'job_1' }),
    );
    expect(earlyDeliver.status).toBe(409);
    expect(earlyDeliver.body.reasonCode).toBe('COMBINED_RIDE_DROP_REQUIRED');
    h.rides.rows[0].status = 'completed';
    await h.assignmentService.assertParcelDeliveryAllowed({ companyId: 'comp_a', jobId: 'job_1' });
    // Job DTO summary for captain UI.
    expect(await h.assignmentService.getForJob('comp_a', 'job_1')).toMatchObject({
      combinedId: 'rcb_1',
      rideId: 'rd_1',
      status: 'assigned',
    });
    expect(seeded.combinedId).toBe('rcb_1');
    expect((await h.assignmentService.getByRideId('comp_a', 'rd_1')).combinedId).toBe('rcb_1');
  });
});
