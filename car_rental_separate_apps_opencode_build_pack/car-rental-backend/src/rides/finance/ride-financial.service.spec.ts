import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { RideFinancialService } from './ride-financial.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z'); // 12:30 IST
const DAY_KEY = '2026-12-20';

function buildRide(rideId: string, overrides: Record<string, any> = {}) {
  return {
    rideId,
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'CAB_MINI',
    paymentMode: 'online',
    paymentStatus: 'paid',
    amountPaidPaise: 7400,
    rateCardId: 'rc_1',
    rateCardVersion: 2,
    rateCardSnapshot: { rateCardId: 'rc_1', version: 2 },
    appliedSnapshot: { roadKm: 6 },
    assignment: { assignmentId: `asg_${rideId}`, riderId: 'rider_1', vehicleId: 'veh_1', status: 'payment_pending', isActive: true },
    timeline: [{ status: 'payment_pending', at: NOW.toISOString(), actor: { type: 'rider', id: 'rider_1' } }],
    events: [{ seq: 1, rideId, type: 'ride.created', data: {}, sentAt: NOW.toISOString() }],
    version: 4,
    eventSequence: 1,
    completedAt: NOW,
    fareSnapshot: {
      baseFarePaise: 2000,
      distanceFarePaise: 3600,
      timeFarePaise: 1000,
      nightFarePaise: 0,
      waitingFarePaise: 200,
      pickupCompensationPaise: 300,
      extraStopFarePaise: 0,
      fareSubtotalPaise: 7100,
      platformFeePaise: 300,
      platformFeeChargePaise: 300,
      taxPaise: 0,
      passThroughPaise: 0,
      totalChargePaise: 7400,
      currency: 'INR',
    },
    ...overrides,
  };
}

function buildHarness() {
  const financials = createInMemoryModel({
    name: 'ride_financials',
    unique: [{ fields: ['rideId'] }],
  });
  const counters = createInMemoryModel({
    name: 'ride_daily_counters',
    unique: [{ name: 'ux_ride_daily_counters_rider_day', fields: ['riderId', 'istDayKey'] }],
  });
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const assignments = createInMemoryModel({ name: 'ride_assignments' });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RideFinancialService(
    financials.model,
    counters.model,
    rides.model,
    assignments.model,
    availabilities.model,
    audit as any,
  );
  return { service, financials, counters, rides, assignments, availabilities, audit };
}

function errorResponse(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('RideFinancialService commission slabs + immutable financial record (Phase 3.1)', () => {
  it('creates one immutable financial record + daily counter and replays idempotently', async () => {
    const h = buildHarness();
    const first = await h.service.recordRideCompletion({
      ride: buildRide('rd_1'),
      completedAt: NOW,
      env: {},
    });
    expect(first.replayed).toBe(false);
    expect(first.financial).toMatchObject({
      rideId: 'rd_1',
      companyId: 'comp_a',
      riderId: 'rider_1',
      vehicleId: 'veh_1',
      completedAt: NOW,
      istDayKey: DAY_KEY,
      rideNumberToday: 1,
      slabNumber: 1,
      rateBps: 1500,
      rateLocked: true,
      commissionBasePaise: 7100,
      commissionPaise: 1065,
      riderFareNetPaise: 6035,
      totalChargePaise: 7400,
      paymentMode: 'online',
      paymentStatus: 'paid',
    });
    expect(first.counter).toMatchObject({
      riderId: 'rider_1',
      companyId: 'comp_a',
      istDayKey: DAY_KEY,
      completedRides: 1,
      onlineRides: 1,
      cashRides: 0,
      lastRideId: 'rd_1',
    });
    expect(h.financials.rows).toHaveLength(1);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.financial.created',
        entity: 'rides.financial',
        entityId: 'rd_1',
        after: expect.objectContaining({
          rideNumberToday: 1,
          slabNumber: 1,
          rateBps: 1500,
          commissionBasePaise: 7100,
          commissionPaise: 1065,
          riderFareNetPaise: 6035,
        }),
      }),
    );

    // Replay returns original record; counter/audit unchanged.
    const replay = await h.service.recordRideCompletion({
      ride: buildRide('rd_1'),
      completedAt: new Date(NOW.getTime() + 60_000),
      env: {},
    });
    expect(replay.replayed).toBe(true);
    expect(replay.financial.rideNumberToday).toBe(1);
    expect(h.financials.rows).toHaveLength(1);
    expect(h.counters.rows[0].completedRides).toBe(1);
    expect(h.audit.write).toHaveBeenCalledTimes(1);

    const stored = await h.service.getFinancialByRideId('comp_a', 'rd_1');
    expect(stored.financial ?? stored).toBeDefined();
    await expect(h.service.getFinancialByRideId('comp_b', 'rd_1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.getDailyCounter('rider_1', DAY_KEY)).resolves.toMatchObject({ completedRides: 1 });
    await expect(h.service.getDailyCounter('rider_1', '2026-12-21')).resolves.toBeNull();
    await expect(h.service.getFinancialByRideId('', 'rd_1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('assigns marginal v3 slab positions 1..10 = 15%, 11..15 = 12%, 16+ = 10% per driver per IST day', async () => {
    const h = buildHarness();
    const results: any[] = [];
    for (let i = 1; i <= 25; i += 1) {
      results.push(
        await h.service.recordRideCompletion({
          ride: buildRide(`rd_${i}`),
          completedAt: NOW,
          env: {},
        }),
      );
    }
    const financials = h.financials.rows.sort((a, b) => a.rideNumberToday - b.rideNumberToday);
    expect(financials.map((row) => row.rideNumberToday)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(financials.slice(0, 10).every((row) => row.rateBps === 1500 && row.slabNumber === 1)).toBe(true);
    expect(financials.slice(10, 15).every((row) => row.rateBps === 1200 && row.slabNumber === 2)).toBe(true);
    expect(financials.slice(15).every((row) => row.rateBps === 1000 && row.slabNumber === 3)).toBe(true);
    expect(financials[0]).toMatchObject({ commissionPaise: 1065, riderFareNetPaise: 6035 });
    expect(financials[10]).toMatchObject({ commissionPaise: 852, riderFareNetPaise: 6248 });
    expect(financials[15]).toMatchObject({ commissionPaise: 710, riderFareNetPaise: 6390 });
    expect(h.counters.rows).toHaveLength(1);
    expect(h.counters.rows[0]).toMatchObject({ completedRides: 25, onlineRides: 25, cashRides: 0 });

    // Separate driver + separate IST day get independent counters starting at 1 (15%).
    await h.service.recordRideCompletion({
      ride: buildRide('rd_other_driver', {
        paymentMode: 'cash',
        paymentStatus: 'paid',
        amountPaidPaise: 0,
        assignment: { assignmentId: 'asg_od', riderId: 'rider_2', vehicleId: 'veh_2' },
      }),
      completedAt: NOW,
      env: {},
    });
    const otherDriverCounter = h.counters.rows.find((row) => row.riderId === 'rider_2');
    expect(otherDriverCounter).toMatchObject({ completedRides: 1, onlineRides: 0, cashRides: 1 });

    // Next IST day for rider_1 resets the slab position.
    const nextDay = new Date('2026-12-20T18:31:00.000Z'); // 00:01 IST Dec 21
    const nextDayResult = await h.service.recordRideCompletion({
      ride: buildRide('rd_next_day'),
      completedAt: nextDay,
      env: {},
    });
    expect(nextDayResult.financial).toMatchObject({
      istDayKey: '2026-12-21',
      rideNumberToday: 1,
      slabNumber: 1,
      rateBps: 1500,
    });
    const oldCounter = h.counters.rows.find((row) => row.riderId === 'rider_1' && row.istDayKey === DAY_KEY);
    expect(oldCounter.completedRides).toBe(25);
  });

  it('keeps low-fare rides out of the daily slab counter while still charging current slab rate', async () => {
    const h = buildHarness();
    for (let i = 1; i <= 10; i += 1) {
      await h.service.recordRideCompletion({
        ride: buildRide(`rd_q_${i}`),
        completedAt: NOW,
        env: {},
      });
    }
    const lowFare = await h.service.recordRideCompletion({
      ride: buildRide('rd_low_fare', {
        amountPaidPaise: 5_000,
        fareSnapshot: {
          baseFarePaise: 2000,
          distanceFarePaise: 2000,
          timeFarePaise: 700,
          nightFarePaise: 0,
          waitingFarePaise: 0,
          pickupCompensationPaise: 0,
          extraStopFarePaise: 0,
          fareSubtotalPaise: 4700,
          platformFeePaise: 300,
          platformFeeChargePaise: 300,
          taxPaise: 0,
          passThroughPaise: 0,
          totalChargePaise: 5_000,
          currency: 'INR',
        },
      }),
      completedAt: new Date(NOW.getTime() + 1_000),
      env: {},
    });
    expect(lowFare.financial).toMatchObject({
      rideId: 'rd_low_fare',
      rideNumberToday: 10,
      slabNumber: 1,
      rateBps: 1500,
    });
    expect(h.counters.rows[0]).toMatchObject({ completedRides: 10, onlineRides: 11 });
    const nextQualifying = await h.service.recordRideCompletion({
      ride: buildRide('rd_q_11'),
      completedAt: new Date(NOW.getTime() + 2_000),
      env: {},
    });
    expect(nextQualifying.financial).toMatchObject({
      rideId: 'rd_q_11',
      rideNumberToday: 11,
      slabNumber: 2,
      rateBps: 1200,
    });
    expect(h.counters.rows[0]).toMatchObject({ completedRides: 11, onlineRides: 12 });
  });

  it('handles concurrent completions for one driver with unique slab positions and no duplicate records', async () => {
    const h = buildHarness();
    const count = 15;
    const settled = await Promise.all(
      Array.from({ length: count }, (_, index) =>
        h.service.recordRideCompletion({
          ride: buildRide(`rd_conc_${index}`),
          completedAt: NOW,
          env: {},
        }),
      ),
    );
    expect(settled.every((result) => result.replayed === false)).toBe(true);
    expect(h.financials.rows).toHaveLength(count);
    expect(h.financials.rows.map((row) => row.rideNumberToday).sort((a, b) => a - b)).toEqual(
      Array.from({ length: count }, (_, i) => i + 1),
    );
    expect(h.counters.rows[0].completedRides).toBe(count);
    expect(h.financials.rows.filter((row) => row.rateBps === 1500)).toHaveLength(10);
    expect(h.financials.rows.filter((row) => row.rateBps === 1200)).toHaveLength(5);
  });

  it('keeps exactly one financial record + counter increment under concurrent duplicate completion of the same ride', async () => {
    const h = buildHarness();
    const settled = await Promise.all(
      Array.from({ length: 10 }, () =>
        h.service.recordRideCompletion({
          ride: buildRide('rd_same'),
          completedAt: NOW,
          env: {},
        }),
      ),
    );
    expect(settled.filter((result) => result.replayed === false)).toHaveLength(1);
    expect(settled.filter((result) => result.replayed === true)).toHaveLength(9);
    expect(new Set(settled.map((result) => result.financial.rideNumberToday)).size).toBe(1);
    expect(h.financials.rows).toHaveLength(1);
    expect(h.counters.rows).toHaveLength(1);
    expect(h.counters.rows[0].completedRides).toBe(1);
    expect(h.counters.rows[0].onlineRides).toBe(1);
    expect(h.counters.rows[0].cashRides).toBe(0);
  });

  it('completes a payment_pending ride atomically with financial record, assignment release and availability free', async () => {
    const h = buildHarness();
    const ride = buildRide('rd_complete', {
      status: 'payment_pending',
      completedAt: undefined,
    });
    await h.rides.model.create(ride);
    await h.assignments.model.create({
      assignmentId: 'asg_rd_complete',
      companyId: 'comp_a',
      rideId: 'rd_complete',
      riderId: 'rider_1',
      vehicleId: 'veh_1',
      status: 'payment_pending',
      isActive: true,
      version: 2,
    });
    await h.availabilities.model.create({
      riderId: 'rider_1',
      companyId: 'comp_a',
      status: 'BUSY',
      activeJobId: 'rd_complete',
      activeAssignmentId: 'asg_rd_complete',
      version: 3,
    });

    const result = await h.service.completeRideAndRecordFinancial({
      companyId: 'comp_a',
      rideId: 'rd_complete',
      actor: { type: 'rider', id: 'rider_1' },
      now: NOW,
      env: {},
    });
    expect(result.replayed).toBe(false);
    expect(result.financial).toMatchObject({
      rideId: 'rd_complete',
      riderId: 'rider_1',
      completedAt: NOW,
      rideNumberToday: 1,
      slabNumber: 1,
      rateBps: 1500,
      commissionPaise: 1065,
      riderFareNetPaise: 6035,
    });
    expect(result.ride).toMatchObject({
      status: 'completed',
      version: 5,
      completedAt: NOW,
      assignment: expect.objectContaining({
        status: 'completed',
        isActive: false,
        endedAt: NOW.toISOString(),
      }),
    });
    expect(result.ride.timeline.at(-1)).toMatchObject({ status: 'completed' });
    expect(result.ride.events.at(-1)).toMatchObject({
      type: 'ride.state_changed',
      data: expect.objectContaining({ from: 'payment_pending', to: 'completed' }),
    });
    const storedRide = h.rides.rows[0];
    expect(storedRide.status).toBe('completed');
    expect(storedRide.completedAt).toEqual(NOW);
    expect(h.assignments.rows[0]).toMatchObject({
      status: 'completed',
      isActive: false,
      endedAt: NOW,
      version: 3,
    });
    expect(h.availabilities.rows[0]).toMatchObject({ status: 'ONLINE', version: 4 });
    expect(h.availabilities.rows[0].activeJobId).toBeUndefined();
    expect(h.financials.rows).toHaveLength(1);
    expect(h.counters.rows[0].completedRides).toBe(1);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.financial.created', entityId: 'rd_complete' }),
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.ride.transition', entityId: 'rd_complete' }),
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.ride.complete', entityId: 'rd_complete' }),
    );

    // Replay is idempotent: no double counter, no ride mutation.
    const replay = await h.service.completeRideAndRecordFinancial({
      companyId: 'comp_a',
      rideId: 'rd_complete',
      now: new Date(NOW.getTime() + 60_000),
      env: {},
    });
    expect(replay.replayed).toBe(true);
    expect(replay.financial.rideNumberToday).toBe(1);
    expect(h.counters.rows[0].completedRides).toBe(1);
    expect(h.rides.rows[0].version).toBe(5);
    expect(h.financials.rows).toHaveLength(1);
  });

  it('completes when a financial record already exists without double counting, and rejects illegal statuses', async () => {
    const h = buildHarness();
    const ride = buildRide('rd_existing_fin', {
      status: 'payment_pending',
      completedAt: undefined,
    });
    await h.rides.model.create(ride);
    const pre = await h.service.recordRideCompletion({
      ride: buildRide('rd_existing_fin'),
      completedAt: NOW,
      env: {},
    });
    expect(pre.replayed).toBe(false);
    const completed = await h.service.completeRideAndRecordFinancial({
      companyId: 'comp_a',
      rideId: 'rd_existing_fin',
      now: NOW,
      env: {},
    });
    expect(completed.replayed).toBe(true);
    expect(completed.ride.status).toBe('completed');
    expect(completed.financial.rideNumberToday).toBe(1);
    expect(h.counters.rows[0].completedRides).toBe(1);
    expect(h.financials.rows).toHaveLength(1);

    const illegal = buildHarness();
    await illegal.rides.model.create(buildRide('rd_in_progress', { status: 'in_progress' }));
    const illegalError = await illegal.service
      .completeRideAndRecordFinancial({
        companyId: 'comp_a',
        rideId: 'rd_in_progress',
        now: NOW,
      })
      .catch((error) => error);
    expect(illegalError).toBeInstanceOf(ConflictException);
    expect(errorResponse(illegalError)).toMatchObject({ code: 'RIDE_INVALID_TRANSITION' });

    await expect(
      illegal.service.completeRideAndRecordFinancial({
        companyId: 'comp_a',
        rideId: 'rd_missing',
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
