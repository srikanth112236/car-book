import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { model } from 'mongoose';
import { RiderVehicleCreateDto } from '../../delivery/contracts/rider.dto';
import { RiderVehicleSchema } from '../../delivery/riders/schemas/rider-vehicle.schema';
import { RiderProfileService } from '../../delivery/riders/rider-profile.service';
import { evaluateRiderOnboardingReadiness } from '../../delivery/riders/rider-profile.rules';
import { evaluateRideRiderEligibility } from '../dispatch/ride-eligibility';
import {
  buildRidePilotAnchorZoneConfig,
  evaluateZoneSupplyReadiness,
} from '../launch/rides-pilot-launch.rules';

const NOW = new Date('2026-12-21T10:00:00.000Z'); // 15:30 Asia/Kolkata (inside pilot support window)
const FUTURE = new Date('2028-01-01T00:00:00.000Z');
const ENV = { NODE_ENV: 'test' } as NodeJS.ProcessEnv;
const COMPANY_ID = 'comp_pilot';
const ZONE_ID = 'zone_hyd_anchor_wave1';
const ACTOR = { companyId: COMPANY_ID, riderId: 'rider_real_1' };

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map(clone) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, any>)) out[key] = clone(item);
    return out as T;
  }
  return value;
}

function matches(doc: any, filter: any): boolean {
  if (!filter || typeof filter !== 'object') return true;
  for (const [key, condition] of Object.entries(filter)) {
    const actual = doc?.[key];
    if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
      if ('$in' in (condition as any)) {
        if (!(condition as any).$in.some((entry: any) => String(entry) === String(actual))) return false;
        continue;
      }
    }
    const comparable = (value: any) => (value instanceof Date ? value.getTime() : value);
    if (comparable(actual) !== comparable(condition)) return false;
  }
  return true;
}

class FakeModel {
  rows: any[] = [];
  private seq = 0;

  constructor(seed: any[] = []) {
    this.rows = seed.map((row) => ({ _id: row._id || `doc_${++this.seq}`, ...clone(row) }));
  }

  find(filter: any = {}) {
    const rows = this.rows.filter((row) => matches(row, filter));
    const query: any = {
      lean: async () => rows.map(clone),
      sort: () => query,
    };
    return query;
  }

  findOne(filter: any = {}) {
    const row = this.rows.find((entry) => matches(entry, filter));
    return { lean: async () => (row ? clone(row) : null) };
  }

  async create(doc: any) {
    const row = {
      ...clone(doc),
      _id: doc._id || `doc_${++this.seq}`,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.rows.push(row);
    return clone(row);
  }

  async updateOne(filter: any, update: any) {
    let matchedCount = 0;
    for (const row of this.rows) {
      if (!matches(row, filter)) continue;
      matchedCount += 1;
      for (const [key, value] of Object.entries(update?.$set ?? {})) row[key] = clone(value);
      for (const key of Object.keys(update?.$unset ?? {})) delete row[key];
    }
    return { matchedCount, modifiedCount: matchedCount };
  }
}

function realRiderRow(overrides: Record<string, any> = {}) {
  return {
    riderId: ACTOR.riderId,
    companyId: COMPANY_ID,
    phone: '9876543210',
    fullName: 'Real Driver',
    city: 'Hyderabad',
    emergencyContact: { name: 'Asha', phone: '9000000000' },
    zoneIds: [ZONE_ID],
    status: 'active',
    onboardingStatus: 'active',
    kycStatus: 'pending',
    documentsVerified: false,
    vehicleClasses: [],
    shiftSelfieVerifiedAt: new Date(NOW.getTime() - 60_000),
    shiftSelfieExpiresAt: new Date(NOW.getTime() + 3_600_000),
    shiftSelfieLastStatus: 'verified',
    ...overrides,
  };
}

function makeHarness(options: { riders?: any[]; vehicles?: any[]; documents?: any[] } = {}) {
  const riders = new FakeModel(options.riders ?? [realRiderRow()]);
  const availability = new FakeModel([]);
  const documents = new FakeModel(options.documents ?? []);
  const vehicles = new FakeModel(options.vehicles ?? []);
  const providers: any = {
    kyc: {
      name: 'test-kyc',
      live: false,
      devMode: true,
      verifyDocument: async () => ({
        status: 'verified',
        provider: 'test-kyc',
        reasonCode: 'TEST_VERIFIED',
        checkedAt: NOW.toISOString(),
        devMode: true,
        providerReference: 'test_doc_ref',
      }),
    },
  };
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RiderProfileService(
    riders as any,
    availability as any,
    documents as any,
    vehicles as any,
    providers,
    audit as any,
  );
  return { riders, availability, documents, vehicles, providers, audit, service };
}

async function uploadRealKycDocuments(
  h: ReturnType<typeof makeHarness>,
  vehicleId: string,
): Promise<void> {
  const docs: Array<Record<string, any>> = [
    { type: 'aadhaar', number: '123456789012' },
    { type: 'pan', number: 'ABCDE1234F' },
    { type: 'driving_licence', number: 'KA0120110001234', expiresAt: FUTURE },
    { type: 'selfie' },
    { type: 'rc', number: 'TS09AB1234', vehicleId, expiresAt: FUTURE },
    { type: 'insurance', number: 'INS123456789', vehicleId, expiresAt: FUTURE },
    { type: 'puc', number: 'PUC123456789', vehicleId, expiresAt: FUTURE },
  ];
  for (const doc of docs) {
    await h.service.submitDocument(
      ACTOR,
      {
        type: doc.type,
        ...(doc.number ? { number: doc.number } : {}),
        fileReference: `s3://real-onboarding/${doc.type}`,
        ...(doc.expiresAt ? { expiresAt: doc.expiresAt.toISOString() } : {}),
        ...(doc.vehicleId ? { vehicleId: doc.vehicleId } : {}),
      } as any,
      { now: NOW, env: ENV },
    );
  }
}

function rideDocumentRows(vehicleId: string) {
  return [
    { documentId: 'd_dl', type: 'driving_licence', status: 'verified', expiresAt: FUTURE },
    { documentId: 'd_rc', type: 'rc', status: 'verified', vehicleId, expiresAt: FUTURE },
    { documentId: 'd_ins', type: 'insurance', status: 'verified', vehicleId, expiresAt: FUTURE },
    { documentId: 'd_puc', type: 'puc', status: 'verified', vehicleId, expiresAt: FUTURE },
    { documentId: 'd_aadhaar', type: 'aadhaar', status: 'verified' },
    { documentId: 'd_pan', type: 'pan', status: 'verified' },
    { documentId: 'd_selfie', type: 'selfie', status: 'verified' },
  ];
}

function realSupplyRow(index: number, pincode: string) {
  const riderId = `real_rider_${index}`;
  const vehicleId = `real_veh_${index}`;
  return {
    riderId,
    pincode,
    zoneIds: [ZONE_ID],
    riderStatus: 'active',
    kycStatus: 'approved',
    documentsVerified: true,
    documentsExpireAt: FUTURE,
    availabilityStatus: 'ONLINE',
    acceptingJobs: true,
    lastHeartbeatAt: NOW,
    stale: false,
    mockLocationFlagged: false,
    lat: 17.4 + index * 0.001,
    lng: 78.4 + index * 0.001,
    vehicle: {
      vehicleId,
      vehicleClass: 'BIKE',
      status: 'active',
      documentsVerified: true,
      documentsExpireAt: FUTURE,
      seats: 1,
      isAC: false,
    },
    documents: [
      { documentId: `doc_dl_${index}`, type: 'driving_licence', status: 'verified', expiresAt: FUTURE },
      { documentId: `doc_rc_${index}`, type: 'rc', status: 'verified', vehicleId, expiresAt: FUTURE },
      { documentId: `doc_ins_${index}`, type: 'insurance', status: 'verified', vehicleId, expiresAt: FUTURE },
      { documentId: `doc_puc_${index}`, type: 'puc', status: 'verified', vehicleId, expiresAt: FUTURE },
    ],
  };
}

function errorsOf(cls: new () => unknown, payload: Record<string, any>): string[] {
  const instance = plainToInstance(cls as any, payload);
  return validateSync(instance as any).map((error) => error.property);
}

describe('Option A - real rides rider/vehicle onboarding support', () => {
  it('accepts rides vehicle classes and seat/AC fields in DTOs and schema while preserving delivery classes', async () => {
    expect(
      errorsOf(RiderVehicleCreateDto, {
        vehicleClass: 'BIKE',
        registrationNumber: 'TS09AB1234',
        seats: 1,
        isAC: false,
      }),
    ).toEqual([]);
    expect(
      errorsOf(RiderVehicleCreateDto, {
        vehicleClass: 'CAB_MINI',
        registrationNumber: 'TS09AB1234',
        seats: 4,
        isAC: true,
      }),
    ).toEqual([]);
    expect(
      errorsOf(RiderVehicleCreateDto, {
        vehicleClass: 'JCB',
        registrationNumber: 'TS09AB1234',
        seats: 4,
      }),
    ).toContain('vehicleClass');
    expect(
      errorsOf(RiderVehicleCreateDto, {
        vehicleClass: 'BIKE',
        registrationNumber: 'TS09AB1234',
        seats: 0,
      }),
    ).toContain('seats');

    const OfflineRiderVehicle: any = model('OptionARiderVehicleOffline', RiderVehicleSchema);
    const vehicle = new OfflineRiderVehicle({
      vehicleId: 'veh_ride_1',
      riderId: ACTOR.riderId,
      companyId: COMPANY_ID,
      vehicleClass: 'CAB_MINI',
      registrationNumber: 'TS09AB1234',
      seats: 4,
      isAC: true,
    });
    await vehicle.validate();
    expect(vehicle.vehicleClass).toBe('CAB_MINI');
    expect(vehicle.seats).toBe(4);
    expect(vehicle.isAC).toBe(true);
    expect(vehicle.capacityKg).toBeUndefined();
    expect(vehicle.capacityCbm).toBeUndefined();
    expect(
      new OfflineRiderVehicle({
        vehicleId: 'veh_bad',
        riderId: ACTOR.riderId,
        companyId: COMPANY_ID,
        vehicleClass: 'JCB',
        registrationNumber: 'TS09AB1234',
      }).validateSync(),
    ).not.toBeNull();
  });

  it('onboards a real non-synthetic rides rider through vehicle, KYC/vehicle docs and live readiness', async () => {
    const h = makeHarness();
    const created = await h.service.createVehicle(
      ACTOR,
      {
        vehicleClass: 'BIKE',
        registrationNumber: 'TS09AB1234',
        seats: 1,
        isAC: false,
        make: 'Hero',
        model: 'Splendor',
      },
      { now: NOW, env: ENV },
    );
    expect(created).toMatchObject({
      vehicleId: expect.stringMatching(/^veh_/),
      vehicleClass: 'BIKE',
      registrationNumber: 'TS09AB1234',
      seats: 1,
      isAC: false,
      documentsVerified: false,
      status: 'active',
    });
    expect('capacityKg' in created).toBe(false);
    expect('capacityCbm' in created).toBe(false);
    expect(h.riders.rows[0]).toMatchObject({
      vehicleClasses: ['BIKE'],
      activeVehicleId: created.vehicleId,
    });

    await uploadRealKycDocuments(h, created.vehicleId);

    expect(h.riders.rows[0]).toMatchObject({
      status: 'active',
      onboardingStatus: 'active',
      kycStatus: 'approved',
      documentsVerified: true,
    });
    expect(h.riders.rows[0].documentsExpireAt).toEqual(FUTURE);
    expect(h.vehicles.rows[0]).toMatchObject({
      vehicleClass: 'BIKE',
      seats: 1,
      isAC: false,
      documentsVerified: true,
      documentsExpireAt: FUTURE,
    });
    expect(h.documents.rows).toHaveLength(7);
    expect(h.documents.rows.every((doc) => doc.status === 'verified')).toBe(true);
    expect(h.documents.rows.every((doc) => doc.verificationProvider === 'test-kyc')).toBe(true);
    expect(h.riders.rows[0].syntheticSeed).toBeUndefined();
    expect(h.vehicles.rows[0].syntheticSeed).toBeUndefined();

    const me = await h.service.getMe(ACTOR, { now: NOW, env: ENV });
    expect(me.canGoOnline).toBe(true);
    expect(me.blockingReasons).toEqual([]);
    expect(me.documentsVerified).toBe(true);
    expect(me.vehicleClasses).toEqual(['BIKE']);
    expect(me.activeVehicleId).toBe(created.vehicleId);

    const listed = await h.service.listVehicles(ACTOR, { now: NOW, env: ENV });
    expect(listed).toEqual([
      expect.objectContaining({
        vehicleId: created.vehicleId,
        vehicleClass: 'BIKE',
        seats: 1,
        isAC: false,
        documentsVerified: true,
        documentsExpireAt: FUTURE.toISOString(),
      }),
    ]);

    // Delivery classes still accept payload capacity and reject rides-only fields.
    await expect(
      h.service.createVehicle(
        ACTOR,
        {
          vehicleClass: '2W',
          registrationNumber: 'TS09CD5678',
          capacityKg: 25,
          capacityCbm: 0.2,
        },
        { now: NOW, env: ENV },
      ),
    ).resolves.toMatchObject({ vehicleClass: '2W', capacityKg: 25, capacityCbm: 0.2 });
    await expect(
      h.service.createVehicle(
        ACTOR,
        {
          vehicleClass: '2W',
          registrationNumber: 'TS09CD5678',
          capacityKg: 25,
          capacityCbm: 0.2,
          seats: 2,
        } as any,
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('validates rides vehicle classes/seats and preserves delivery capacity validation', async () => {
    const h = makeHarness();
    await expect(
      h.service.createVehicle(
        ACTOR,
        { vehicleClass: 'JCB', registrationNumber: 'TS09AB1234', seats: 1 } as any,
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.createVehicle(
        ACTOR,
        { vehicleClass: 'BIKE', registrationNumber: 'TS09AB1234', isAC: false } as any,
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.createVehicle(
        ACTOR,
        { vehicleClass: 'CAB_MINI', registrationNumber: 'TS09AB1234', seats: 3, isAC: true },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.createVehicle(
        ACTOR,
        {
          vehicleClass: '2W',
          registrationNumber: 'TS09AB1234',
          capacityKg: 25,
          capacityCbm: 0.2,
        },
        { now: NOW, env: ENV },
      ),
    ).resolves.toMatchObject({ vehicleClass: '2W', capacityKg: 25, capacityCbm: 0.2 });

    const cab = makeHarness();
    await expect(
      cab.service.createVehicle(
        ACTOR,
        { vehicleClass: 'CAB_MINI', registrationNumber: 'TS09EF4321', seats: 4, isAC: true },
        { now: NOW, env: ENV },
      ),
    ).resolves.toMatchObject({ vehicleClass: 'CAB_MINI', seats: 4, isAC: true });
    await expect(
      cab.service.createVehicle(
        ACTOR,
        { vehicleClass: '2W', registrationNumber: 'TS09EF4321', capacityKg: 0 },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('computes rides readiness from seats/isAC and vehicle docs without delivery CBM capacity', () => {
    const rider = realRiderRow({ status: 'active', onboardingStatus: 'active', kycStatus: 'approved' });
    const vehicleId = 'veh_ride_1';
    const vehicle = {
      vehicleId,
      riderId: ACTOR.riderId,
      companyId: COMPANY_ID,
      vehicleClass: 'BIKE',
      registrationNumber: 'TS09AB1234',
      seats: 1,
      isAC: false,
      status: 'active',
    };
    const docs = vehicleId ? rideDocumentRows(vehicleId) : [];
    const ready = evaluateRiderOnboardingReadiness({
      rider: { ...rider, vehicleClasses: ['BIKE'], activeVehicleId: vehicleId },
      vehicles: [vehicle],
      documents: docs,
      now: NOW,
      env: ENV,
    });
    expect(ready.canGoOnline).toBe(true);
    expect(ready.blockingReasons).toEqual([]);
    expect(ready.documentsVerified).toBe(true);
    expect(ready.vehicleDocumentsValid).toBe(true);
    expect(ready.vehicleDocumentsExpireAt).toBe(FUTURE.toISOString());

    const missingSeats = evaluateRiderOnboardingReadiness({
      rider: { ...rider, vehicleClasses: ['BIKE'], activeVehicleId: vehicleId },
      vehicles: [{ ...vehicle, seats: undefined }],
      documents: docs,
      now: NOW,
      env: ENV,
    });
    expect(missingSeats.canGoOnline).toBe(false);
    expect(missingSeats.blockingReasons).toContain('VEHICLE_SEATS_MISSING');
    expect(missingSeats.blockingReasons).not.toContain('VEHICLE_CAPACITY_VOLUME_MISSING');

    const lowSeats = evaluateRiderOnboardingReadiness({
      rider: { ...rider, vehicleClasses: ['CAB_MINI'], activeVehicleId: vehicleId },
      vehicles: [{ ...vehicle, vehicleClass: 'CAB_MINI', seats: 3 }],
      documents: docs,
      now: NOW,
      env: ENV,
    });
    expect(lowSeats.blockingReasons).toContain('VEHICLE_SEATS_INSUFFICIENT');

    const deliveryLegacy = evaluateRiderOnboardingReadiness({
      rider: { ...rider, vehicleClasses: ['2W'], activeVehicleId: vehicleId },
      vehicles: [
        {
          ...vehicle,
          vehicleClass: '2W',
          capacityKg: 25,
          capacityCbm: undefined,
          seats: undefined,
        },
      ],
      documents: docs,
      now: NOW,
      env: ENV,
    });
    expect(deliveryLegacy.blockingReasons).toContain('VEHICLE_CAPACITY_VOLUME_MISSING');
  });

  it('keeps rides dispatch eligibility working with real onboarded vehicle/doc/availability shapes', () => {
    const vehicleId = 'veh_ride_1';
    const candidate: any = {
      rider: {
        riderId: ACTOR.riderId,
        companyId: COMPANY_ID,
        status: 'active',
        kycStatus: 'approved',
        documentsVerified: true,
        documentsExpireAt: FUTURE,
        zoneIds: [ZONE_ID],
        vehicleClasses: ['BIKE'],
        suspended: false,
        supportBlocked: false,
      },
      availability: {
        status: 'ONLINE',
        acceptingJobs: true,
        lastHeartbeatAt: NOW,
        stale: false,
      },
      location: {
        lat: 17.4,
        lng: 78.4,
        accuracyM: 12,
        capturedAt: NOW,
        mocked: false,
        spoofed: false,
      },
      vehicle: {
        vehicleId,
        companyId: COMPANY_ID,
        active: true,
        status: 'active',
        vehicleClass: 'BIKE',
        seats: 1,
        isAC: false,
        documentsVerified: true,
        documentsExpireAt: FUTURE,
      },
      documents: rideDocumentRows(vehicleId),
      subscription: null,
      earningsModel: 'commission',
      commissionModeActive: true,
      compliance: {},
      activeRideCount: 0,
      distanceToPickupKm: 1,
      etaToPickupMin: 5,
    };
    const context = {
      companyId: COMPANY_ID,
      zoneId: ZONE_ID,
      vehicleClass: 'BIKE',
      paymentMode: 'online',
      zoneActive: true,
      zoneEnabledVehicleClasses: ['BIKE'],
      zonePermitFlags: { bikeTaxi: true },
      requiresAc: false,
      wave: 1,
    };
    const eligible = evaluateRideRiderEligibility(candidate, context, { now: NOW });
    expect(eligible.eligible).toBe(true);
    expect(eligible.reasonCodes).toEqual([]);

    const missingSeats = evaluateRideRiderEligibility(
      { ...candidate, vehicle: { ...candidate.vehicle, seats: undefined } },
      context,
      { now: NOW },
    );
    expect(missingSeats.eligible).toBe(false);
    expect(missingSeats.reasonCodes).toContain('VEHICLE_SEATS_MISSING');

    const acRequired = evaluateRideRiderEligibility(candidate, { ...context, requiresAc: true }, { now: NOW });
    expect(acRequired.eligible).toBe(false);
    expect(acRequired.reasonCodes).toContain('VEHICLE_AC_REQUIRED');
  });

  it('passes live supply readiness using real non-synthetic rows and rejects synthetic-only supply', () => {
    const zone = buildRidePilotAnchorZoneConfig({ companyId: COMPANY_ID, zoneId: ZONE_ID });
    const pincodes = ['500032', '500081'];
    const realSupply = Array.from({ length: 6 }, (_, index) =>
      realSupplyRow(index, pincodes[index % pincodes.length]),
    );

    const live = evaluateZoneSupplyReadiness(
      { zone, supply: realSupply, now: NOW, env: ENV },
      { allowSyntheticSupply: false, now: NOW, env: ENV },
    );
    expect(live.ok).toBe(true);
    expect(live.liveSupplyReady).toBe(true);
    expect(live.blockers).toEqual([]);
    expect(live.includesSyntheticSupply).toBe(false);
    expect(live.counts).toMatchObject({
      rows: 6,
      verifiedRiders: 6,
      onlineVerifiedRiders: 6,
      verifiedVehicles: 6,
      syntheticRows: 0,
      skippedSyntheticRows: 0,
    });
    expect(live.perPincode.every((pin) => pin.ok)).toBe(true);
    expect(live.perPincode.map((pin) => pin.verifiedRiders)).toEqual([3, 3]);
    expect(live.perPincode.map((pin) => pin.verifiedVehicles)).toEqual([3, 3]);

    const syntheticOnly = evaluateZoneSupplyReadiness(
      {
        zone,
        supply: realSupply.map((row) => ({ ...row, synthetic: true, seedSource: 'rides-pilot-launch:wave1' })),
        now: NOW,
        env: ENV,
      },
      { allowSyntheticSupply: false, now: NOW, env: ENV },
    );
    expect(syntheticOnly.ok).toBe(false);
    expect(syntheticOnly.liveSupplyReady).toBe(false);
    expect(syntheticOnly.counts.skippedSyntheticRows).toBe(6);
    expect(syntheticOnly.counts.verifiedRiders).toBe(0);
  });
});
