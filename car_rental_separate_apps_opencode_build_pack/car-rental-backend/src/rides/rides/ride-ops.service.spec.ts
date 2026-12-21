import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { validateAssignmentLease } from '../../mobility/dispatch/lease';
import { RideOpsService } from './ride-ops.service';
import { RideRiderLockService } from '../dispatch/ride-lock.service';
import { createInMemoryModel } from './ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');
const USER = {
  sub: 'admin_1',
  email: 'ops@wheelhouse.test',
  companyId: 'comp_a',
  branchIds: [],
  allBranches: true,
  roleIds: [],
  permissions: ['rides.ops.manage'],
} as AuthUser;

function minutesAgo(mins: number): Date {
  return new Date(NOW.getTime() - mins * 60000);
}

function rideDoc(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'online',
    status: 'driver_assigned',
    paymentStatus: 'pending',
    pickup: { lat: 17.44, lng: 78.44 },
    drop: { lat: 17.45, lng: 78.46 },
    distanceKm: 6,
    durationMin: 10,
    approximate: false,
    fareSnapshot: { fareSubtotalPaise: 6600, platformFeeChargePaise: 300, totalChargePaise: 6900, currency: 'INR' },
    assignment: {
      assignmentId: 'asg_old',
      riderId: 'rider_old',
      vehicleId: 'veh_old',
      status: 'driver_assigned',
      isActive: true,
      leaseToken: 'lease_old',
    },
    dispatch: {
      startedAt: minutesAgo(5),
      lastTickAt: minutesAgo(5),
      wave: 1,
      waveStartedAt: minutesAgo(5),
      offersIssued: 1,
      redispatchCount: 0,
      excludedRiderIds: [],
      zoneSnapshot: {
        zoneId: 'zone_a',
        active: true,
        enabledVehicleClasses: ['BIKE'],
        paymentMethods: ['online'],
        permitFlags: { bikeTaxi: true },
      },
    },
    timeline: [{ status: 'searching_driver', at: minutesAgo(6).toISOString(), actor: { type: 'customer', id: 'cust_1' } }],
    events: [{ seq: 1, rideId: 'rd_1', type: 'ride.created', data: {}, sentAt: minutesAgo(6).toISOString() }],
    createdAt: minutesAgo(6),
    assignedAt: minutesAgo(5),
    version: 5,
    eventSequence: 1,
    ...overrides,
  };
}

function buildHarness(
  options: { seedOld?: boolean; rideOverrides?: Record<string, any>; ledger?: any } = {},
) {
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const assignments = createInMemoryModel({
    name: 'ride_assignments',
    unique: [
      { fields: ['assignmentId'] },
      { fields: ['rideId'], partialFilterExpression: { isActive: true } },
      { fields: ['riderId'], partialFilterExpression: { isActive: true } },
      { fields: ['vehicleId'], partialFilterExpression: { isActive: true } },
    ],
  });
  const offers = createInMemoryModel({ name: 'ride_offers' });
  const riders = createInMemoryModel({ name: 'riders' });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const vehicles = createInMemoryModel({ name: 'ridervehicles' });
  const audit = { write: jest.fn(async () => undefined) };
  const dispatch: any = {
    advanceDispatch: jest.fn(async () => ({ skipped: false, dispatchedOffers: [{ offerId: 'ro_new' }] })),
  };
  const locks = new RideRiderLockService(undefined);
  const service = new RideOpsService(
    rides.model,
    assignments.model,
    offers.model,
    dispatch,
    locks,
    riders.model,
    availabilities.model,
    vehicles.model,
    audit as any,
    undefined,
    options.ledger,
  );
  return { service, rides, assignments, offers, riders, availabilities, vehicles, audit, dispatch };
}

async function seedCommon(h: ReturnType<typeof buildHarness>, options: { seedOld?: boolean } = {}) {
  await h.rides.model.create(rideDoc());
  if (options.seedOld !== false) {
    await h.assignments.model.create({
      assignmentId: 'asg_old',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_old',
      vehicleId: 'veh_old',
      status: 'driver_assigned',
      isActive: true,
      leaseToken: 'lease_old',
      leaseIssuedAt: minutesAgo(5),
      leaseExpiresAt: new Date(NOW.getTime() + 3600_000),
      assignedAt: minutesAgo(5),
      acceptedAt: minutesAgo(5),
      version: 0,
    });
    await h.offers.model.create({
      offerId: 'ro_open',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_other',
      status: 'sent',
      expiresAt: new Date(NOW.getTime() + 15000),
      version: 0,
    });
    await h.availabilities.model.create({
      riderId: 'rider_old',
      companyId: 'comp_a',
      status: 'BUSY',
      acceptingJobs: true,
      activeJobId: 'rd_1',
      activeAssignmentId: 'asg_old',
      version: 1,
    });
  }
  await h.riders.model.create({
    riderId: 'rider_new',
    companyId: 'comp_a',
    fullName: 'New Driver',
    status: 'active',
    kycStatus: 'approved',
    activeVehicleId: 'veh_new',
    rating: 4.9,
  });
  await h.vehicles.model.create({
    vehicleId: 'veh_new',
    riderId: 'rider_new',
    companyId: 'comp_a',
    registrationNumber: 'TS09NEW123',
    model: 'Activa',
    status: 'active',
  });
  await h.availabilities.model.create({
    riderId: 'rider_new',
    companyId: 'comp_a',
    status: 'ONLINE',
    acceptingJobs: true,
    version: 0,
  });
}

describe('RideOpsService manual reassign (Phase 2.4)', () => {
  it('queue-reassigns an accepted ride: revokes old lease, frees old driver, cancels offers, re-waves', async () => {
    const h = buildHarness();
    await seedCommon(h);
    const res = await h.service.reassign(USER, 'rd_1', { reason: 'driver no show' }, { now: NOW, env: {} });
    expect(res).toMatchObject({
      rideId: 'rd_1',
      status: 'searching_driver',
      fare: { totalChargePaise: 6900, currency: 'INR' },
    });
    const stored = h.rides.rows[0];
    expect(stored).toMatchObject({
      status: 'searching_driver',
      assignment: {},
      version: 7,
    });
    expect(stored.assignedAt).toBeUndefined();
    expect(stored.dispatch).toMatchObject({
      redispatchCount: 1,
      offersIssued: 0,
      wave: 1,
      lastReassignReason: 'driver no show',
      lastReassignBy: 'admin_1',
    });
    expect(stored.dispatch.excludedRiderIds).toContain('rider_old');
    expect(stored.fareSnapshot).toMatchObject({ totalChargePaise: 6900 });

    const oldAssignment = h.assignments.rows.find((row) => row.assignmentId === 'asg_old');
    expect(oldAssignment).toMatchObject({
      status: 'reassigned',
      isActive: false,
      endedAt: NOW,
      reassignmentReason: 'driver no show',
      leaseRevokedAt: NOW,
      leaseRevokeReason: 'driver no show',
    });
    expect(
      validateAssignmentLease({
        active: oldAssignment.isActive === true,
        leaseToken: oldAssignment.leaseToken,
        leaseExpiresAt: oldAssignment.leaseExpiresAt,
        leaseRevokedAt: oldAssignment.leaseRevokedAt,
        now: NOW,
      }),
    ).toEqual({ valid: false, reason: 'INACTIVE' });
    expect(oldAssignment.leaseRevokedAt).toEqual(NOW);

    const oldAvailability = h.availabilities.rows.find((row) => row.riderId === 'rider_old');
    expect(oldAvailability).toMatchObject({ status: 'ONLINE', version: 2 });
    expect(oldAvailability.activeJobId).toBeUndefined();
    expect(oldAvailability.activeAssignmentId).toBeUndefined();
    expect(h.offers.rows.find((offer) => offer.offerId === 'ro_open')).toMatchObject({
      status: 'cancelled',
      cancelReason: 'ADMIN_REASSIGNED',
      cancelledAt: NOW,
    });
    expect(h.dispatch.advanceDispatch).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'comp_a', rideId: 'rd_1', now: NOW, env: {} }),
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.ride.reassign',
        entity: 'rides.ride',
        entityId: 'rd_1',
        actorId: 'admin_1',
        before: expect.objectContaining({ status: 'driver_assigned', riderId: 'rider_old', assignmentId: 'asg_old' }),
        after: expect.objectContaining({
          status: 'searching_driver',
          riderId: null,
          oldLeaseRevoked: true,
          oldRiderId: 'rider_old',
          requeued: true,
          fareLocked: true,
          reason: 'driver no show',
        }),
      }),
    );
  });

  it('directly reassigns to a target driver with a fresh lease + assignment and old lease revoked', async () => {
    const h = buildHarness();
    await seedCommon(h);
    const res = await h.service.reassign(
      USER,
      'rd_1',
      { riderId: 'rider_new', reason: 'ops swap', note: 'customer approved' },
      { now: NOW, env: {} },
    );
    expect(res).toMatchObject({
      rideId: 'rd_1',
      status: 'driver_assigned',
      fare: { totalChargePaise: 6900, currency: 'INR' },
      driver: {
        riderId: 'rider_new',
        displayName: 'New Driver',
        vehicleClass: 'BIKE',
        vehicleNumber: 'TS09NEW123',
      },
    });
    const stored = h.rides.rows[0];
    expect(stored.status).toBe('driver_assigned');
    expect(stored.assignment).toMatchObject({
      riderId: 'rider_new',
      vehicleId: 'veh_new',
      status: 'driver_assigned',
      isActive: true,
      leaseToken: expect.stringMatching(/^lease_[a-f0-9]{48}$/),
      assignedBy: 'admin:admin_1',
      reassignmentReason: 'ops swap',
      reassignedFrom: { riderId: 'rider_old', assignmentId: 'asg_old' },
    });
    expect(stored.assignment.assignmentId).not.toBe('asg_old');
    expect(stored.version).toBe(8);
    expect(stored.fareSnapshot).toMatchObject({ totalChargePaise: 6900 });
    expect(stored.events.slice(-3).map((event: any) => event.data.to)).toEqual([
      'cancelled_by_driver',
      'searching_driver',
      'driver_assigned',
    ]);

    const activeAssignments = h.assignments.rows.filter((row) => row.isActive === true);
    expect(activeAssignments).toHaveLength(1);
    expect(activeAssignments[0]).toMatchObject({
      assignmentId: stored.assignment.assignmentId,
      riderId: 'rider_new',
      vehicleId: 'veh_new',
      status: 'driver_assigned',
      leaseToken: stored.assignment.leaseToken,
      leaseIssuedAt: NOW,
      leaseExpiresAt: new Date(NOW.getTime() + 3600_000),
      assignedBy: 'admin:admin_1',
      reassignmentReason: 'ops swap',
    });
    const oldAssignment = h.assignments.rows.find((row) => row.assignmentId === 'asg_old');
    expect(oldAssignment).toMatchObject({ status: 'reassigned', isActive: false, leaseRevokedAt: NOW });
    expect(h.availabilities.rows.find((row) => row.riderId === 'rider_old')).toMatchObject({ status: 'ONLINE' });
    const newAvailability = h.availabilities.rows.find((row) => row.riderId === 'rider_new');
    expect(newAvailability).toMatchObject({
      status: 'BUSY',
      activeJobId: 'rd_1',
      activeAssignmentId: stored.assignment.assignmentId,
      version: 1,
    });
    expect(h.offers.rows.find((offer) => offer.offerId === 'ro_open')).toMatchObject({ status: 'cancelled' });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.ride.reassign',
        after: expect.objectContaining({
          status: 'driver_assigned',
          riderId: 'rider_new',
          assignmentId: stored.assignment.assignmentId,
          vehicleId: 'veh_new',
          oldRiderId: 'rider_old',
          oldLeaseRevoked: true,
          note: 'customer approved',
          fareLocked: true,
        }),
      }),
    );
  });

  it('handles searching rides for both direct assignment and queue redispatch', async () => {
    const direct = buildHarness();
    await direct.rides.model.create(
      rideDoc({ status: 'searching_driver', assignment: {}, assignedAt: undefined, version: 2 }),
    );
    await direct.riders.model.create({
      riderId: 'rider_new',
      companyId: 'comp_a',
      fullName: 'New Driver',
      status: 'active',
      kycStatus: 'approved',
      activeVehicleId: 'veh_new',
    });
    await direct.vehicles.model.create({
      vehicleId: 'veh_new',
      riderId: 'rider_new',
      companyId: 'comp_a',
      registrationNumber: 'TS09NEW123',
      status: 'active',
    });
    await direct.availabilities.model.create({
      riderId: 'rider_new',
      companyId: 'comp_a',
      status: 'ONLINE',
      acceptingJobs: true,
      version: 0,
    });
    const assigned = await direct.service.reassign(
      USER,
      'rd_1',
      { riderId: 'rider_new', reason: 'manual assign' },
      { now: NOW, env: {} },
    );
    expect(assigned).toMatchObject({ status: 'driver_assigned', driver: { riderId: 'rider_new' } });
    expect(direct.rides.rows[0].version).toBe(3);
    expect(direct.rides.rows[0].assignment.riderId).toBe('rider_new');

    const queue = buildHarness();
    await queue.rides.model.create(
      rideDoc({ status: 'searching_driver', assignment: {}, assignedAt: undefined, version: 2 }),
    );
    await queue.offers.model.create({
      offerId: 'ro_open',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_old',
      status: 'sent',
      expiresAt: new Date(NOW.getTime() + 15000),
      version: 0,
    });
    const res = await queue.service.reassign(USER, 'rd_1', { reason: 'refresh pool' }, { now: NOW, env: {} });
    expect(res).toMatchObject({ status: 'searching_driver' });
    expect(queue.rides.rows[0]).toMatchObject({ status: 'searching_driver', version: 3, eventSequence: 2 });
    expect(queue.rides.rows[0].events.at(-1)).toMatchObject({
      seq: 2,
      type: 'ride.state_changed',
      data: expect.objectContaining({ from: 'searching_driver', to: 'searching_driver', reassigned: true }),
    });
    expect(queue.rides.rows[0].timeline.at(-1)).toMatchObject({ status: 'searching_driver', reasonCode: 'ADMIN_REASSIGNED' });
    expect(queue.offers.rows[0].status).toBe('cancelled');
    expect(queue.dispatch.advanceDispatch).toHaveBeenCalled();
  });

  it('serves tenant-scoped live ops snapshot with counts, waiting timers and stale GPS ids', async () => {
    const h = buildHarness();
    const minutesAgo = (mins: number) => new Date(NOW.getTime() - mins * 60000);
    await h.rides.model.create(
      rideDoc({
        rideId: 'rd_active_1',
        status: 'arrived_pickup',
        arrivedPickupAt: minutesAgo(6),
        arrival: { pickup: { verified: true, distanceM: 20, radiusM: 100 } },
        rateCardSnapshot: { waitingFreeMinutes: 5, waitingPerMinPaise: 100 },
        assignment: { assignmentId: 'asg_1', riderId: 'rider_wait', vehicleId: 'veh_1', isActive: true },
      }),
    );
    await h.rides.model.create(
      rideDoc({
        rideId: 'rd_active_2',
        status: 'searching_driver',
        assignment: {},
        assignedAt: undefined,
      }),
    );
    await h.rides.model.create(
      rideDoc({
        rideId: 'rd_done',
        status: 'completed',
        assignment: { assignmentId: 'asg_done', riderId: 'rider_done', isActive: false },
      }),
    );
    await h.offers.model.create({
      offerId: 'ro_open',
      companyId: 'comp_a',
      rideId: 'rd_active_2',
      riderId: 'rider_wait',
      status: 'sent',
      expiresAt: new Date(NOW.getTime() + 15000),
    });
    await h.availabilities.model.create({
      riderId: 'rider_wait',
      companyId: 'comp_a',
      status: 'BUSY',
      activeJobId: 'rd_active_1',
      lastLocationAt: minutesAgo(5),
      lastHeartbeatAt: minutesAgo(5),
      stale: false,
    });
    await h.audit.write.mockClear();

    const live = await h.service.liveOps(USER, { now: NOW, env: {} });
    expect(live.generatedAt).toBe(NOW.toISOString());
    expect(live.counts).toMatchObject({
      active: 2,
      arrived_pickup: 1,
      searching_driver: 1,
      in_progress: 0,
      waiting: 1,
      staleGps: 1,
      openOffers: 1,
    });
    expect(live.activeRides.map((ride: any) => ride.rideId).sort()).toEqual(['rd_active_1', 'rd_active_2']);
    expect(live.activeRides.find((ride: any) => ride.rideId === 'rd_done')).toBeUndefined();
    const waitingRide = live.activeRides.find((ride: any) => ride.rideId === 'rd_active_1');
    expect(waitingRide).toMatchObject({
      status: 'arrived_pickup',
      riderId: 'rider_wait',
      vehicleId: 'veh_1',
      waiting: {
        running: true,
        waitedSeconds: 360,
        waitedMinutes: 6,
        freeMinutes: 5,
        billableMinutes: 1,
        billablePaise: 100,
      },
    });
    expect(live.staleLocationRiderIds).toEqual(['rider_wait']);
    expect(h.audit.write).not.toHaveBeenCalled();

    const otherTenant = await h.service.liveOps({ ...USER, companyId: 'comp_b' }, { now: NOW, env: {} });
    expect(otherTenant.counts.active).toBe(0);
    expect(otherTenant.activeRides).toEqual([]);
    expect(otherTenant.staleLocationRiderIds).toEqual([]);

    await expect(h.service.liveOps({ ...USER, companyId: '' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('serves ride detail with financial snapshot, offers, assignment history (no raw lease token) and timeline/events', async () => {
    const h = buildHarness();
    await seedCommon(h);
    Object.assign(h.rides.rows[0], {
      commissionBasePaise: 6600,
      amountDuePaise: 6900,
      amountPaidPaise: 0,
      paymentMode: 'online',
      paymentStatus: 'pending',
      rateCardId: 'rc_1',
      rateCardVersion: 2,
      payment: { mode: 'online', status: 'pending' },
    });
    await h.offers.model.create({
      offerId: 'ro_hist',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_old',
      vehicleId: 'veh_old',
      wave: 1,
      score: 90,
      status: 'accepted',
      sentAt: minutesAgo(6),
      expiresAt: minutesAgo(5),
      acceptedAt: minutesAgo(5),
      version: 1,
      scoreBreakdown: { score: 90 },
      offerSnapshot: { netEarningsPaise: 5610 },
    });
    Object.assign(h.assignments.rows[0], {
      leaseIssuedAt: minutesAgo(5),
      leaseExpiresAt: NOW,
    });

    const detail = await h.service.getRideDetail(USER, 'rd_1', { now: NOW });
    expect(detail.ride).toMatchObject({
      rideId: 'rd_1',
      status: 'driver_assigned',
      vehicleClass: 'BIKE',
      fare: { totalChargePaise: 6900, currency: 'INR' },
    });
    expect(detail.financial).toMatchObject({
      currency: 'INR',
      paymentMode: 'online',
      paymentStatus: 'pending',
      amountDuePaise: 6900,
      amountPaidPaise: 0,
      commissionBasePaise: 6600,
      rateCardId: 'rc_1',
      rateCardVersion: 2,
      fareSnapshot: { totalChargePaise: 6900 },
    });
    expect(detail.offers).toHaveLength(2);
    expect(detail.offers).toContainEqual(
      expect.objectContaining({
        offerId: 'ro_hist',
        riderId: 'rider_old',
        wave: 1,
        score: 90,
        status: 'accepted',
      }),
    );
    expect(detail.assignments).toEqual([
      expect.objectContaining({
        assignmentId: 'asg_old',
        riderId: 'rider_old',
        vehicleId: 'veh_old',
        status: 'driver_assigned',
        isActive: true,
        hasLease: true,
      }),
    ]);
    expect(detail.assignments[0].leaseToken).toBeUndefined();
    expect(JSON.stringify(detail)).not.toContain('lease_old');
    expect(detail.timeline).toHaveLength(1);
    expect(detail.events).toHaveLength(1);
    expect(detail.ledgerEntries).toEqual([]);

    await expect(h.service.getRideDetail(USER, 'missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.getRideDetail({ ...USER, companyId: 'comp_b' }, 'rd_1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('populates ride detail ledger entries from the append-only ride ledger', async () => {
    const listRideEntries = jest.fn(async () => [
      {
        entryId: 'le_ride_1',
        riderId: 'rider_old',
        type: 'ride_fare',
        amountPaise: 6600,
        rideId: 'rd_1',
        referenceType: 'ride_completion',
        referenceId: 'rd_1',
        description: 'Fare credit',
        occurredAt: NOW.toISOString(),
      },
      {
        entryId: 'le_ride_2',
        riderId: 'rider_old',
        type: 'commission',
        amountPaise: -990,
        rideId: 'rd_1',
        referenceType: 'ride_completion',
        referenceId: 'rd_1',
        description: 'Commission debit',
        occurredAt: NOW.toISOString(),
      },
    ]);
    const h = buildHarness({ ledger: { listRideEntries } });
    await seedCommon(h);
    const detail = await h.service.getRideDetail(USER, 'rd_1', { now: NOW });
    expect(listRideEntries).toHaveBeenCalledWith('comp_a', 'rd_1');
    expect(detail.ledgerEntries).toEqual([
      expect.objectContaining({
        entryId: 'le_ride_1',
        riderId: 'rider_old',
        type: 'ride_fare',
        amountPaise: 6600,
        rideId: 'rd_1',
        description: 'Fare credit',
      }),
      expect.objectContaining({
        entryId: 'le_ride_2',
        type: 'commission',
        amountPaise: -990,
      }),
    ]);

    const failing = buildHarness({
      ledger: {
        listRideEntries: jest.fn(async () => {
          throw new Error('ledger unavailable');
        }),
      },
    });
    await seedCommon(failing);
    const fallback = await failing.service.getRideDetail(USER, 'rd_1', { now: NOW });
    expect(fallback.ledgerEntries).toEqual([]);
  });

  it('validates tenant/status/reason and target driver eligibility', async () => {
    const h = buildHarness();
    await seedCommon(h);
    await expect(
      h.service.reassign({ ...USER, companyId: '' }, 'rd_1', { reason: 'swap' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(h.service.reassign(USER, 'missing', { reason: 'swap' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.reassign(USER, 'rd_1', { reason: '' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.reassign(USER, 'rd_1', { reason: 'x' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.reassign(USER, 'rd_1', { riderId: 'rider_old', reason: 'same driver' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const inProgress = buildHarness();
    await inProgress.rides.model.create(rideDoc({ status: 'in_progress' }));
    await expect(
      inProgress.service.reassign(USER, 'rd_1', { reason: 'late swap' }, { now: NOW }),
    ).rejects.toBeInstanceOf(ConflictException);

    const missingTarget = buildHarness();
    await seedCommon(missingTarget);
    await expect(
      missingTarget.service.reassign(USER, 'rd_1', { riderId: 'rider_missing', reason: 'swap' }, { now: NOW }),
    ).rejects.toBeInstanceOf(NotFoundException);

    const inactiveTarget = buildHarness();
    await seedCommon(inactiveTarget);
    inactiveTarget.riders.rows.find((row) => row.riderId === 'rider_new').status = 'suspended';
    await expect(
      inactiveTarget.service.reassign(USER, 'rd_1', { riderId: 'rider_new', reason: 'swap' }, { now: NOW }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_RIDER_NOT_ELIGIBLE', reasonCode: 'RIDER_NOT_ACTIVE' } });

    const kycTarget = buildHarness();
    await seedCommon(kycTarget);
    kycTarget.riders.rows.find((row) => row.riderId === 'rider_new').kycStatus = 'pending';
    await expect(
      kycTarget.service.reassign(USER, 'rd_1', { riderId: 'rider_new', reason: 'swap' }, { now: NOW }),
    ).rejects.toMatchObject({ response: { reasonCode: 'KYC_NOT_APPROVED' } });

    const busyTarget = buildHarness();
    await seedCommon(busyTarget);
    busyTarget.availabilities.rows.find((row) => row.riderId === 'rider_new').status = 'BUSY';
    await expect(
      busyTarget.service.reassign(USER, 'rd_1', { riderId: 'rider_new', reason: 'swap' }, { now: NOW }),
    ).rejects.toBeInstanceOf(ConflictException);

    const offlineTarget = buildHarness();
    await seedCommon(offlineTarget);
    offlineTarget.availabilities.rows.find((row) => row.riderId === 'rider_new').status = 'OFFLINE';
    await expect(
      offlineTarget.service.reassign(USER, 'rd_1', { riderId: 'rider_new', reason: 'swap' }, { now: NOW }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    const riderBusy = buildHarness();
    await seedCommon(riderBusy);
    await riderBusy.assignments.model.create({
      assignmentId: 'asg_new_other',
      companyId: 'comp_a',
      rideId: 'rd_other',
      riderId: 'rider_new',
      vehicleId: 'veh_other',
      status: 'in_progress',
      isActive: true,
      version: 0,
    });
    await expect(
      riderBusy.service.reassign(USER, 'rd_1', { riderId: 'rider_new', reason: 'swap' }, { now: NOW }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE' } });

    const vehicleBusy = buildHarness();
    await seedCommon(vehicleBusy);
    await vehicleBusy.assignments.model.create({
      assignmentId: 'asg_veh_other',
      companyId: 'comp_a',
      rideId: 'rd_other',
      riderId: 'rider_other',
      vehicleId: 'veh_new',
      status: 'in_progress',
      isActive: true,
      version: 0,
    });
    await expect(
      vehicleBusy.service.reassign(USER, 'rd_1', { riderId: 'rider_new', reason: 'swap' }, { now: NOW }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_VEHICLE_ALREADY_ASSIGNED' } });

    const noVehicle = buildHarness();
    await seedCommon(noVehicle);
    noVehicle.riders.rows.find((row) => row.riderId === 'rider_new').activeVehicleId = undefined;
    noVehicle.vehicles.rows.length = 0;
    await expect(
      noVehicle.service.reassign(USER, 'rd_1', { riderId: 'rider_new', reason: 'swap' }, { now: NOW }),
    ).rejects.toMatchObject({ response: { reasonCode: 'VEHICLE_REQUIRED' } });
  });
});
