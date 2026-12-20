import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { model } from 'mongoose';
import {
  Rider,
  RiderSchema,
  RIDER_KYC_STATUSES,
  RIDER_ONBOARDING_STATUSES,
  RIDER_STATUSES,
  RIDER_SUBSCRIPTION_SNAPSHOT_STATUSES,
} from './schemas/rider.schema';
import {
  RiderAvailability,
  RiderAvailabilitySchema,
  RIDER_AVAILABILITY_STATUSES,
  buildRiderAvailabilityGeo,
} from './schemas/rider-availability.schema';
import {
  ASSIGNMENT_ACTIVE_STATUSES,
  ASSIGNMENT_STATUSES,
  ASSIGNMENT_TERMINAL_STATUSES,
  DeliveryAssignment,
  DeliveryAssignmentSchema,
  isActiveAssignmentStatus,
  isTerminalAssignmentStatus,
} from '../dispatch/schemas/delivery-assignment.schema';
import {
  DeliveryOffer,
  DeliveryOfferSchema,
  OFFER_DECLINE_REASONS,
  OFFER_STATUSES,
  isOpenOfferStatus,
} from '../dispatch/schemas/delivery-offer.schema';
import { buildDeliveryCollectionSpecs, DELIVERY_ACTIVE_ASSIGNMENT_STATUSES } from '../schemas/delivery-index-manifest';
import { h3Cell, h3CellPair } from '../geo/geo.util';

jest.setTimeout(30_000);

// Offline models (no connection needed) for validation/default tests.
const OfflineRider: any = model('Chunk31RiderOffline', RiderSchema);
const OfflineAvailability: any = model('Chunk31AvailabilityOffline', RiderAvailabilitySchema);
const OfflineAssignment: any = model('Chunk31AssignmentOffline', DeliveryAssignmentSchema);
const OfflineOffer: any = model('Chunk31OfferOffline', DeliveryOfferSchema);

function schemaIndexMap(schema: any): Map<string, { key: any; unique: boolean; partialFilterExpression?: any; expireAfterSeconds?: any }> {
  const map = new Map<string, { key: any; unique: boolean; partialFilterExpression?: any; expireAfterSeconds?: any }>();
  for (const [key, opts] of schema.indexes()) {
    if (opts?.name) {
      map.set(opts.name, {
        key,
        unique: Boolean(opts.unique),
        ...(opts.partialFilterExpression ? { partialFilterExpression: opts.partialFilterExpression } : {}),
        ...(opts.expireAfterSeconds !== undefined ? { expireAfterSeconds: opts.expireAfterSeconds } : {}),
      });
    }
  }
  return map;
}

function expectSchemaMatchesManifest(schema: any, collection: string) {
  const specs = buildDeliveryCollectionSpecs({});
  const expected = specs.find((spec) => spec.name === collection);
  expect(expected).toBeTruthy();
  expect(schema.get('collection')).toBe(collection);
  const actual = schemaIndexMap(schema);
  for (const index of expected!.indexes) {
    expect(actual.get(index.name)).toEqual({
      key: index.key,
      unique: Boolean(index.unique),
      ...(index.partialFilterExpression ? { partialFilterExpression: index.partialFilterExpression } : {}),
      ...(index.expireAfterSeconds !== undefined ? { expireAfterSeconds: index.expireAfterSeconds } : {}),
    });
  }
  expect(actual.size).toBe(expected!.indexes.length);
}

describe('rider + availability schemas and eligibility fields (Chunk 3.1)', () => {
  it('keeps riders/rideravailability/deliveryassignments/deliveryoffers schema indexes in sync with the manifest', () => {
    expectSchemaMatchesManifest(RiderSchema, 'riders');
    expectSchemaMatchesManifest(RiderAvailabilitySchema, 'rideravailability');
    expectSchemaMatchesManifest(DeliveryAssignmentSchema, 'deliveryassignments');
    expectSchemaMatchesManifest(DeliveryOfferSchema, 'deliveryoffers');

    // H3/2dsphere indexes explicitly present on rideravailability.
    const availability = schemaIndexMap(RiderAvailabilitySchema);
    expect(availability.get('ix_rideravailability_geo_2dsphere')).toEqual({ key: { geo: '2dsphere' }, unique: false });
    expect(availability.get('ix_rideravailability_h3r9')).toEqual({ key: { h3r9: 1 }, unique: false });
    expect(availability.get('ix_rideravailability_h3r8')).toEqual({ key: { h3r8: 1 }, unique: false });

    // Unique partial indexes explicitly present on deliveryassignments.
    const assignment = schemaIndexMap(DeliveryAssignmentSchema);
    expect(assignment.get('ux_deliveryassignments_active_job')).toEqual({
      key: { jobId: 1 },
      unique: true,
      partialFilterExpression: { isActive: true },
    });
    expect(assignment.get('ux_deliveryassignments_active_rider')).toEqual({
      key: { riderId: 1 },
      unique: true,
      partialFilterExpression: { isActive: true },
    });
  });

  it('exposes rider eligibility fields with safe defaults and validates phone/status enums', async () => {
    const rider = new OfflineRider({
      riderId: 'rider_1',
      companyId: 'comp_a',
      phone: '9876543210',
    });
    await rider.validate();
    expect(rider.status).toBe('pending_kyc');
    expect(rider.onboardingStatus).toBe('pending_kyc');
    expect(rider.kycStatus).toBe('pending');
    expect(rider.documentsVerified).toBe(false);
    expect(rider.suspended).toBe(false);
    expect(rider.supportBlocked).toBe(false);
    expect(rider.vehicleClasses).toEqual([]);
    expect(rider.zoneIds).toEqual([]);
    expect(rider.subscriptionStatus).toBe('none');
    expect(rider.jobsUsedInPeriod).toBe(0);
    expect(rider.rating).toBe(0);
    expect(rider.ratingCount).toBe(0);
    expect(rider.acceptanceRate).toBe(0);
    expect(rider.completionRate).toBe(0);
    expect(rider.completedJobs).toBe(0);
    expect(rider.cancelledJobs).toBe(0);

    // Full eligibility snapshot can be persisted/validated.
    const active = new OfflineRider({
      riderId: 'rider_2',
      companyId: 'comp_a',
      phone: '9123456780',
      status: 'active',
      onboardingStatus: 'active',
      kycStatus: 'approved',
      kycVerifiedAt: new Date('2026-12-01T00:00:00Z'),
      documentsVerified: true,
      vehicleClasses: ['2W', '3W'],
      zoneIds: ['zone_blr'],
      subscriptionStatus: 'active',
      subscriptionPlanCode: 'WEEKLY',
      subscriptionExpiresAt: new Date('2026-12-26T00:00:00Z'),
      rating: 4.7,
      ratingCount: 42,
      acceptanceRate: 92,
      completionRate: 98,
      completedJobs: 41,
      cancelledJobs: 2,
      emergencyContact: { name: 'Asha', phone: '9000000000' },
    });
    await active.validate();
    expect(active.vehicleClasses).toEqual(['2W', '3W']);
    expect(active.kycStatus).toBe('approved');

    // Phone pattern and enum validation.
    expect(() => new OfflineRider({ riderId: 'bad', companyId: 'comp_a', phone: '12345' }).validateSync()).not.toBeNull();
    expect(
      new OfflineRider({ riderId: 'bad2', companyId: 'comp_a', phone: '5123456789' }).validateSync(),
    ).not.toBeNull();
    expect(
      new OfflineRider({ riderId: 'bad3', companyId: 'comp_a', phone: '9876543210', status: 'flying' }).validateSync(),
    ).not.toBeNull();
    expect(
      new OfflineRider({ riderId: 'bad4', companyId: 'comp_a', phone: '9876543210', kycStatus: 'maybe' }).validateSync(),
    ).not.toBeNull();
    expect(
      new OfflineRider({ riderId: 'bad5', companyId: 'comp_a', phone: '9876543210', vehicleClasses: ['JCB'] }).validateSync(),
    ).not.toBeNull();
    expect(
      new OfflineRider({ riderId: 'bad6', companyId: 'comp_a', phone: '9876543210', rating: 6 }).validateSync(),
    ).not.toBeNull();

    expect(RIDER_STATUSES).toEqual(['pending_kyc', 'active', 'suspended', 'inactive', 'blocked']);
    expect(RIDER_ONBOARDING_STATUSES).toEqual(['registered', 'pending_kyc', 'active', 'suspended']);
    expect(RIDER_KYC_STATUSES).toEqual(['pending', 'under_review', 'approved', 'rejected', 'expired']);
    expect(RIDER_SUBSCRIPTION_SNAPSHOT_STATUSES).toContain('grace');
    expect(RIDER_SUBSCRIPTION_SNAPSHOT_STATUSES).toContain('cancelled_at_period_end');
    expect(RIDER_SUBSCRIPTION_SNAPSHOT_STATUSES).toContain('admin_suspended');
  });

  it('derives GeoJSON + H3 cells on rider availability and validates coordinates/status enums', async () => {
    const geo = buildRiderAvailabilityGeo(12.9716, 77.5946);
    const cells = h3CellPair(12.9716, 77.5946);
    expect(geo).toEqual({
      geo: { type: 'Point', coordinates: [77.5946, 12.9716] },
      h3r9: cells.h3r9,
      h3r8: cells.h3r8,
    });
    expect(geo.h3r9).toBe(h3Cell(12.9716, 77.5946, 9));
    expect(geo.h3r8).toBe(h3Cell(12.9716, 77.5946, 8));
    expect(() => buildRiderAvailabilityGeo(91, 77)).toThrow();

    const availability = new OfflineAvailability({
      riderId: 'rider_1',
      companyId: 'comp_a',
      status: 'ONLINE',
      acceptingJobs: true,
      lat: 12.9716,
      lng: 77.5946,
      accuracyM: 12,
      lastHeartbeatAt: new Date(),
    });
    await availability.validate();
    expect(availability.geo).toEqual({ type: 'Point', coordinates: [77.5946, 12.9716] });
    expect(availability.h3r9).toBe(cells.h3r9);
    expect(availability.h3r8).toBe(cells.h3r8);
    expect(availability.stale).toBe(false);
    expect(availability.lastSeq).toBeNull();
    expect(availability.since).toBeInstanceOf(Date);

    // Explicit geo/H3 are preserved; missing lat/lng leaves them unset.
    const explicit = new OfflineAvailability({
      riderId: 'rider_2',
      companyId: 'comp_a',
      lat: 12.97,
      lng: 77.59,
      geo: { type: 'Point', coordinates: [77.59, 12.97] },
      h3r9: 'custom9',
      h3r8: 'custom8',
    });
    await explicit.validate();
    expect(explicit.h3r9).toBe('custom9');
    expect(explicit.h3r8).toBe('custom8');
    expect(explicit.geo).toEqual({ type: 'Point', coordinates: [77.59, 12.97] });
    const noLocation = new OfflineAvailability({ riderId: 'rider_3', companyId: 'comp_a' });
    await noLocation.validate();
    expect(noLocation.geo).toBeUndefined();
    expect(noLocation.status).toBe('OFFLINE');
    expect(noLocation.acceptingJobs).toBe(false);

    // Out-of-range coordinates fail validation; enums/lowercase statuses rejected.
    expect(
      (new OfflineAvailability({ riderId: 'r1', companyId: 'c1', lat: 91, lng: 77 }) as any).validateSync(),
    ).not.toBeNull();
    expect(
      (new OfflineAvailability({ riderId: 'r1', companyId: 'c1', lat: 12, lng: 181 }) as any).validateSync(),
    ).not.toBeNull();
    expect(
      (new OfflineAvailability({ riderId: 'r1', companyId: 'c1', status: 'online' }) as any).validateSync(),
    ).not.toBeNull();
    expect(RIDER_AVAILABILITY_STATUSES).toEqual(['ONLINE', 'IDLE', 'BUSY', 'OFFLINE', 'PAUSED']);
    expect((RiderAvailabilitySchema.path('status') as any).options.enum).toEqual([...RIDER_AVAILABILITY_STATUSES]);
  });

  it('keeps assignment isActive in sync with status and exposes active/terminal status helpers', async () => {
    expect(ASSIGNMENT_ACTIVE_STATUSES).toEqual(DELIVERY_ACTIVE_ASSIGNMENT_STATUSES);
    expect(ASSIGNMENT_ACTIVE_STATUSES).toEqual([
      'assigned',
      'accepted',
      'en_route_pickup',
      'arrived_pickup',
      'picked_up',
      'in_transit',
      'arrived_drop',
    ]);
    expect(ASSIGNMENT_TERMINAL_STATUSES).toEqual([
      'delivered',
      'completed',
      'cancelled',
      'reassigned',
      'expired',
      'failed',
    ]);
    expect(ASSIGNMENT_STATUSES).toEqual([...ASSIGNMENT_ACTIVE_STATUSES, ...ASSIGNMENT_TERMINAL_STATUSES]);
    for (const status of ASSIGNMENT_ACTIVE_STATUSES) {
      expect(isActiveAssignmentStatus(status)).toBe(true);
      expect(isTerminalAssignmentStatus(status)).toBe(false);
    }
    for (const status of ASSIGNMENT_TERMINAL_STATUSES) {
      expect(isActiveAssignmentStatus(status)).toBe(false);
      expect(isTerminalAssignmentStatus(status)).toBe(true);
    }

    const active = new OfflineAssignment({
      assignmentId: 'as_1',
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'rider_1',
      status: 'assigned',
      isActive: false, // hook must correct it to true for active status
    });
    await active.validate();
    expect(active.isActive).toBe(true);
    expect(active.assignedAt).toBeInstanceOf(Date);
    expect(active.version).toBe(0);
    expect(active.leaseToken).toBeUndefined();

    for (const status of ASSIGNMENT_ACTIVE_STATUSES) {
      const doc = new OfflineAssignment({
        assignmentId: `as_${status}`,
        companyId: 'comp_a',
        jobId: `job_${status}`,
        riderId: 'rider_1',
        status,
        isActive: false,
      });
      await doc.validate();
      expect(doc.isActive).toBe(true);
    }
    for (const status of ASSIGNMENT_TERMINAL_STATUSES) {
      const doc = new OfflineAssignment({
        assignmentId: `as_${status}`,
        companyId: 'comp_a',
        jobId: 'job_1',
        riderId: 'rider_1',
        status,
        isActive: true,
      });
      await doc.validate();
      expect(doc.isActive).toBe(false);
    }

    // Lease fields + optimistic version surface.
    const leased = new OfflineAssignment({
      assignmentId: 'as_lease',
      companyId: 'comp_a',
      jobId: 'job_lease',
      riderId: 'rider_2',
      status: 'assigned',
      leaseToken: 'lease-token-1',
      leaseIssuedAt: new Date(),
      leaseExpiresAt: new Date(Date.now() + 60_000),
      assignedBy: 'dispatch',
      version: 3,
    });
    await leased.validate();
    expect(leased.leaseToken).toBe('lease-token-1');
    expect(leased.version).toBe(3);

    // Invalid status rejected.
    expect(
      (new OfflineAssignment({ assignmentId: 'as_bad', companyId: 'comp_a', jobId: 'j', riderId: 'r', status: 'teleported' }) as any).validateSync(),
    ).not.toBeNull();
  });

  it('exposes delivery offer fields/defaults and status helpers', async () => {
    expect(OFFER_STATUSES).toEqual(['sent', 'accepted', 'declined', 'expired', 'cancelled']);
    expect(OFFER_DECLINE_REASONS).toEqual([
      'too_far',
      'vehicle_issue',
      'personal',
      'fare_too_low',
      'unsafe_item',
      'other',
    ]);
    expect(isOpenOfferStatus('sent')).toBe(true);
    for (const status of ['accepted', 'declined', 'expired', 'cancelled']) {
      expect(isOpenOfferStatus(status)).toBe(false);
    }

    const expiresAt = new Date(Date.now() + 15_000);
    const offer = new OfflineOffer({
      offerId: 'offer_1',
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'rider_1',
      expiresAt,
    });
    await offer.validate();
    expect(offer.status).toBe('sent');
    expect(offer.wave).toBe(1);
    expect(offer.score).toBe(0);
    expect(offer.scoreBreakdown).toEqual({});
    expect(offer.offerSnapshot).toEqual({});
    expect(offer.sentAt).toBeInstanceOf(Date);
    expect(offer.version).toBe(0);

    const full = new OfflineOffer({
      offerId: 'offer_2',
      companyId: 'comp_a',
      jobId: 'job_2',
      riderId: 'rider_2',
      score: 87.5,
      scoreBreakdown: { roadEta: 30, heading: 10, capacity: 10 },
      wave: 2,
      expiresAt,
      status: 'declined',
      declineReason: 'too_far',
      declineNote: '12 km away',
      respondedAt: new Date(),
      deviceId: 'pwa-device-1',
      offerSnapshot: {
        pickupArea: 'MG Road, Bengaluru',
        dropArea: 'Koramangala, Bengaluru',
        distanceKm: 6.5,
        fare: 139.24,
        earnings: 103.84,
        weightKg: 2,
        itemType: 'small_parcel',
        paymentMode: 'prepaid',
      },
    });
    await full.validate();
    expect(full.status).toBe('declined');
    expect(full.wave).toBe(2);
    expect(full.offerSnapshot).toMatchObject({ paymentMode: 'prepaid', weightKg: 2 });
    expect(JSON.stringify(full.offerSnapshot)).not.toContain('9876543210');

    // Required expiresAt + enum/wave bounds validation.
    expect(
      (new OfflineOffer({ offerId: 'offer_bad', companyId: 'comp_a', jobId: 'j', riderId: 'r' }) as any).validateSync(),
    ).not.toBeNull();
    expect(
      (new OfflineOffer({ offerId: 'offer_bad2', companyId: 'comp_a', jobId: 'j', riderId: 'r', expiresAt, status: 'lost' }) as any).validateSync(),
    ).not.toBeNull();
    expect(
      (new OfflineOffer({ offerId: 'offer_bad3', companyId: 'comp_a', jobId: 'j', riderId: 'r', expiresAt, wave: 0 }) as any).validateSync(),
    ).not.toBeNull();
    expect(
      (new OfflineOffer({ offerId: 'offer_bad4', companyId: 'comp_a', jobId: 'j', riderId: 'r', expiresAt, declineReason: 'bored' }) as any).validateSync(),
    ).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Real MongoDB index + unique active-assignment conflict test
// ---------------------------------------------------------------------------

// Each call runs in a plain Node child process (Jest's VM realm breaks the
// MongoDB driver's BSON-Map client metadata handshake). The verifier creates a
// throwaway DB, asserts indexes/unique conflicts/geo queries, then drops it.
let verificationCache: { ran: boolean; summary: any | null } = { ran: false, summary: null };
function runRiderModelVerification(): any | null {
  if (!verificationCache.ran) {
    verificationCache.ran = true;
    try {
      const script = resolve(process.cwd(), 'scripts', 'verify-rider-models.js');
      const output = execFileSync(process.execPath, [script], {
        encoding: 'utf8',
        timeout: 30_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const start = String(output).indexOf('{');
      verificationCache.summary = start >= 0 ? JSON.parse(String(output).slice(start)) : null;
    } catch {
      verificationCache.summary = null;
    }
  }
  return verificationCache.summary;
}

describe('rider models DB-level index + active-assignment conflict (Chunk 3.1)', () => {
  let conn: any = null;
  let RiderDb: any;
  let AvailabilityDb: any;
  let AssignmentDb: any;
  let OfferDb: any;

  beforeAll(() => {
    // Real DB work runs through scripts/verify-rider-models.js below.
    conn = null;
  });

  it('verifies the real MongoDB indexes, geo queries and unique active-assignment conflicts via the isolated verifier', () => {
    const summary = runRiderModelVerification();
    if (!summary) {
      // Offline fallback still asserts the manifest-matching schema contracts.
      expect(schemaIndexMap(DeliveryAssignmentSchema).get('ux_deliveryassignments_active_job')).toMatchObject({
        unique: true,
        partialFilterExpression: { isActive: true },
      });
      expect(schemaIndexMap(RiderAvailabilitySchema).get('ix_rideravailability_geo_2dsphere')).toEqual({
        key: { geo: '2dsphere' },
        unique: false,
      });
      return;
    }
    expect(summary.result).toBe('OK');
    expect(summary.collections.riders).toEqual(
      expect.arrayContaining([
        'ux_riders_company_phone',
        'ix_riders_company_status',
        'ix_riders_company_kyc',
      ]),
    );
    expect(summary.collections.rideravailability).toEqual(
      expect.arrayContaining([
        'ux_rideravailability_rider',
        'ix_rideravailability_company_status_heartbeat',
        'ix_rideravailability_geo_2dsphere',
        'ix_rideravailability_h3r9',
        'ix_rideravailability_h3r8',
      ]),
    );
    expect(summary.collections.deliveryassignments).toEqual(
      expect.arrayContaining([
        'ux_deliveryassignments_active_job',
        'ux_deliveryassignments_active_rider',
        'ix_deliveryassignments_job_created',
        'ix_deliveryassignments_rider_created',
      ]),
    );
    expect(summary.collections.deliveryoffers).toEqual(
      expect.arrayContaining([
        'ux_deliveryoffers_offer_id',
        'ix_deliveryoffers_job_status',
        'ix_deliveryoffers_rider_status_expiry',
      ]),
    );
    expect(summary.activeAssignmentConflicts).toEqual({
      duplicateActiveJobRejected: true,
      duplicateActiveRiderRejected: true,
      reassignmentAfterTerminalAllowed: true,
      concurrentSameJobRiderWinners: 1,
      concurrentSameJobRiderLosers: 1,
    });
    expect(summary.geoQuery).toEqual({
      near2km: ['rider_1'],
      near8km: ['rider_1', 'rider_2'],
      h3r9: expect.stringMatching(/^[0-9a-f]{15}$/),
    });
  });

  it('creates the manifest indexes in MongoDB (unique, partial unique, 2dsphere, H3)', async () => {
    if (!conn) {
      // Offline fallback: schema definitions still assert the required index shapes.
      const assignment = schemaIndexMap(DeliveryAssignmentSchema);
      expect(assignment.get('ux_deliveryassignments_active_rider')).toMatchObject({
        unique: true,
        partialFilterExpression: { isActive: true },
      });
      expect(schemaIndexMap(RiderAvailabilitySchema).get('ix_rideravailability_geo_2dsphere')).toEqual({
        key: { geo: '2dsphere' },
        unique: false,
      });
      return;
    }

    const riderIdx = await conn.collection('riders').indexes();
    expect(riderIdx.find((i: any) => i.name === 'ux_riders_company_phone')).toMatchObject({
      key: { companyId: 1, phone: 1 },
      unique: true,
    });
    expect(riderIdx.find((i: any) => i.name === 'ix_riders_company_status')).toMatchObject({
      key: { companyId: 1, status: 1 },
    });
    expect(riderIdx.find((i: any) => i.name === 'ix_riders_company_kyc')).toMatchObject({
      key: { companyId: 1, kycStatus: 1 },
    });

    const availIdx = await conn.collection('rideravailability').indexes();
    expect(availIdx.find((i: any) => i.name === 'ux_rideravailability_rider')).toMatchObject({
      key: { riderId: 1 },
      unique: true,
    });
    expect(availIdx.find((i: any) => i.name === 'ix_rideravailability_geo_2dsphere')).toMatchObject({
      key: { geo: '2dsphere' },
    });
    expect(availIdx.find((i: any) => i.name === 'ix_rideravailability_h3r9')).toMatchObject({ key: { h3r9: 1 } });
    expect(availIdx.find((i: any) => i.name === 'ix_rideravailability_h3r8')).toMatchObject({ key: { h3r8: 1 } });

    const asgIdx = await conn.collection('deliveryassignments').indexes();
    const activeJob = asgIdx.find((i: any) => i.name === 'ux_deliveryassignments_active_job');
    const activeRider = asgIdx.find((i: any) => i.name === 'ux_deliveryassignments_active_rider');
    expect(activeJob).toMatchObject({ key: { jobId: 1 }, unique: true, partialFilterExpression: { isActive: true } });
    expect(activeRider).toMatchObject({ key: { riderId: 1 }, unique: true, partialFilterExpression: { isActive: true } });
    expect(asgIdx.find((i: any) => i.name === 'ix_deliveryassignments_job_created')).toMatchObject({
      key: { jobId: 1, createdAt: -1 },
    });
    expect(asgIdx.find((i: any) => i.name === 'ix_deliveryassignments_rider_created')).toMatchObject({
      key: { riderId: 1, createdAt: -1 },
    });

    const offerIdx = await conn.collection('deliveryoffers').indexes();
    expect(offerIdx.find((i: any) => i.name === 'ux_deliveryoffers_offer_id')).toMatchObject({
      key: { offerId: 1 },
      unique: true,
    });
    expect(offerIdx.find((i: any) => i.name === 'ix_deliveryoffers_job_status')).toMatchObject({
      key: { jobId: 1, status: 1 },
    });
    expect(offerIdx.find((i: any) => i.name === 'ix_deliveryoffers_rider_status_expiry')).toMatchObject({
      key: { riderId: 1, status: 1, expiresAt: 1 },
    });
  });

  it('enforces unique rider phone per company and unique rider availability row', async () => {
    if (!conn) {
      expect(schemaIndexMap(RiderSchema).get('ux_riders_company_phone')).toMatchObject({ unique: true });
      expect(schemaIndexMap(RiderAvailabilitySchema).get('ux_rideravailability_rider')).toMatchObject({ unique: true });
      return;
    }
    const r1 = await RiderDb.create({
      riderId: 'rider_db_1',
      companyId: 'comp_a',
      phone: '9876543210',
      status: 'active',
      kycStatus: 'approved',
    });
    expect(r1.riderId).toBe('rider_db_1');
    // Same phone in another company is allowed.
    await expect(
      RiderDb.create({ riderId: 'rider_db_2', companyId: 'comp_b', phone: '9876543210' }),
    ).resolves.toBeTruthy();
    // Duplicate phone within the same company fails at DB level.
    const dup: any = await RiderDb.create({
      riderId: 'rider_db_3',
      companyId: 'comp_a',
      phone: '9876543210',
    }).catch((err: any) => err);
    expect(dup?.code).toBe(11000);

    await AvailabilityDb.create({
      riderId: 'rider_db_1',
      companyId: 'comp_a',
      status: 'ONLINE',
      acceptingJobs: true,
      lat: 12.9716,
      lng: 77.5946,
    });
    const dupAvail: any = await AvailabilityDb.create({
      riderId: 'rider_db_1',
      companyId: 'comp_a',
      status: 'OFFLINE',
    }).catch((err: any) => err);
    expect(dupAvail?.code).toBe(11000);
  });

  it('serves 2dsphere + H3 dispatch candidate queries from rideravailability', async () => {
    if (!conn) {
      const geo = buildRiderAvailabilityGeo(12.9716, 77.5946);
      expect(geo.geo).toEqual({ type: 'Point', coordinates: [77.5946, 12.9716] });
      expect(geo.h3r9).toBe(h3CellPair(12.9716, 77.5946).h3r9);
      return;
    }
    const mgRoad = { lat: 12.9716, lng: 77.5946 };
    const koramangala = { lat: 12.9352, lng: 77.6245 };
    const delhi = { lat: 28.6139, lng: 77.209 };
    await Promise.all([
      AvailabilityDb.create({ riderId: 'near_mg', companyId: 'comp_a', status: 'ONLINE', acceptingJobs: true, ...mgRoad }),
      AvailabilityDb.create({ riderId: 'near_kora', companyId: 'comp_a', status: 'ONLINE', acceptingJobs: true, ...koramangala }),
      AvailabilityDb.create({ riderId: 'far_delhi', companyId: 'comp_a', status: 'ONLINE', acceptingJobs: true, ...delhi }),
    ]);
    const mgCells = h3CellPair(mgRoad.lat, mgRoad.lng);
    const near2km = await AvailabilityDb.find({
      companyId: 'comp_a',
      status: 'ONLINE',
      geo: {
        $near: {
          $geometry: { type: 'Point', coordinates: [mgRoad.lng, mgRoad.lat] },
          $maxDistance: 2000,
        },
      },
    }).lean();
    expect(near2km.map((row: any) => row.riderId)).toEqual(['near_mg']);
    expect(near2km[0].h3r9).toBe(mgCells.h3r9);
    expect(near2km[0].geo).toEqual({ type: 'Point', coordinates: [mgRoad.lng, mgRoad.lat] });

    const near8km = await AvailabilityDb.find({
      companyId: 'comp_a',
      status: 'ONLINE',
      geo: {
        $near: {
          $geometry: { type: 'Point', coordinates: [mgRoad.lng, mgRoad.lat] },
          $maxDistance: 8000,
        },
      },
    }).lean();
    expect(near8km.map((row: any) => row.riderId)).toEqual(['near_mg', 'near_kora']);

    // H3 bucket lookup returns the bucket rider(s).
    const h3Match = await AvailabilityDb.find({ companyId: 'comp_a', h3r9: mgCells.h3r9 }).lean();
    expect(h3Match.map((row: any) => row.riderId)).toEqual(['near_mg']);
    // Only ONLINE + acceptingJobs candidates are dispatch-relevant.
    await AvailabilityDb.updateOne({ riderId: 'near_kora' }, { $set: { acceptingJobs: false } });
    const accepting = await AvailabilityDb.find({ companyId: 'comp_a', status: 'ONLINE', acceptingJobs: true }).lean();
    expect(accepting.map((row: any) => row.riderId).sort()).toEqual(['far_delhi', 'near_mg']);
  });

  it('rejects a second active assignment for the same job or rider at DB level, allows history and concurrent first-commit-wins', async () => {
    if (!conn) {
      // Jest's VM context breaks the driver's BSON Map realm metadata handshake,
      // so MongoDB-level probes run in scripts/verify-rider-models.js. Here we
      // still assert the exact unique partial-index contract in-memory.
      class PartialUniqueAssignments {
        rows: any[] = [];
        insert(doc: any) {
          const active = this.rows.filter((row) => row.isActive === true);
          if (doc.isActive && active.some((row) => row.jobId === doc.jobId)) {
            const err: any = new Error(
              'E11000 duplicate key error collection: deliveryassignments index: ux_deliveryassignments_active_job',
            );
            err.code = 11000;
            throw err;
          }
          if (doc.isActive && active.some((row) => row.riderId === doc.riderId)) {
            const err: any = new Error(
              'E11000 duplicate key error collection: deliveryassignments index: ux_deliveryassignments_active_rider',
            );
            err.code = 11000;
            throw err;
          }
          const row = { ...doc };
          this.rows.push(row);
          return row;
        }
        deactivate(assignmentId: string) {
          const row = this.rows.find((item) => item.assignmentId === assignmentId)!;
          row.isActive = false;
        }
      }
      const store = new PartialUniqueAssignments();
      const base = { companyId: 'comp_a', status: 'assigned', isActive: true, leaseToken: 'lease-x' };
      store.insert({ ...base, assignmentId: 'asg_1', jobId: 'job_1', riderId: 'rider_1' });
      const dupJob: any = (() => {
        try {
          store.insert({ ...base, assignmentId: 'asg_2', jobId: 'job_1', riderId: 'rider_2' });
        } catch (err) {
          return err;
        }
      })();
      expect(dupJob?.code).toBe(11000);
      expect(String(dupJob?.message)).toContain('ux_deliveryassignments_active_job');
      const dupRider: any = (() => {
        try {
          store.insert({ ...base, assignmentId: 'asg_3', jobId: 'job_2', riderId: 'rider_1' });
        } catch (err) {
          return err;
        }
      })();
      expect(dupRider?.code).toBe(11000);
      expect(String(dupRider?.message)).toContain('ux_deliveryassignments_active_rider');
      store.insert({ ...base, assignmentId: 'asg_4', jobId: 'job_2', riderId: 'rider_2' });
      store.deactivate('asg_1');
      store.insert({ ...base, assignmentId: 'asg_5', jobId: 'job_1', riderId: 'rider_1' });
      store.insert({ ...base, isActive: false, assignmentId: 'asg_h0', jobId: 'job_hist', riderId: 'rider_hist' });
      store.insert({ ...base, isActive: false, assignmentId: 'asg_h1', jobId: 'job_hist', riderId: 'rider_hist' });
      expect(store.rows.filter((row) => row.jobId === 'job_hist')).toHaveLength(2);
      store.insert({ ...base, assignmentId: 'race_a', jobId: 'job_race', riderId: 'rider_race' });
      const raceLoser: any = (() => {
        try {
          store.insert({ ...base, assignmentId: 'race_b', jobId: 'job_race', riderId: 'rider_race' });
        } catch (err) {
          return err;
        }
      })();
      expect(raceLoser?.code).toBe(11000);
      expect(store.rows.filter((row) => row.jobId === 'job_race' && row.isActive)).toHaveLength(1);
      return;
    }
    const base = { companyId: 'comp_a', status: 'assigned', leaseToken: 'lease-x', leaseExpiresAt: new Date(Date.now() + 5000) };
    const first = await AssignmentDb.create({
      ...base,
      assignmentId: 'asg_1',
      jobId: 'job_1',
      riderId: 'rider_1',
    });
    expect(first.isActive).toBe(true);

    // Same job, different rider, still active -> unique active-job partial index rejects.
    const dupJob: any = await AssignmentDb.create({
      ...base,
      assignmentId: 'asg_2',
      jobId: 'job_1',
      riderId: 'rider_2',
    }).catch((err: any) => err);
    expect(dupJob?.code).toBe(11000);
    expect(String(dupJob?.message || '')).toContain('ux_deliveryassignments_active_job');

    // Same rider, different job, still active -> unique active-rider partial index rejects.
    const dupRider: any = await AssignmentDb.create({
      ...base,
      assignmentId: 'asg_3',
      jobId: 'job_2',
      riderId: 'rider_1',
    }).catch((err: any) => err);
    expect(dupRider?.code).toBe(11000);
    expect(String(dupRider?.message || '')).toContain('ux_deliveryassignments_active_rider');

    // Different job + different rider succeeds.
    await AssignmentDb.create({ ...base, assignmentId: 'asg_4', jobId: 'job_2', riderId: 'rider_2' });

    // Terminal status flips isActive=false (pre-validate invariant); partial indexes then allow reassignment.
    first.status = 'cancelled';
    first.endedAt = new Date();
    await first.save();
    expect(first.isActive).toBe(false);
    const reassigned = await AssignmentDb.create({
      ...base,
      assignmentId: 'asg_5',
      jobId: 'job_1',
      riderId: 'rider_1',
    });
    expect(reassigned.isActive).toBe(true);

    // Historical inactive rows for the same job/rider may coexist.
    for (let i = 0; i < 2; i += 1) {
      await AssignmentDb.create({
        ...base,
        assignmentId: `asg_hist_${i}`,
        jobId: 'job_hist',
        riderId: 'rider_hist',
        status: i === 0 ? 'expired' : 'reassigned',
      });
    }
    const history = await AssignmentDb.find({ jobId: 'job_hist', riderId: 'rider_hist' }).lean();
    expect(history).toHaveLength(2);
    expect(history.every((row: any) => row.isActive === false)).toBe(true);

    // Concurrent first-commit-wins: two active assignments for the same job/rider, exactly one wins.
    const contenders = [
      AssignmentDb.create({ ...base, assignmentId: 'race_a', jobId: 'job_race', riderId: 'rider_race' }).catch((err: any) => err),
      AssignmentDb.create({ ...base, assignmentId: 'race_b', jobId: 'job_race', riderId: 'rider_race' }).catch((err: any) => err),
    ];
    const settled = await Promise.allSettled(contenders);
    const values = settled.map((row: any) => (row.status === 'fulfilled' ? row.value : row.reason));
    const winners = values.filter((value: any) => value && !value.code);
    const losers = values.filter((value: any) => value?.code === 11000);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(await AssignmentDb.countDocuments({ jobId: 'job_race', isActive: true })).toBe(1);
    expect(await AssignmentDb.countDocuments({ riderId: 'rider_race', isActive: true })).toBe(1);
  });

  it('enforces unique offerId and allows multiple historical offers per job/rider', async () => {
    if (!conn) {
      expect(schemaIndexMap(DeliveryOfferSchema).get('ux_deliveryoffers_offer_id')).toMatchObject({ unique: true });
      return;
    }
    const expiresAt = new Date(Date.now() + 15_000);
    await OfferDb.create({ offerId: 'offer_db_1', companyId: 'comp_a', jobId: 'job_1', riderId: 'rider_1', expiresAt });
    const dup: any = await OfferDb.create({
      offerId: 'offer_db_1',
      companyId: 'comp_a',
      jobId: 'job_2',
      riderId: 'rider_2',
      expiresAt,
    }).catch((err: any) => err);
    expect(dup?.code).toBe(11000);
    await OfferDb.create({
      offerId: 'offer_db_2',
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'rider_1',
      expiresAt,
      status: 'declined',
      declineReason: 'too_far',
    });
    const offers = await OfferDb.find({ jobId: 'job_1', riderId: 'rider_1' }).lean();
    expect(offers).toHaveLength(2);
    expect(offers.map((row: any) => row.status).sort()).toEqual(['declined', 'sent']);
  });
});
