import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  RequestMethod,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { evaluateRiderEligibility } from './rider-eligibility';
import { RiderBearerGuard } from './rider-bearer.guard';
import { RiderProfileController } from './rider-profile.controller';
import {
  documentExpiryState,
  evaluateRiderOnboardingReadiness,
  isRequiredRiderDocument,
  maskDocumentNumber,
  maskRiderPhone,
  resolveDocumentExpiryWarnDays,
} from './rider-profile.rules';
import { RiderProfileService } from './rider-profile.service';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const FUTURE = new Date('2028-01-01T00:00:00.000Z');
const ENV = { NODE_ENV: 'test' } as NodeJS.ProcessEnv;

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
      if ('$exists' in (condition as any)) {
        if ((actual !== undefined) !== Boolean((condition as any).$exists)) return false;
        continue;
      }
    }
    if (condition === null) {
      if (actual !== null && actual !== undefined) return false;
      continue;
    }
    const comparable = (value: any) =>
      value instanceof Date ? value.getTime() : value;
    if (comparable(actual) !== comparable(condition)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: any): void {
  for (const [key, value] of Object.entries(update?.$set ?? {})) doc[key] = clone(value);
  for (const key of Object.keys(update?.$unset ?? {})) delete doc[key];
}

class FakeModel {
  rows: any[] = [];
  private seq = 0;

  constructor(seed: any[] = []) {
    this.rows = seed.map((row) => ({ _id: row._id || `doc_${++this.seq}`, ...clone(row) }));
  }

  find(filter: any = {}) {
    const rows = this.rows.filter((row) => matches(row, filter));
    return {
      lean: async () => rows.map(clone),
      sort: () => ({ lean: async () => rows.map(clone) }),
    };
  }

  findOne(filter: any = {}) {
    const row = this.rows.find((entry) => matches(entry, filter));
    const promiseLike: any = Promise.resolve(row ? clone(row) : null);
    promiseLike.lean = async () => (row ? clone(row) : null);
    return {
      lean: async () => (row ? clone(row) : null),
      catch: (handler: any) => promiseLike.catch(handler),
    };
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
      applyUpdate(row, update);
    }
    return { matchedCount, modifiedCount: matchedCount };
  }

  async updateMany(filter: any, update: any) {
    return this.updateOne(filter, update);
  }
}

function riderRow(overrides: Record<string, any> = {}) {
  return {
    riderId: 'rider_1',
    companyId: 'comp_a',
    phone: '9876543210',
    fullName: 'Ravi Kumar',
    email: 'ravi@example.test',
    city: 'Bengaluru',
    emergencyContact: { name: 'Asha', phone: '9000000000' },
    zoneIds: ['zone_blr'],
    status: 'active',
    onboardingStatus: 'active',
    kycStatus: 'approved',
    kycVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
    documentsVerified: true,
    documentsExpireAt: FUTURE,
    shiftSelfieVerifiedAt: new Date(NOW.getTime() - 60_000),
    shiftSelfieExpiresAt: new Date(NOW.getTime() + 2 * 3_600_000),
    shiftSelfieLastStatus: 'verified',
    vehicleClasses: ['2W'],
    activeVehicleId: 'veh_1',
    subscriptionStatus: 'none',
    ...overrides,
  };
}

function vehicleRow(overrides: Record<string, any> = {}) {
  return {
    vehicleId: 'veh_1',
    riderId: 'rider_1',
    companyId: 'comp_a',
    vehicleClass: '2W',
    registrationNumber: 'KA01AB1234',
    capacityKg: 25,
    capacityCbm: 0.2,
    status: 'active',
    documentIds: ['d_rc', 'd_ins', 'd_puc'],
    ...overrides,
  };
}

function documentRows(overrides: Record<string, any> = {}): any[] {
  const base = [
    { documentId: 'd_aadhaar', type: 'aadhaar', status: 'approved', numberMasked: '******1234' },
    { documentId: 'd_pan', type: 'pan', status: 'approved', numberMasked: '******234F' },
    {
      documentId: 'd_dl',
      type: 'driving_licence',
      status: 'approved',
      expiresAt: FUTURE,
      numberMasked: '******5678',
    },
    { documentId: 'd_selfie', type: 'selfie', status: 'approved' },
    {
      documentId: 'd_rc',
      type: 'rc',
      vehicleId: 'veh_1',
      status: 'approved',
      expiresAt: FUTURE,
      numberMasked: '******9012',
    },
    {
      documentId: 'd_ins',
      type: 'insurance',
      vehicleId: 'veh_1',
      status: 'verified',
      expiresAt: FUTURE,
    },
    {
      documentId: 'd_puc',
      type: 'puc',
      vehicleId: 'veh_1',
      status: 'verified',
      expiresAt: new Date('2027-01-15T00:00:00.000Z'),
    },
  ];
  return base.map((row, index) => ({
    riderId: 'rider_1',
    companyId: 'comp_a',
    uploadedAt: new Date(NOW.getTime() - (base.length - index) * 1000),
    ...row,
    ...(overrides[row.documentId] ?? {}),
  }));
}

function makeKycMock() {
  return jest.fn(async (input: any) => {
    const basis = String(input?.documentNumber || input?.documentRef || '').toUpperCase();
    if (basis.includes('FAIL')) {
      return {
        status: 'rejected',
        provider: 'dev-kyc',
        reasonCode: 'DEV_FIXTURE_REJECTED',
        checkedAt: NOW.toISOString(),
        devMode: true,
      };
    }
    if (basis.endsWith('0')) {
      return {
        status: 'manual_review',
        provider: 'dev-kyc',
        reasonCode: 'DEV_FIXTURE_MANUAL_REVIEW',
        checkedAt: NOW.toISOString(),
        devMode: true,
        manualReview: true,
      };
    }
    return {
      status: 'verified',
      provider: 'dev-kyc',
      reasonCode: 'DEV_FIXTURE_VERIFIED',
      checkedAt: NOW.toISOString(),
      devMode: true,
      providerReference: 'dev_doc_ref_1',
    };
  });
}

function makeHarness(
  options: {
    riders?: any[];
    availability?: any[];
    documents?: any[];
    vehicles?: any[];
    zones?: any[];
    kyc?: jest.Mock;
  } = {},
) {
  const riders = new FakeModel(options.riders ?? [riderRow()]);
  const availability = new FakeModel(
    options.availability ?? [
      {
        riderId: 'rider_1',
        companyId: 'comp_a',
        status: 'ONLINE',
        acceptingJobs: true,
      },
    ],
  );
  const documents = new FakeModel(
    options.documents === undefined ? documentRows() : options.documents,
  );
  const vehicles = new FakeModel(options.vehicles === undefined ? [vehicleRow()] : options.vehicles);
  const zones = new FakeModel(
    options.zones ?? [
      {
        zoneId: 'zone_blr_pilot',
        companyId: 'comp_a',
        name: 'Bengaluru Urban (pilot)',
        city: 'Bengaluru',
        pincodes: ['560001'],
        vehicleClasses: ['2W', '3W'],
        active: true,
      },
    ],
  );
  const kycVerifyDocument = options.kyc ?? makeKycMock();
  const providers: any = {
    kyc: { name: 'dev-kyc', live: false, devMode: true, verifyDocument: kycVerifyDocument },
  };
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RiderProfileService(
    riders as any,
    availability as any,
    documents as any,
    vehicles as any,
    providers,
    audit as any,
    zones as any,
  );
  const actor = { companyId: 'comp_a', riderId: 'rider_1' };
  return {
    riders,
    availability,
    documents,
    vehicles,
    zones,
    kycVerifyDocument,
    providers,
    audit,
    service,
    actor,
  };
}

function baseOfferCandidate(overrides: Record<string, any> = {}) {
  const candidate: any = {
    rider: {
      riderId: 'rider_1',
      companyId: 'comp_a',
      status: 'active',
      kycStatus: 'approved',
      documentsVerified: true,
      documentsExpireAt: FUTURE,
      vehicleClasses: ['2W'],
      zoneIds: ['zone_blr'],
      suspended: false,
      supportBlocked: false,
      subscriptionStatus: 'active',
      subscriptionExpiresAt: new Date('2026-12-25T00:00:00.000Z'),
      jobQuotaFairUse: 50,
      jobsUsedInPeriod: 0,
    },
    availability: {
      companyId: 'comp_a',
      status: 'ONLINE',
      acceptingJobs: true,
      lastHeartbeatAt: NOW,
      lastLocationAt: NOW,
      accuracyM: 10,
      lat: 12.9716,
      lng: 77.5946,
      stale: false,
      mockLocationFlagged: false,
    },
    vehicle: {
      vehicleId: 'veh_1',
      companyId: 'comp_a',
      vehicleClass: '2W',
      status: 'active',
      capacityKg: 25,
      capacityCbm: 0.2,
    },
    documents: documentRows(),
    subscription: {
      companyId: 'comp_a',
      status: 'active',
      startsAt: new Date('2026-12-01T00:00:00.000Z'),
      endsAt: new Date('2026-12-25T00:00:00.000Z'),
      zoneIds: ['zone_blr'],
      vehicleClasses: ['2W'],
      jobQuotaFairUse: 50,
      jobsUsed: 0,
    },
    activeAssignments: [],
    ...overrides,
  };
  return candidate;
}

const JOB_CONTEXT = {
  jobId: 'job_1',
  companyId: 'comp_a',
  vehicleClass: '2W',
  pickupZoneId: 'zone_blr',
  dropZoneId: 'zone_blr',
  startAt: NOW,
  parcel: { weightKg: 2, volumeCbm: 0.003, category: 'small_parcel' },
  routeServiceable: true,
  serviceZoneActive: true,
};

describe('rider profile masking + readiness (Chunk 5.2)', () => {
  it('returns masked profile fields and computes canGoOnline from live documents/vehicles', async () => {
    const h = makeHarness();
    const me = await h.service.getMe(h.actor, { now: NOW, env: ENV });
    expect(me).toMatchObject({
      riderId: 'rider_1',
      fullName: 'Ravi Kumar',
      phoneMasked: '98******10',
      emergencyContactName: 'Asha',
      emergencyContactPhoneMasked: '90******00',
      city: 'Bengaluru',
      zoneIds: ['zone_blr'],
      vehicleClasses: ['2W'],
      onboardingStatus: 'active',
      kycStatus: 'approved',
      availabilityStatus: 'ONLINE',
      canGoOnline: true,
      blockingReasons: [],
      documentsVerified: true,
      activeVehicleId: 'veh_1',
      shiftSelfieVerified: true,
      onboarding: {
        profileComplete: true,
        vehicleComplete: true,
        documentsComplete: true,
        kycComplete: true,
        completedSteps: 4,
        totalSteps: 4,
      },
    });
    expect(me.availableZones).toEqual([
      {
        zoneId: 'zone_blr_pilot',
        name: 'Bengaluru Urban (pilot)',
        city: 'Bengaluru',
        pincodes: ['560001'],
        vehicleClasses: ['2W', '3W'],
      },
    ]);
    const serialized = JSON.stringify(me);
    expect(serialized).not.toContain('9876543210');
    expect(serialized).not.toContain('9000000000');

    // Missing required document blocks online.
    const missing = makeHarness({
      documents: documentRows().filter((row) => row.type !== 'insurance'),
    });
    const missingMe = await missing.service.getMe(missing.actor, { now: NOW, env: ENV });
    expect(missingMe.canGoOnline).toBe(false);
    expect(missingMe.blockingReasons).toContain('DOCUMENT_MISSING');
    expect(missingMe.documentsVerified).toBe(false);
    expect(missingMe.onboarding).toMatchObject({
      documentsComplete: false,
      totalSteps: 4,
    });
    expect(missingMe.onboarding?.completedSteps).toBeLessThan(4);

    // Expired approved document blocks online even if the stored snapshot says verified.
    const expired = makeHarness({
      documents: documentRows({
        d_puc: { expiresAt: new Date('2026-12-01T00:00:00.000Z'), status: 'verified' },
      }),
    });
    const expiredMe = await expired.service.getMe(expired.actor, { now: NOW, env: ENV });
    expect(expiredMe.canGoOnline).toBe(false);
    expect(expiredMe.blockingReasons).toContain('DOCUMENT_EXPIRED');
    expect(expiredMe.documentsVerified).toBe(false);
    expect(expiredMe.kycStatus).toBe('approved');
    const listed = await expired.service.listDocuments(expired.actor, { now: NOW, env: ENV });
    const puc = listed.find((doc) => doc.type === 'puc');
    expect(puc).toMatchObject({ status: 'expired', expiryState: 'expired' });
    expect(puc?.daysUntilExpiry).toBeLessThan(0);

    // Incomplete profile / missing vehicle / inactive vehicle are honest blockers.
    const incomplete = makeHarness({
      riders: [
        riderRow({
          fullName: '',
          city: '',
          zoneIds: [],
          emergencyContact: {},
          activeVehicleId: undefined,
        }),
      ],
      vehicles: [],
    });
    const incompleteMe = await incomplete.service.getMe(incomplete.actor, { now: NOW, env: ENV });
    expect(incompleteMe.canGoOnline).toBe(false);
    expect(incompleteMe.blockingReasons).toEqual(
      expect.arrayContaining(['PROFILE_INCOMPLETE', 'ZONE_NOT_SELECTED', 'VEHICLE_MISSING']),
    );
    expect(incompleteMe.onboarding).toMatchObject({
      profileComplete: false,
      vehicleComplete: false,
      totalSteps: 4,
    });

    const inactiveVehicle = makeHarness({
      vehicles: [vehicleRow({ status: 'inactive' })],
    });
    const inactiveMe = await inactiveVehicle.service.getMe(inactiveVehicle.actor, {
      now: NOW,
      env: ENV,
    });
    expect(inactiveMe.canGoOnline).toBe(false);
    expect(inactiveMe.blockingReasons).toContain('VEHICLE_INACTIVE');

    // Legacy vehicle missing volume capacity (CBM) blocks online readiness with an explicit reason.
    const legacyVehicle = vehicleRow({ capacityCbm: undefined });
    delete (legacyVehicle as any).capacityCbm;
    const legacy = makeHarness({ vehicles: [legacyVehicle] });
    const legacyMe = await legacy.service.getMe(legacy.actor, { now: NOW, env: ENV });
    expect(legacyMe.canGoOnline).toBe(false);
    expect(legacyMe.blockingReasons).toContain('VEHICLE_CAPACITY_VOLUME_MISSING');

    // Missing rider is a 404, not fabricated profile data.
    await expect(
      h.service.getMe({ companyId: 'comp_a', riderId: 'missing' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('masks identifiers, computes expiry states and blocks dispatch offers on expired documents', () => {
    expect(maskRiderPhone('9876543210')).toBe('98******10');
    expect(maskRiderPhone('9000000000')).toBe('90******00');
    expect(maskRiderPhone('')).toBe('**********');
    expect(maskDocumentNumber('ABCDE1234F')).toBe('******234F');
    expect(maskDocumentNumber('1234')).toBe('**34');
    expect(maskDocumentNumber('')).toBeUndefined();
    expect(maskDocumentNumber('ABCDE1234F')).not.toContain('ABCDE');

    expect(documentExpiryState(undefined, NOW)).toEqual({ expiryState: 'not_applicable' });
    expect(isRequiredRiderDocument('driving_licence')).toBe(true);
    expect(isRequiredRiderDocument('puc')).toBe(true);
    expect(isRequiredRiderDocument('permit')).toBe(false);
    expect(documentExpiryState(new Date(NOW.getTime() - 1), NOW).expiryState).toBe('expired');
    expect(documentExpiryState(new Date(NOW.getTime() + 10 * 86_400_000), NOW)).toEqual({
      expiryState: 'expiring_soon',
      daysUntilExpiry: 10,
    });
    expect(documentExpiryState(new Date(NOW.getTime() + 200 * 86_400_000), NOW)).toEqual({
      expiryState: 'valid',
      daysUntilExpiry: 200,
    });
    expect(resolveDocumentExpiryWarnDays({})).toBe(30);
    expect(resolveDocumentExpiryWarnDays({ DELIVERY_DOCUMENT_EXPIRY_WARN_DAYS: '1' })).toBe(7);
    expect(resolveDocumentExpiryWarnDays({ DELIVERY_DOCUMENT_EXPIRY_WARN_DAYS: '999' })).toBe(90);

    const expiredDocs = documentRows({
      d_puc: { expiresAt: new Date('2026-12-01T00:00:00.000Z'), status: 'verified' },
    });
    const readiness = evaluateRiderOnboardingReadiness({
      rider: riderRow(),
      vehicles: [vehicleRow()],
      documents: expiredDocs,
      now: NOW,
      env: ENV,
    });
    expect(readiness.canGoOnline).toBe(false);
    expect(readiness.blockingReasons).toContain('DOCUMENT_EXPIRED');
    expect(readiness.documentsVerified).toBe(false);

    const eligible = evaluateRiderEligibility(baseOfferCandidate(), JOB_CONTEXT, {
      now: NOW,
      env: ENV,
    });
    expect(eligible.eligible).toBe(true);
    const blocked = evaluateRiderEligibility(
      baseOfferCandidate({ documents: expiredDocs }),
      JOB_CONTEXT,
      { now: NOW, env: ENV },
    );
    expect(blocked.eligible).toBe(false);
    expect(blocked.reasonCodes).toContain('DOCUMENT_EXPIRED');
    expect(blocked.checks.documents.passed).toBe(false);
  });

  it('updates profile with validation, masked emergency contact and audit without raw PII', async () => {
    const h = makeHarness();
    const updated = await h.service.updateMe(
      h.actor,
      {
        fullName: '  Ravi Kumar  ',
        email: '  RAVI.NEW@Example.TEST ',
        city: '  Bengaluru Urban ',
        preferredLanguage: 'TE',
        zoneIds: [' zone_blr ', 'zone_blr', 'zone_whitefield'],
        emergencyContact: { name: ' Meera ', phone: '9111111111' },
      },
      { now: NOW, env: ENV },
    );
    expect(updated).toMatchObject({
      fullName: 'Ravi Kumar',
      email: 'ravi.new@example.test',
      city: 'Bengaluru Urban',
      preferredLanguage: 'te',
      zoneIds: ['zone_blr', 'zone_whitefield'],
      emergencyContactName: 'Meera',
      emergencyContactPhoneMasked: '91******11',
    });
    expect(JSON.stringify(updated)).not.toContain('9111111111');
    expect(h.riders.rows[0].emergencyContact).toEqual({ name: 'Meera', phone: '9111111111' });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.rider.profile_updated',
        after: expect.objectContaining({
          emergencyContactPhoneMasked: '91******11',
          fields: expect.arrayContaining(['fullName', 'email', 'city', 'zoneIds', 'emergencyContact']),
        }),
      }),
    );
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('9111111111');
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('9876543210');

    await expect(h.service.updateMe(h.actor, {}, { now: NOW, env: ENV })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      h.service.updateMe(h.actor, { email: 'not-an-email' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.updateMe(
        h.actor,
        { emergencyContact: { name: 'X', phone: '12345' } },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.updateMe(h.actor, { fullName: 'A' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.updateMe(h.actor, { preferredLanguage: 'fr' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const blocked = makeHarness({ riders: [riderRow({ status: 'blocked' })] });
    await expect(
      blocked.service.updateMe(blocked.actor, { city: 'Mysuru' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('onboards encrypted payout destinations with bank/UPI masking and validation (Chunk 8.1)', async () => {
    const h = makeHarness({
      riders: [
        riderRow({
          payoutMethod: undefined,
          payoutDestinationMasked: undefined,
          payoutDetails: undefined,
        }),
      ],
    });
    const bank = await h.service.updateMe(
      h.actor,
      {
        payoutDestination: {
          method: 'bank',
          accountHolderName: 'Asha Rao',
          accountNumber: '123456789012',
          ifscCode: 'hdfc0001234',
        },
      } as any,
      { now: NOW, env: ENV },
    );
    expect(bank).toMatchObject({
      payoutMethod: 'bank',
      payoutDestinationMasked: '******9012',
      payoutDestinationOnboarded: true,
    });
    expect(JSON.stringify(bank)).not.toContain('123456789012');
    expect(JSON.stringify(bank)).not.toContain('HDFC0001234');
    const storedBank = h.riders.rows[0];
    expect(storedBank.payoutMethod).toBe('bank');
    expect(storedBank.payoutDestinationMasked).toBe('******9012');
    expect(storedBank.payoutDetails).toMatchObject({
      method: 'bank',
      accountHolderName: 'Asha Rao',
    });
    expect(storedBank.payoutDetails.bankAccountNumber).toMatch(/^enc:v1:/);
    expect(storedBank.payoutDetails.ifscCode).toMatch(/^enc:v1:/);
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('123456789012');
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('HDFC0001234');

    const upi = await h.service.updateMe(
      h.actor,
      {
        payoutDestination: {
          method: 'upi',
          accountHolderName: 'Asha Rao',
          upiId: 'asha@okaxis',
        },
      } as any,
      { now: NOW, env: ENV },
    );
    expect(upi).toMatchObject({
      payoutMethod: 'upi',
      payoutDestinationMasked: 'as***@okaxis',
      payoutDestinationOnboarded: true,
    });
    expect(h.riders.rows[0].payoutDetails.upiId).toMatch(/^enc:v1:/);
    expect(h.riders.rows[0].payoutMethod).toBe('upi');
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('asha@okaxis');

    for (const invalid of [
      { method: 'bank', accountHolderName: 'Asha', accountNumber: '123', ifscCode: 'HDFC0001234' },
      { method: 'bank', accountHolderName: 'Asha', accountNumber: '12345678', ifscCode: 'BAD' },
      { method: 'upi', accountHolderName: 'Asha', upiId: 'not-a-upi' },
      { method: 'cash', accountHolderName: 'Asha' },
    ]) {
      await expect(
        h.service.updateMe(h.actor, { payoutDestination: invalid } as any, { now: NOW, env: ENV }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});

describe('rider documents + vehicles onboarding APIs (Chunk 5.2)', () => {
  it('returns structured validation errors for document uploads', async () => {
    const h = makeHarness();
    await expect(
      h.service.saveUploadedDocumentFile(h.actor, {
        mimetype: 'image/jpeg',
        buffer: Buffer.alloc(0),
      }),
    ).rejects.toMatchObject({ response: { code: 'DOCUMENT_FILE_EMPTY' } });
    await expect(
      h.service.saveUploadedDocumentFile(h.actor, {
        mimetype: 'image/jpeg',
        buffer: Buffer.from('x'),
        size: 11 * 1024 * 1024,
      }),
    ).rejects.toMatchObject({ response: { code: 'DOCUMENT_FILE_TOO_LARGE' } });
    await expect(
      h.service.saveUploadedDocumentFile(h.actor, {
        mimetype: 'application/zip',
        buffer: Buffer.from('x'),
      }),
    ).rejects.toMatchObject({ response: { code: 'DOCUMENT_FILE_TYPE_UNSUPPORTED' } });
    await expect(
      h.service.submitDocument(h.actor, {
        type: 'passport' as any,
        fileReference: 'ref://passport',
      }),
    ).rejects.toMatchObject({ response: { code: 'DOCUMENT_TYPE_UNSUPPORTED' } });
    await expect(
      h.service.submitDocument(h.actor, {
        type: 'pan',
        number: 'ABCDE1234F',
        fileReference: '',
      }),
    ).rejects.toMatchObject({ response: { code: 'DOCUMENT_FILE_REFERENCE_INVALID' } });
    await expect(
      h.service.submitDocument(
        h.actor,
        {
          type: 'pan',
          number: 'ABCDE1234F',
          fileReference: 'ref://pan',
          expiresAt: 'not-a-date',
        },
        { now: NOW, env: ENV },
      ),
    ).rejects.toMatchObject({ response: { code: 'DOCUMENT_EXPIRY_INVALID' } });
  });

  it('verifies documents through the provider, stores only masked numbers, and handles verified/manual/rejected/expired/outage', async () => {
    const h = makeHarness({
      riders: [
        riderRow({
          status: 'pending_kyc',
          onboardingStatus: 'pending_kyc',
          kycStatus: 'pending',
          kycVerifiedAt: undefined,
          documentsVerified: false,
          documentsExpireAt: undefined,
          vehicleClasses: [],
          activeVehicleId: undefined,
        }),
      ],
      documents: [],
      vehicles: [],
    });
    const expiresAt = new Date(NOW.getTime() + 400 * 86_400_000);
    const verified = await h.service.submitDocument(
      h.actor,
      {
        type: 'pan',
        number: 'ABCDE1234F',
        fileReference: 's3://rider-docs/pan-front.jpg',
        expiresAt: expiresAt.toISOString(),
      },
      { now: NOW, env: ENV },
    );
    expect(verified).toMatchObject({
      type: 'pan',
      status: 'verified',
      numberMasked: '******234F',
      expiryState: 'valid',
      verifiedAt: NOW.toISOString(),
    });
    expect(verified.manualReview).toBeUndefined();
    expect(JSON.stringify(verified)).not.toContain('ABCDE1234F');
    expect(JSON.stringify(verified)).not.toContain('s3://rider-docs');
    expect(h.kycVerifyDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        riderId: 'rider_1',
        documentType: 'pan',
        documentNumber: 'ABCDE1234F',
        documentRef: 's3://rider-docs/pan-front.jpg',
      }),
    );
    const stored = h.documents.rows.find((row) => row.documentId === verified.documentId)!;
    expect(stored).toMatchObject({
      type: 'pan',
      status: 'verified',
      numberMasked: '******234F',
      fileReference: 's3://rider-docs/pan-front.jpg',
      verificationProvider: 'dev-kyc',
      providerReference: 'dev_doc_ref_1',
      recheckAt: new Date(NOW.getTime() + 30 * 86_400_000),
      manualReview: false,
    });
    expect(stored.number).toBeUndefined();
    expect(JSON.stringify(stored)).not.toContain('ABCDE1234F');
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('ABCDE1234F');

    const manual = await h.service.submitDocument(
      h.actor,
      { type: 'aadhaar', number: '123456789010', fileReference: 's3://rider-docs/aadhaar.jpg' },
      { now: NOW, env: ENV },
    );
    expect(manual).toMatchObject({
      type: 'aadhaar',
      status: 'pending',
      manualReview: true,
      numberMasked: '********9010',
      expiryState: 'not_applicable',
    });
    const storedManual = h.documents.rows.find((row) => row.documentId === manual.documentId)!;
    expect(storedManual).toMatchObject({
      status: 'pending',
      manualReview: true,
      manualReviewDueAt: new Date(NOW.getTime() + 24 * 3_600_000),
    });

    const rejected = await h.service.submitDocument(
      h.actor,
      { type: 'driving_licence', number: 'KA01FAIL0001', fileReference: 's3://rider-docs/dl.jpg' },
      { now: NOW, env: ENV },
    );
    expect(rejected).toMatchObject({
      status: 'rejected',
      rejectionReason: 'DEV_FIXTURE_REJECTED',
    });

    const callsBefore = h.kycVerifyDocument.mock.calls.length;
    await expect(
      h.service.submitDocument(
        h.actor,
        {
          type: 'selfie',
          fileReference: 's3://rider-docs/selfie.jpg',
          expiresAt: new Date(NOW.getTime() - 1000).toISOString(),
        },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(h.kycVerifyDocument).toHaveBeenCalledTimes(callsBefore);

    const unavailable = makeHarness({
      documents: [],
      vehicles: [],
      kyc: jest.fn(async () => {
        throw new ServiceUnavailableException({ code: 'PROVIDER_NOT_CONFIGURED' });
      }),
    });
    await expect(
      unavailable.service.submitDocument(
        unavailable.actor,
        { type: 'pan', number: 'ABCDE1234F', fileReference: 's3://rider-docs/pan.jpg' },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(unavailable.documents.rows).toHaveLength(0);

    const crossVehicle = makeHarness({
      vehicles: [vehicleRow({ vehicleId: 'veh_other', riderId: 'rider_2' })],
    });
    await expect(
      crossVehicle.service.submitDocument(
        crossVehicle.actor,
        { type: 'rc', number: 'KA01AB1234', fileReference: 's3://rider-docs/rc.jpg', vehicleId: 'veh_other' },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(crossVehicle.documents.rows).toHaveLength(documentRows().length);
  });

  it('updates KYC/document snapshot when all required KYC documents are verified and lists expiry validation states', async () => {
    const h = makeHarness({
      riders: [
        riderRow({
          status: 'pending_kyc',
          onboardingStatus: 'pending_kyc',
          kycStatus: 'pending',
          kycVerifiedAt: undefined,
          documentsVerified: false,
          documentsExpireAt: undefined,
          vehicleClasses: [],
          activeVehicleId: undefined,
        }),
      ],
      documents: [],
      vehicles: [],
    });
    const dlExpiry = new Date(NOW.getTime() + 500 * 86_400_000);
    const submissions = [
      { type: 'aadhaar', number: '123456789012', fileReference: 'ref://aadhaar' },
      { type: 'pan', number: 'ABCDE1234F', fileReference: 'ref://pan' },
      {
        type: 'driving_licence',
        number: 'DL-0420110149646',
        fileReference: 'ref://dl',
        expiresAt: dlExpiry.toISOString(),
      },
      { type: 'selfie', fileReference: 'ref://selfie' },
    ];
    for (const dto of submissions) {
      await h.service.submitDocument(h.actor, dto as any, { now: NOW, env: ENV });
    }
    const rider = h.riders.rows[0];
    expect(rider.kycStatus).toBe('approved');
    expect(rider.kycVerifiedAt).toEqual(NOW);
    expect(rider.documentsVerified).toBe(true);
    expect(rider.documentsExpireAt).toEqual(dlExpiry);

    const me = await h.service.getMe(h.actor, { now: NOW, env: ENV });
    expect(me.kycStatus).toBe('approved');
    expect(me.documentsVerified).toBe(true);
    expect(me.canGoOnline).toBe(false);
    expect(me.blockingReasons).toEqual(
      expect.arrayContaining(['RIDER_NOT_ACTIVE', 'VEHICLE_MISSING']),
    );

    const list = await h.service.listDocuments(h.actor, { now: NOW, env: ENV });
    expect(list).toHaveLength(4);
    expect(list.find((doc) => doc.type === 'driving_licence')).toMatchObject({
      status: 'verified',
      expiryState: 'valid',
      required: true,
    });
    expect(list.find((doc) => doc.type === 'aadhaar')).toMatchObject({
      status: 'verified',
      expiryState: 'not_applicable',
      required: true,
    });
  });

  it('registers vehicles with normalized registration, capacity/class validation, document linking and duplicate protection', async () => {
    const h = makeHarness({
      riders: [
        riderRow({
          vehicleClasses: [],
          activeVehicleId: undefined,
          documentsVerified: false,
          documentsExpireAt: undefined,
        }),
      ],
      documents: [
        {
          documentId: 'd_rc',
          riderId: 'rider_1',
          companyId: 'comp_a',
          type: 'rc',
          status: 'approved',
          fileReference: 'ref://rc',
          uploadedAt: NOW,
        },
      ],
      vehicles: [],
    });
    const vehicle = await h.service.createVehicle(
      h.actor,
      {
        vehicleClass: '2W',
        registrationNumber: '  ka01 ab 1234 ',
        capacityKg: 25,
        capacityCbm: 0.2,
        make: 'Honda',
        model: 'Activa',
        documentIds: ['d_rc'],
      },
      { now: NOW, env: ENV },
    );
    expect(vehicle).toEqual({
      vehicleId: expect.stringMatching(/^veh_/),
      vehicleClass: '2W',
      registrationNumber: 'KA01AB1234',
      capacityKg: 25,
      capacityCbm: 0.2,
      status: 'active',
    });
    expect(h.vehicles.rows[0]).toMatchObject({
      vehicleId: vehicle.vehicleId,
      riderId: 'rider_1',
      companyId: 'comp_a',
      registrationNumber: 'KA01AB1234',
      documentIds: ['d_rc'],
    });
    expect(h.documents.rows.find((doc) => doc.documentId === 'd_rc')!.vehicleId).toBe(vehicle.vehicleId);
    expect(h.riders.rows[0]).toMatchObject({
      vehicleClasses: ['2W'],
      activeVehicleId: vehicle.vehicleId,
    });
    const listed = await h.service.listVehicles(h.actor, { now: NOW, env: ENV });
    expect(listed).toEqual([vehicle]);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.rider.vehicle_created',
        entityId: vehicle.vehicleId,
      }),
    );

    // Duplicate registration in the same company is rejected.
    await expect(
      h.service.createVehicle(
        h.actor,
        {
          vehicleClass: '3W',
          registrationNumber: 'ka01ab1234',
          capacityKg: 100,
          capacityCbm: 0.5,
        },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    // Validation: class, weight/volume capacity, registration, foreign documentIds.
    await expect(
      h.service.createVehicle(
        h.actor,
        {
          vehicleClass: 'JCB' as any,
          registrationNumber: 'KA02XY9999',
          capacityKg: 100,
          capacityCbm: 0.5,
        },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.createVehicle(
        h.actor,
        {
          vehicleClass: '3W',
          registrationNumber: 'KA02XY9999',
          capacityKg: 0,
          capacityCbm: 0.5,
        },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.createVehicle(
        h.actor,
        {
          vehicleClass: '3W',
          registrationNumber: '!!',
          capacityKg: 100,
          capacityCbm: 0.5,
        },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.createVehicle(
        h.actor,
        {
          vehicleClass: '3W',
          registrationNumber: 'KA02XY9999',
          capacityKg: 100,
          capacityCbm: 0.5,
          documentIds: ['d_rc', 'missing_doc'],
        },
        { now: NOW, env: ENV },
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ code: 'DOCUMENT_NOT_FOUND' }),
    });

    // New vehicle submissions must include a positive volume capacity (CBM).
    for (const badCbm of [undefined, null, 0, -0.1, 'abc', 100.1]) {
      await expect(
        h.service.createVehicle(
          h.actor,
          {
            vehicleClass: '3W',
            registrationNumber: 'KA05CBM001',
            capacityKg: 100,
            ...(badCbm === undefined ? {} : { capacityCbm: badCbm as any }),
          } as any,
          { now: NOW, env: ENV },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    }

    const blocked = makeHarness({ riders: [riderRow({ status: 'blocked' })], vehicles: [] });
    await expect(
      blocked.service.createVehicle(
        blocked.actor,
        { vehicleClass: '2W', registrationNumber: 'KA03ZZ1111', capacityKg: 25, capacityCbm: 0.2 },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('updates owned vehicle capacity (CBM/kg) with validation, tenant scoping and audit', async () => {
    const legacyVehicle = vehicleRow({ capacityCbm: undefined });
    delete (legacyVehicle as any).capacityCbm;
    const h = makeHarness({ vehicles: [legacyVehicle] });

    // Before update, missing CBM blocks online readiness (legacy vehicle).
    const before = await h.service.getMe(h.actor, { now: NOW, env: ENV });
    expect(before.canGoOnline).toBe(false);
    expect(before.blockingReasons).toContain('VEHICLE_CAPACITY_VOLUME_MISSING');

    const updated = await h.service.updateVehicle(
      h.actor,
      'veh_1',
      { capacityCbm: 0.35 },
      { now: NOW, env: ENV },
    );
    expect(updated).toEqual({
      vehicleId: 'veh_1',
      vehicleClass: '2W',
      registrationNumber: 'KA01AB1234',
      capacityKg: 25,
      capacityCbm: 0.35,
      status: 'active',
    });
    expect(h.vehicles.rows[0]).toMatchObject({ capacityCbm: 0.35 });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.rider.vehicle_updated',
        entityId: 'veh_1',
      }),
    );

    const after = await h.service.getMe(h.actor, { now: NOW, env: ENV });
    expect(after.canGoOnline).toBe(true);
    expect(after.blockingReasons).toEqual([]);

    // Weight/make/model updates are also recorded.
    const both = await h.service.updateVehicle(
      h.actor,
      'veh_1',
      { capacityKg: 30, make: 'Hero', model: 'Splendor' },
      { now: NOW, env: ENV },
    );
    expect(both).toMatchObject({ capacityKg: 30, capacityCbm: 0.35 });

    // Ownership / tenant scoping: another rider or company cannot update it.
    const otherRider = makeHarness({
      riders: [riderRow(), riderRow({ riderId: 'rider_2', phone: '9876543211' })],
      vehicles: [vehicleRow()],
    });
    await expect(
      otherRider.service.updateVehicle(
        { companyId: 'comp_a', riderId: 'rider_2' },
        'veh_1',
        { capacityCbm: 0.5 },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    const otherCompany = makeHarness({
      riders: [riderRow({ companyId: 'comp_b' })],
      vehicles: [vehicleRow({ companyId: 'comp_b' })],
      availability: [{ riderId: 'rider_1', companyId: 'comp_b', status: 'ONLINE', acceptingJobs: true }],
    });
    await expect(
      otherCompany.service.updateVehicle(
        { companyId: 'comp_a', riderId: 'rider_1' },
        'veh_1',
        { capacityCbm: 0.5 },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    // Validation: empty body, bad ids, invalid capacity values, blocked rider.
    await expect(
      h.service.updateVehicle(h.actor, 'veh_1', {}, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.updateVehicle(h.actor, '  ', { capacityCbm: 0.2 }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    for (const badCbm of [0, -1, 100.5, 'nope', null]) {
      await expect(
        h.service.updateVehicle(
          h.actor,
          'veh_1',
          { capacityCbm: badCbm as any },
          { now: NOW, env: ENV },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(
      h.service.updateVehicle(h.actor, 'veh_1', { capacityKg: 0 }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const blocked = makeHarness({ riders: [riderRow({ status: 'blocked' })], vehicles: [vehicleRow()] });
    await expect(
      blocked.service.updateVehicle(
        blocked.actor,
        'veh_1',
        { capacityCbm: 0.4 },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('wires rider profile controller contracts and guarded/idempotent routes', () => {
    const proto = RiderProfileController.prototype;
    expect(Reflect.getMetadata(PATH_METADATA, proto.getMe)).toBe('me');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.getMe)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, proto.updateMe)).toBe('me');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.updateMe)).toBe(RequestMethod.PATCH);
    expect(Reflect.getMetadata(PATH_METADATA, proto.uploadDocument)).toBe('documents');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.uploadDocument)).toBe(201);
    expect(Reflect.getMetadata(PATH_METADATA, proto.listDocuments)).toBe('documents');
    expect(Reflect.getMetadata(PATH_METADATA, proto.createVehicle)).toBe('vehicles');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.createVehicle)).toBe(201);
    expect(Reflect.getMetadata(PATH_METADATA, proto.listVehicles)).toBe('vehicles');
    expect(Reflect.getMetadata(PATH_METADATA, proto.updateVehicle)).toBe('vehicles/:vehicleId');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.updateVehicle)).toBe(RequestMethod.PATCH);

    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.uploadDocument) ?? []).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.createVehicle) ?? []).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.updateVehicle) ?? []).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.getMe) ?? []).not.toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.updateMe) ?? []).not.toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, RiderProfileController) ?? []).toContain(
      RiderBearerGuard,
    );
  });
});
