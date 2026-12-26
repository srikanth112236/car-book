import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { RideSafetyService } from './ride-safety.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-21T07:00:00.000Z');
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1' } as any;
const OTHER_CUSTOMER = { companyId: 'comp_a', customerId: 'cust_2' } as any;
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const OTHER_RIDER = { companyId: 'comp_a', riderId: 'rider_2' } as any;
const USER = {
  sub: 'ops_1',
  email: 'ops@wheelhouse.test',
  companyId: 'comp_a',
  permissions: ['rides.ops.manage'],
} as any;

function buildHarness() {
  const events = createInMemoryModel({
    name: 'ride_safety_events',
    unique: [{ fields: ['eventId'] }],
  });
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const audit = { write: jest.fn(async () => undefined) };
  const webPush = { sendToCompany: jest.fn(async () => ({ enabled: true, sent: 1, pruned: 0, failed: 0 })) };
  const service = new RideSafetyService(
    events.model,
    rides.model,
    availabilities.model,
    audit as any,
    webPush as any,
  );
  return { service, events, rides, availabilities, audit, webPush };
}

async function seedRide(h: ReturnType<typeof buildHarness>, overrides: Record<string, any> = {}) {
  await h.rides.model.create({
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    status: 'in_progress',
    pickup: { lat: 17.44, lng: 78.44 },
    drop: { lat: 17.45, lng: 78.46 },
    assignment: { assignmentId: 'asg_1', riderId: 'rider_1', isActive: true },
    safety: {},
    version: 2,
    ...overrides,
  });
  await h.availabilities.model.create({
    companyId: 'comp_a',
    riderId: 'rider_1',
    status: 'BUSY',
    lat: 17.4405,
    lng: 78.4405,
    accuracyM: 18,
    lastLocationAt: new Date(NOW.getTime() - 5000),
    lastHeartbeatAt: new Date(NOW.getTime() - 5000),
    stale: false,
    mockLocationFlagged: false,
  });
}

function responseOf(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('RideSafetyService SOS + ops queue (Phase 6.5)', () => {
  it('records a customer SOS with reported + server availability location snapshots and mirrors on ride', async () => {
    const h = buildHarness();
    await seedRide(h);
    const event = await h.service.raiseCustomerSos(
      CUSTOMER,
      'rd_1',
      {
        lat: 17.441,
        lng: 78.441,
        accuracyM: 12,
        capturedAt: new Date(NOW.getTime() - 10_000).toISOString(),
        note: 'Driver taking wrong route',
      },
      { now: NOW, env: { RIDES_SOS_LOCATION_SHARE_MINUTES: '15' } },
    );
    expect(event).toMatchObject({
      rideId: 'rd_1',
      type: 'sos',
      status: 'open',
      priority: 'critical',
      actorRole: 'customer',
      rideStatus: 'in_progress',
      note: 'Driver taking wrong route',
      message: expect.stringContaining('SOS raised'),
      createdAt: NOW.toISOString(),
      locationSnapshot: {
        capturedAt: NOW.toISOString(),
        available: true,
        source: 'reported',
        primary: { lat: 17.441, lng: 78.441, source: 'device_gps', stale: false },
        reported: { lat: 17.441, lng: 78.441, source: 'device_gps' },
        server: {
          lat: 17.4405,
          lng: 78.4405,
          source: 'assigned_rider_availability',
          stale: false,
          mockLocationFlagged: false,
        },
      },
    });
    expect(event.eventId).toMatch(/^rsos_/);
    expect(event).not.toHaveProperty('actorId');
    expect(JSON.stringify(event)).not.toContain('cust_1');

    expect(h.events.rows).toHaveLength(1);
    expect(h.events.rows[0]).toMatchObject({
      eventId: event.eventId,
      companyId: 'comp_a',
      rideId: 'rd_1',
      customerId: 'cust_1',
      riderId: 'rider_1',
      zoneId: 'zone_a',
      actorRole: 'customer',
      status: 'open',
      priority: 'critical',
      rideStatus: 'in_progress',
    });
    expect(h.events.rows[0].locationSnapshot.server.source).toBe('assigned_rider_availability');
    expect(h.events.rows[0].evidence).toMatchObject({
      source: 'customer_sos_api',
      locationShareUntil: new Date(NOW.getTime() + 15 * 60_000).toISOString(),
      locationAvailable: true,
      locationSource: 'reported',
    });
    expect(h.rides.rows[0].safety).toMatchObject({
      latestSos: {
        eventId: event.eventId,
        status: 'open',
        actorRole: 'customer',
        locationAvailable: true,
        locationShareUntil: new Date(NOW.getTime() + 15 * 60_000).toISOString(),
      },
    });
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('9876543210');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.safety.sos_raised',
        entity: 'rides.safety_event',
        entityId: event.eventId,
        after: expect.objectContaining({
          actorRole: 'customer',
          locationAvailable: true,
          locationSource: 'reported',
        }),
      }),
    );
    expect(h.webPush.sendToCompany).toHaveBeenCalledWith(
      'comp_a',
      expect.objectContaining({
        deepLink: '/admin/rides/sos',
        event: 'rides.safety.sos_raised',
      }),
    );
  });

  it('records rider SOS using own availability fallback and still raises when location is unavailable', async () => {
    const h = buildHarness();
    await seedRide(h);
    const riderEvent = await h.service.raiseRiderSos(RIDER, 'rd_1', {}, { now: NOW, env: {} });
    expect(riderEvent).toMatchObject({
      actorRole: 'rider',
      locationSnapshot: {
        available: true,
        source: 'server_availability',
        primary: { source: 'actor_rider_availability', lat: 17.4405, lng: 78.4405 },
      },
    });

    const noLocation = buildHarness();
    await seedRide(noLocation);
    noLocation.availabilities.rows.splice(0);
    const event = await noLocation.service.raiseCustomerSos(CUSTOMER, 'rd_1', {}, { now: NOW });
    expect(event).toMatchObject({
      status: 'open',
      actorRole: 'customer',
      locationSnapshot: {
        available: false,
        source: 'none',
        primary: null,
        reported: null,
        server: null,
        reason: 'LOCATION_UNAVAILABLE',
      },
      message: expect.stringContaining('SOS raised'),
    });
    expect(noLocation.events.rows).toHaveLength(1);
  });

  it('enforces ownership, active-status, validation and tenant boundaries', async () => {
    const h = buildHarness();
    await seedRide(h);
    await expect(
      h.service.raiseCustomerSos(OTHER_CUSTOMER, 'rd_1', {}, { now: NOW }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.raiseRiderSos(OTHER_RIDER, 'rd_1', {}, { now: NOW }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.raiseCustomerSos(CUSTOMER, 'missing', {}, { now: NOW }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.raiseCustomerSos(CUSTOMER, 'rd_1', { lat: 17.44 }, { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.raiseRiderSos({ companyId: '', riderId: '' } as any, 'rd_1', {}, { now: NOW }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const completed = buildHarness();
    await seedRide(completed, { status: 'completed' });
    const inactiveErr = await completed.service
      .raiseCustomerSos(CUSTOMER, 'rd_1', {}, { now: NOW })
      .catch((error) => error);
    expect(inactiveErr).toBeInstanceOf(ConflictException);
    expect(responseOf(inactiveErr)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'SOS_REQUIRES_ACTIVE_RIDE',
    });
    expect(completed.events.rows).toHaveLength(0);
  });

  it('lists tenant SOS alerts and acknowledges/resolves with immutable resolved state', async () => {
    const h = buildHarness();
    await seedRide(h);
    const first = await h.service.raiseCustomerSos(CUSTOMER, 'rd_1', { lat: 17.44, lng: 78.44 }, { now: NOW });
    const second = await h.service.raiseRiderSos(
      RIDER,
      'rd_1',
      { lat: 17.441, lng: 78.441 },
      { now: new Date(NOW.getTime() + 1000) },
    );
    expect(second.eventId).not.toBe(first.eventId);

    const list = await h.service.listSos(USER, { page: 1, limit: 10 });
    expect(list).toHaveLength(2);
    expect(new Set(list.map((row: any) => row.eventId))).toEqual(new Set([first.eventId, second.eventId]));
    expect(await h.service.listSos({ ...USER, companyId: 'comp_b' }, {})).toEqual([]);
    expect(await h.service.listSos(USER, { status: 'open' })).toHaveLength(2);
    expect(await h.service.listSos(USER, { status: 'acknowledged' })).toEqual([]);
    await expect(h.service.listSos(USER, { status: 'bogus' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.listSos({ ...USER, companyId: '' }, {})).rejects.toBeInstanceOf(ForbiddenException);

    const ack = await h.service.updateSos(
      USER,
      second.eventId,
      { status: 'acknowledged', note: 'Ops calling customer' },
      { now: new Date(NOW.getTime() + 5000) },
    );
    expect(ack).toMatchObject({
      eventId: second.eventId,
      status: 'acknowledged',
      acknowledgedBy: 'ops_1',
      acknowledgedAt: new Date(NOW.getTime() + 5000).toISOString(),
      resolutionNote: 'Ops calling customer',
    });
    expect(h.rides.rows[0].safety.latestSos.status).toBe('acknowledged');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.safety_event.acknowledged',
        actorId: 'ops_1',
        after: expect.objectContaining({ status: 'acknowledged', notePresent: true }),
      }),
    );
    expect(await h.service.listSos(USER, { status: 'open' })).toHaveLength(1);
    expect(await h.service.listSos(USER, { status: 'acknowledged' })).toHaveLength(1);

    const replay = await h.service.updateSos(
      USER,
      second.eventId,
      { status: 'acknowledged' },
      { now: new Date(NOW.getTime() + 9000) },
    );
    expect(replay.status).toBe('acknowledged');
    expect(replay.acknowledgedAt).toBe(ack.acknowledgedAt);

    const resolved = await h.service.updateSos(
      USER,
      second.eventId,
      { status: 'resolved', note: 'Customer safe' },
      { now: new Date(NOW.getTime() + 10_000) },
    );
    expect(resolved).toMatchObject({
      status: 'resolved',
      resolvedBy: 'ops_1',
      resolutionNote: 'Customer safe',
      resolvedAt: new Date(NOW.getTime() + 10_000).toISOString(),
    });
    expect(h.rides.rows[0].safety.latestSos.status).toBe('resolved');
    expect(await h.service.listSos(USER, { status: 'resolved' })).toHaveLength(1);
    const resolvedErr = await h.service
      .updateSos(USER, second.eventId, { status: 'resolved' }, { now: NOW })
      .catch((error) => error);
    expect(resolvedErr).toBeInstanceOf(ConflictException);
    expect(responseOf(resolvedErr)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'SOS_ALREADY_RESOLVED',
    });

    await expect(
      h.service.updateSos(USER, 'missing', { status: 'acknowledged' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.updateSos({ ...USER, companyId: 'comp_b' }, first.eventId, { status: 'acknowledged' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.updateSos(USER, first.eventId, { status: 'open' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.updateSos(USER, first.eventId, { status: 'acknowledged', note: 'x'.repeat(501) }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
