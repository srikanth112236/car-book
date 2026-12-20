import 'reflect-metadata';
import { BadRequestException, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../common/decorators/auth.decorators';
import { EsignGateway } from '../contracts/esign.provider';
import { InspectionsController } from './inspections.controller';
import { InspectionsService } from './inspections.service';
import {
  canonicalJson,
  computeSelfDriveDocumentHash,
  evaluateSelfDriveHandoverReadiness,
  isBikeAssetClass,
  isElectricVehicle,
  isSelfDriveBooking,
  normalizeSelfDrivePhotoSet,
  resolveSelfDrivePhotoSlots,
  sha256Hex,
  validateSelfDriveSubmission,
} from './self-drive.rules';

const SUBMITTER: any = {
  sub: 'staff_1',
  companyId: 'comp_a',
  branchIds: ['br_a'],
  allBranches: true,
  permissions: ['*'],
};
const APPROVER: any = {
  sub: 'staff_2',
  companyId: 'comp_a',
  branchIds: ['br_a'],
  allBranches: true,
  permissions: ['*'],
  isTenantAdmin: true,
};

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('self-drive-photo'),
]);

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map(clone) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, any>)) {
      if (typeof item === 'function') continue;
      out[key] = clone(item);
    }
    return out as T;
  }
  return value;
}

function photoSet(assetClass = 'car', tag = 'pre', overrides: Record<string, any> = {}) {
  const slots = resolveSelfDrivePhotoSlots(assetClass);
  return slots
    .filter((slot) => overrides[slot] !== null)
    .map((slot) => ({
      slot,
      fileRef: `private/handover/2026/12/${tag}-${slot}-${overrides.extraKey || 'a'}.jpg`,
      imageHash: sha256Hex(`${tag}-${slot}-${overrides.extraKey || 'a'}`),
      capturedAt: '2026-12-19T09:00:00.000Z',
    }));
}

function baseChecklist(overrides: Record<string, any> = {}) {
  return {
    documentsOk: true,
    lightsOk: true,
    tyresOk: true,
    exteriorOk: true,
    odometerKm: 1000,
    fuelLevelPct: 80,
    exteriorScratches: [],
    ...overrides,
  };
}

function baseVehicle(overrides: Record<string, any> = {}) {
  return {
    _id: 'veh_1',
    companyId: 'comp_a',
    assetClass: 'car',
    meterType: 'km',
    currentKm: 950,
    engineHours: 0,
    fuelType: 'Petrol',
    ...overrides,
  };
}

function baseBooking(overrides: Record<string, any> = {}) {
  const booking: any = {
    _id: 'booking_1',
    companyId: 'comp_a',
    branchId: 'br_a',
    bookingNumber: 'BK-1001',
    status: 'Confirmed',
    withDriver: false,
    assetClass: 'car',
    vehicleId: 'veh_1',
    customerId: 'cust_1',
    customerName: 'Asha Rao',
    pricingSnapshot: { subtotal: 4237, tax: 763, total: 5000, lineItems: [] },
    paymentSummary: { paid: 5000, balance: 0 },
    damageWaiver: undefined,
    damageCharges: undefined,
    damageEvidence: [],
    pickupHandover: undefined,
    returnHandover: undefined,
    markModified: jest.fn(),
    save: jest.fn(async () => booking),
    toObject: () => ({ ...booking }),
    ...overrides,
  };
  return booking;
}

function makeHarness(options: { booking?: any; vehicle?: any; paidTotal?: number; pendingPayments?: number } = {}) {
  const booking = options.booking ?? baseBooking();
  const vehicle = options.vehicle ?? baseVehicle();
  const rows: any[] = [];
  let seq = 0;
  const inspectionsModel: any = {
    create: jest.fn(async (payload: any) => {
      seq += 1;
      const doc: any = {
        _id: `insp_${seq}`,
        ...clone(payload),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      doc.save = jest.fn(async () => doc);
      doc.markModified = jest.fn();
      doc.toObject = () => {
        const plain: Record<string, any> = { ...doc };
        delete plain.save;
        delete plain.markModified;
        delete plain.toObject;
        return clone(plain);
      };
      rows.push(doc);
      return doc;
    }),
    findById: jest.fn(async (id: string) => rows.find((row) => row._id === id) ?? null),
    db: {
      collection: (name: string) => ({
        findOne: jest.fn(async () =>
          name === 'companysettings' ? { approvals: { selfApproval: 'always' } } : null,
        ),
      }),
    },
  };
  const templatesModel: any = {
    findOne: jest.fn(() => {
      const chain: any = { sort: () => chain, lean: async () => null };
      return chain;
    }),
  };
  const bookingsModel: any = {
    findById: jest.fn(async (id: string) => (id === booking._id ? booking : null)),
    findOne: jest.fn(async (filter: any) => {
      if (filter._id && filter._id !== booking._id) return null;
      return booking;
    }),
    updateOne: jest.fn(async (filter: any, update: any) => {
      if (filter._id && filter._id !== booking._id) return { matchedCount: 0, modifiedCount: 0 };
      for (const [key, value] of Object.entries(update.$set ?? {})) booking[key] = value;
      return { matchedCount: 1, modifiedCount: 1 };
    }),
    db: {},
  };
  const paymentsModel: any = {
    aggregate: jest.fn(async () => [
      { _id: null, total: options.paidTotal ?? Number(booking.pricingSnapshot?.total || 0) },
    ]),
    countDocuments: jest.fn(async () => options.pendingPayments ?? 0),
  };
  const vehiclesModel: any = {
    findOne: jest.fn((filter: any) => {
      const row =
        filter?._id === vehicle._id && filter?.companyId === vehicle.companyId ? vehicle : null;
      const chain: any = {
        select: () => chain,
        lean: async () => (row ? clone(row) : null),
      };
      return chain;
    }),
    updateOne: jest.fn(async () => ({ matchedCount: 1, modifiedCount: 1 })),
  };
  const storage: any = {
    savePrivate: jest.fn(async (buffer: Buffer, originalName: string, mime: string, category: string, ttl: number, companyId?: string) => ({
      fileRef: `private/${category}/2026/12/${originalName}`,
      url: `/api/v1/media/private/${category}/2026/12/${originalName}`,
      mime,
      size: buffer.length,
      originalName,
      ttl,
      companyId,
    })),
  };
  const auditLog: any = { write: jest.fn(async () => undefined) };
  const events: any = { publish: jest.fn() };
  const state: any = {
    transition: jest.fn(async (target: any, to: string, opts: any = {}) => {
      Object.assign(target, opts.patch || {}, { status: to });
      return target;
    }),
    assertCompletionGates: jest.fn(async () => undefined),
  };
  const esign = new EsignGateway();
  const service = new InspectionsService(
    inspectionsModel,
    templatesModel,
    bookingsModel,
    {} as any,
    paymentsModel,
    vehiclesModel,
    auditLog,
    events,
    storage,
    state,
    esign,
  );
  // Evidence chain appends use the live Mongo connection; focus these unit
  // tests on inspection/booking state and damage-evidence linking.
  (service as any).appendEvidence = jest.fn(async () => undefined);
  return {
    service,
    booking,
    vehicle,
    rows,
    inspectionsModel,
    templatesModel,
    bookingsModel,
    paymentsModel,
    vehiclesModel,
    storage,
    auditLog,
    events,
    state,
    esign,
  };
}

async function captureError(fn: () => Promise<any>): Promise<any> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected function to reject');
}

function codeOf(error: any): string | undefined {
  const response = error?.getResponse?.();
  return response && typeof response === 'object' ? response.code : undefined;
}

const SIGNATURE = `data:image/png;base64,${Buffer.from('signed-by-customer').toString('base64')}`;

describe('self-drive inspection rules (Chunk 6.3)', () => {
  it('resolves asset slots/electric detection and normalizes 360 photo sets', () => {
    expect(isSelfDriveBooking({ withDriver: false })).toBe(true);
    expect(isSelfDriveBooking({ withDriver: true })).toBe(false);
    expect(isBikeAssetClass('bike')).toBe(true);
    expect(isBikeAssetClass('car')).toBe(false);
    expect(isElectricVehicle({ fuelType: 'Electric' })).toBe(true);
    expect(isElectricVehicle({ fuelType: 'EV' })).toBe(true);
    expect(isElectricVehicle({ fuelType: 'Petrol' })).toBe(false);
    expect(resolveSelfDrivePhotoSlots('car')).toHaveLength(8);
    expect(resolveSelfDrivePhotoSlots('bike')).toHaveLength(6);

    const normalized = normalizeSelfDrivePhotoSet(photoSet('car', 'pre'), 'car');
    expect(normalized.photoSet).toHaveLength(8);
    expect(normalized.photoSet.map((photo) => photo.slot)).toEqual(
      [...normalized.photoSet.map((photo) => photo.slot)].sort(),
    );
    expect(normalized.photoSetHash).toMatch(/^[a-f0-9]{64}$/);
    expect(normalizeSelfDrivePhotoSet(photoSet('car', 'pre'), 'car').photoSetHash).toBe(
      normalized.photoSetHash,
    );

    expect(() => normalizeSelfDrivePhotoSet([], 'car')).toThrow(BadRequestException);
    const missing: any = (() => {
      try {
        normalizeSelfDrivePhotoSet(photoSet('car', 'pre', { rear: null }), 'car');
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(codeOf(missing)).toBe('SELF_DRIVE_PHOTO_SET_INCOMPLETE');
    expect(missing.getResponse()).toMatchObject({ missingSlots: ['rear'] });

    const dupRef = photoSet('car', 'pre');
    dupRef[1].fileRef = dupRef[0].fileRef;
    const dupRefError: any = (() => {
      try {
        normalizeSelfDrivePhotoSet(dupRef, 'car');
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(codeOf(dupRefError)).toBe('SELF_DRIVE_PHOTO_DUPLICATE');
    expect(dupRefError.getResponse()).toMatchObject({ reason: 'duplicate_file_ref' });

    const dupHash = photoSet('car', 'pre');
    dupHash[1].imageHash = dupHash[0].imageHash;
    const dupHashError: any = (() => {
      try {
        normalizeSelfDrivePhotoSet(dupHash, 'car');
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(codeOf(dupHashError)).toBe('SELF_DRIVE_PHOTO_DUPLICATE');
    expect(dupHashError.getResponse()).toMatchObject({ reason: 'duplicate_image_hash' });

    const badHash = photoSet('car', 'pre');
    badHash[0].imageHash = 'not-a-hash';
    expect(() => normalizeSelfDrivePhotoSet(badHash, 'car')).toThrow(BadRequestException);
    const badRef = photoSet('car', 'pre');
    badRef[0].fileRef = 'bad ref with spaces';
    expect(() => normalizeSelfDrivePhotoSet(badRef, 'car')).toThrow(BadRequestException);
    expect(() => normalizeSelfDrivePhotoSet(photoSet('car', 'pre'), 'car')).not.toThrow();
    expect(() => canonicalJson({ b: 1, a: { d: 2, c: [3, undefined] } })).not.toThrow();
  });

  it('validates scratch/odometer/fuel/battery checks and maps damage evidence', () => {
    const booking = { _id: 'booking_1', bookingNumber: 'BK-1', companyId: 'comp_a', withDriver: false, assetClass: 'car' };
    const vehicle = baseVehicle();
    const validPre = validateSelfDriveSubmission({
      booking,
      type: 'pickup',
      vehicle,
      dto: {
        photoSet: photoSet('car', 'pre'),
        checklist: baseChecklist({
          odometerKm: 1000,
          exteriorScratches: [
            { zone: 'left_door', description: 'Existing door scratch', severity: 'minor', photoSlots: ['left'] },
          ],
        }),
      },
      submittedById: 'staff_1',
    });
    expect(validPre.selfDrive).toMatchObject({
      phase: 'pre',
      photoSetComplete: true,
      checklistComplete: true,
      signStatus: 'pending',
      signRequired: ['customer'],
    });
    expect(validPre.selfDrive.photoSetHash).toMatch(/^[a-f0-9]{64}$/);
    expect(validPre.damage).toHaveLength(1);
    expect(validPre.damage[0]).toMatchObject({
      zone: 'left_door',
      preExisting: true,
      photoSlots: ['left'],
      photoRefs: ['private/handover/2026/12/pre-left-a.jpg'],
    });
    expect(validPre.damage[0].evidenceHash).toMatch(/^[a-f0-9]{64}$/);
    expect(validPre.damageClaim).toEqual({ status: 'none', baseline: true, baselineDamageCount: 1 });
    expect(validPre.checklist).toMatchObject({
      documentsOk: true,
      odometerKm: 1000,
      fuelLevelPct: 80,
      scratchCheck: 'noted',
      exteriorScratches: [
        expect.objectContaining({ zone: 'left_door', preExisting: true, photoSlots: ['left'] }),
      ],
    });
    expect(validPre.media.photoSet).toHaveLength(8);
    expect(validPre.media.photoSetHash).toBe(validPre.photoSetHash);
    expect(validPre.media.photoRefs).toHaveLength(8);

    // Missing/false required checklist booleans or scratch array is rejected.
    const cases: Array<[Record<string, any>, string]> = [
      [{ documentsOk: false }, 'SELF_DRIVE_CHECKLIST_INCOMPLETE'],
      [{ lightsOk: false }, 'SELF_DRIVE_CHECKLIST_INCOMPLETE'],
      [{ tyresOk: false }, 'SELF_DRIVE_CHECKLIST_INCOMPLETE'],
      [{ exteriorOk: false }, 'SELF_DRIVE_CHECKLIST_INCOMPLETE'],
      [{ exteriorScratches: undefined }, 'SELF_DRIVE_CHECKLIST_INCOMPLETE'],
      [{ odometerKm: undefined }, 'SELF_DRIVE_CHECKLIST_INCOMPLETE'],
      [{ odometerKm: -1 }, 'SELF_DRIVE_ODOMETER_INVALID'],
      [{ fuelLevelPct: 101 }, 'SELF_DRIVE_FUEL_INVALID'],
      [{ fuelLevelPct: undefined }, 'SELF_DRIVE_FUEL_INVALID'],
      [{ exteriorScratches: [{ zone: 'front', description: 'scratch', photoSlots: ['unknown'] }] }, 'SELF_DRIVE_DAMAGE_INVALID'],
      [{ exteriorScratches: [{ zone: '', description: 'scratch', photoSlots: ['front'] }] }, 'SELF_DRIVE_DAMAGE_INVALID'],
      [{ exteriorScratches: [{ zone: 'front', description: 'scratch', photoSlots: [] }] }, 'SELF_DRIVE_DAMAGE_INVALID'],
    ];
    for (const [override, expectedCode] of cases) {
      const error = (() => {
        try {
          validateSelfDriveSubmission({
            booking,
            type: 'pickup',
            vehicle,
            dto: { photoSet: photoSet('car', 'pre'), checklist: baseChecklist(override) },
          });
        } catch (error) {
          return error;
        }
        return null;
      })();
      expect(error).toBeInstanceOf(BadRequestException);
      expect(codeOf(error)).toBe(expectedCode);
    }

    // Electric vehicles require battery state instead of fuel.
    const ev = baseVehicle({ fuelType: 'Electric' });
    const evValid = validateSelfDriveSubmission({
      booking,
      type: 'pickup',
      vehicle: ev,
      dto: {
        photoSet: photoSet('car', 'ev'),
        checklist: baseChecklist({ fuelLevelPct: undefined, batteryLevelPct: 92, odometerKm: 500 }),
      },
    });
    expect(evValid.electric).toBe(true);
    expect(evValid.batteryLevel).toBe(92);
    expect(evValid.fuelLevel).toBeUndefined();
    expect(evValid.selfDrive.checks.gaugeType).toBe('battery');
    const evMissing = (() => {
      try {
        validateSelfDriveSubmission({
          booking,
          type: 'pickup',
          vehicle: ev,
          dto: {
            photoSet: photoSet('car', 'ev2'),
            checklist: baseChecklist({ fuelLevelPct: undefined, odometerKm: 500 }),
          },
        });
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(codeOf(evMissing)).toBe('SELF_DRIVE_BATTERY_INVALID');
    const evOutOfRange = (() => {
      try {
        validateSelfDriveSubmission({
          booking,
          type: 'pickup',
          vehicle: ev,
          dto: {
            photoSet: photoSet('car', 'ev3'),
            checklist: baseChecklist({ fuelLevelPct: undefined, batteryLevelPct: 120, odometerKm: 500 }),
          },
        });
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(codeOf(evOutOfRange)).toBe('SELF_DRIVE_BATTERY_INVALID');

    // Bike checklist requires helmet count.
    const bike = baseVehicle({ assetClass: 'bike' });
    const bikeValid = validateSelfDriveSubmission({
      booking: { ...booking, assetClass: 'bike' },
      type: 'pickup',
      vehicle: bike,
      dto: {
        photoSet: photoSet('bike', 'bike'),
        checklist: baseChecklist({ helmetCount: 2 }),
      },
    });
    expect(bikeValid.photoSet).toHaveLength(6);
    expect(bikeValid.checklist.helmetCount).toBe(2);
    const bikeMissing = (() => {
      try {
        validateSelfDriveSubmission({
          booking: { ...booking, assetClass: 'bike' },
          type: 'pickup',
          vehicle: bike,
          dto: { photoSet: photoSet('bike', 'bike2'), checklist: baseChecklist() },
        });
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(codeOf(bikeMissing)).toBe('SELF_DRIVE_CHECKLIST_INCOMPLETE');

    // Post-ride odometer cannot roll back and new damage proposes a claim.
    const postSingle = validateSelfDriveSubmission({
      booking: { ...booking, pickupHandover: { status: 'approved', odometer: 1000 } },
      type: 'return',
      vehicle,
      dto: {
        photoSet: photoSet('car', 'post'),
        checklist: baseChecklist({
          odometerKm: 1250,
          fuelLevelPct: 65,
          exteriorScratches: [
            { zone: 'rear_bumper', description: 'New bumper scratch', severity: 'major', photoSlots: ['rear'], charge: 1500 },
            { zone: 'left_door', description: 'Existing scratch', photoSlots: ['left'], preExisting: true },
          ],
        }),
      },
      submittedById: 'staff_1',
    });
    expect(postSingle.selfDrive.checks).toMatchObject({
      newDamageCount: 1,
      preExistingDamageCount: 1,
      scratchCount: 2,
    });
    expect(postSingle.damageClaim).toMatchObject({
      status: 'proposed',
      amount: 1500,
    });
    expect(postSingle.damageClaim.lineItems).toHaveLength(1);
    expect(postSingle.damageClaim.lineItems[0]).toMatchObject({
      zone: 'rear_bumper',
      preExisting: false,
      photoRefs: ['private/handover/2026/12/post-rear-a.jpg'],
      charge: 1500,
    });

    const rollback: any = (() => {
      try {
        validateSelfDriveSubmission({
          booking: { ...booking, pickupHandover: { status: 'approved', odometer: 1000 } },
          type: 'return',
          vehicle,
          dto: { photoSet: photoSet('car', 'post2'), checklist: baseChecklist({ odometerKm: 900 }) },
        });
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(codeOf(rollback)).toBe('SELF_DRIVE_ODOMETER_ROLLBACK');
    expect(rollback.getResponse()).toMatchObject({ previousOdometer: 1000, odometerKm: 900 });
  });

  it('evaluates handover readiness and detects stale signatures', () => {
    const booking = baseBooking({ withDriver: false });
    const inspection: any = {
      _id: 'insp_1',
      companyId: 'comp_a',
      bookingId: 'booking_1',
      type: 'pickup',
      checklist: baseChecklist(),
      damage: [],
      odometer: 1000,
      fuelLevel: 80,
      selfDrive: {
        phase: 'pre',
        photoSet: photoSet('car', 'pre'),
        photoSetHash: 'hash_photo',
        photoSetComplete: true,
        checklistComplete: true,
        damageEvidence: [],
      },
      signatures: {},
    };
    const notApplicable = evaluateSelfDriveHandoverReadiness({ withDriver: true }, inspection);
    expect(notApplicable).toMatchObject({ applicable: false, ready: true });

    const incomplete = evaluateSelfDriveHandoverReadiness(booking, { ...inspection, selfDrive: null });
    expect(incomplete.ready).toBe(false);
    expect(incomplete.reasons).toEqual(['INSPECTION_INCOMPLETE', 'ESIGN_REQUIRED']);

    const hash = computeSelfDriveDocumentHash(booking, inspection);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(computeSelfDriveDocumentHash(booking, inspection)).toBe(hash);
    expect(
      computeSelfDriveDocumentHash(booking, {
        ...inspection,
        checklist: { ...inspection.checklist, odometerKm: 1001 },
      }),
    ).not.toBe(hash);

    const signed = {
      ...inspection,
      selfDrive: { ...inspection.selfDrive, signStatus: 'signed', signComplete: true },
      signatures: {
        customer: {
          verified: true,
          envelopeId: 'env_1',
          signatureHash: 'sig_hash',
          documentHash: hash,
        },
      },
    };
    expect(evaluateSelfDriveHandoverReadiness(booking, signed)).toMatchObject({
      applicable: true,
      ready: true,
      reasons: [],
      signComplete: true,
    });
    expect(
      evaluateSelfDriveHandoverReadiness(booking, {
        ...signed,
        checklist: { ...signed.checklist, odometerKm: 1001 },
      }),
    ).toMatchObject({ ready: false, reasons: ['ESIGN_STALE'] });
    expect(
      evaluateSelfDriveHandoverReadiness(booking, { ...signed, signatures: {} }),
    ).toMatchObject({ ready: false, reasons: ['ESIGN_REQUIRED'] });
  });

  it('exposes self-drive controller routes with permissions', () => {
    const proto = InspectionsController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, proto.submitSelfDrive)).toBe('self-drive');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.submitSelfDrive)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, proto.submitSelfDrive)).toEqual(['inspection.manage']);
    expect(Reflect.getMetadata(PATH_METADATA, proto.uploadSelfDrivePhoto)).toBe('self-drive/photo');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, proto.uploadSelfDrivePhoto)).toEqual(['inspection.manage']);
    expect(Reflect.getMetadata(PATH_METADATA, proto.signSelfDrive)).toBe(':id/self-drive/sign');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.signSelfDrive)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, proto.signSelfDrive)).toEqual(['inspection.verify']);
    expect(Reflect.getMetadata(PATH_METADATA, proto.getSelfDrive)).toBe(':id/self-drive');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.getSelfDrive)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, proto.getSelfDrive)).toEqual(['inspection.view']);
  });
});

describe('self-drive 360 inspection + e-sign flow (Chunk 6.3)', () => {
  it('uploads a validated private self-drive photo with SHA-256 hash', async () => {
    const h = makeHarness();
    const result = await h.service.uploadSelfDrivePhoto(
      {
        buffer: PNG_BYTES,
        mimetype: 'image/png',
        originalname: 'front.png',
        size: PNG_BYTES.length,
      } as any,
      'comp_a',
    );
    expect(result).toMatchObject({
      fileRef: 'private/handover/2026/12/self-drive.png',
      url: '/api/v1/media/private/handover/2026/12/self-drive.png',
      mimeType: 'image/png',
      sizeBytes: PNG_BYTES.length,
      fileName: 'front.png',
      imageHash: sha256Hex(PNG_BYTES),
    });
    expect(h.storage.savePrivate).toHaveBeenCalledWith(
      PNG_BYTES,
      'self-drive.png',
      'image/png',
      'handover',
      7 * 24 * 3600,
      'comp_a',
    );

    const noFile = await captureError(async () => h.service.uploadSelfDrivePhoto(undefined, 'comp_a'));
    expect(codeOf(noFile)).toBe('SELF_DRIVE_PHOTO_INVALID');
    const wrongMime = await captureError(async () =>
      h.service.uploadSelfDrivePhoto(
        { buffer: PNG_BYTES, mimetype: 'image/gif', originalname: 'front.gif', size: PNG_BYTES.length } as any,
        'comp_a',
      ),
    );
    expect(codeOf(wrongMime)).toBe('SELF_DRIVE_PHOTO_INVALID');
    const wrongMagic = await captureError(async () =>
      h.service.uploadSelfDrivePhoto(
        {
          buffer: Buffer.from('not-an-image'),
          mimetype: 'image/png',
          originalname: 'front.png',
          size: 12,
        } as any,
        'comp_a',
      ),
    );
    expect(codeOf(wrongMagic)).toBe('SELF_DRIVE_PHOTO_INVALID');
    const tooLarge = await captureError(async () =>
      h.service.uploadSelfDrivePhoto(
        {
          buffer: Buffer.alloc(16),
          mimetype: 'image/png',
          originalname: 'front.png',
          size: 8 * 1024 * 1024 + 1,
        } as any,
        'comp_a',
      ),
    );
    expect(codeOf(tooLarge)).toBe('SELF_DRIVE_PHOTO_TOO_LARGE');
    expect(h.storage.savePrivate).toHaveBeenCalledTimes(1);
  });

  it('submits pre-ride 360 inspection with baseline scratch evidence linked to booking, and blocks approval until customer e-sign', async () => {
    const h = makeHarness();
    const preChecklist = baseChecklist({
      odometerKm: 1000,
      fuelLevelPct: 80,
      exteriorScratches: [
        { zone: 'left_door', description: 'Existing small door scratch', severity: 'minor', photoSlots: ['left'] },
      ],
    });
    const inspection = await h.service.submitSelfDriveInspection(SUBMITTER, {
      bookingId: 'booking_1',
      phase: 'pre',
      photoSet: photoSet('car', 'pre'),
      checklist: preChecklist,
      notes: 'Customer present at handover',
    });
    expect(inspection).toMatchObject({
      companyId: 'comp_a',
      bookingId: 'booking_1',
      type: 'pickup',
      status: 'submitted',
      submittedByRole: 'staff',
      submittedById: 'staff_1',
      odometer: 1000,
      meterReading: 1000,
      meterType: 'km',
      fuelLevel: 80,
    });
    expect(inspection.selfDrive).toMatchObject({
      phase: 'pre',
      photoSetComplete: true,
      checklistComplete: true,
      signStatus: 'pending',
      signComplete: false,
      damageEvidence: [
        expect.objectContaining({
          zone: 'left_door',
          preExisting: true,
          photoSlots: ['left'],
          photoRefs: ['private/handover/2026/12/pre-left-a.jpg'],
        }),
      ],
    });
    expect(inspection.damageClaim).toEqual({ status: 'none', baseline: true, baselineDamageCount: 1 });
    expect(inspection.media.photoSet).toHaveLength(8);
    expect(inspection.media.photoSetHash).toBe(inspection.selfDrive.photoSetHash);
    expect(inspection.immutableHash).toMatch(/^[a-f0-9]{64}$/);

    expect(h.booking.pickupHandover).toMatchObject({
      status: 'submitted',
      inspectionId: 'insp_1',
      submittedBy: 'staff_1',
    });
    expect(h.booking.pickupHandover.selfDrive).toMatchObject({
      phase: 'pre',
      photoSetHash: inspection.selfDrive.photoSetHash,
      photoCount: 8,
      checklistComplete: true,
      signStatus: 'pending',
      damageCount: 1,
    });
    expect(h.booking.damageEvidence).toEqual([
      expect.objectContaining({
        inspectionId: 'insp_1',
        inspectionType: 'pickup',
        phase: 'pre',
        bookingId: 'booking_1',
        bookingNumber: 'BK-1001',
        zone: 'left_door',
        preExisting: true,
        evidenceHash: inspection.damage[0].evidenceHash,
      }),
    ]);
    expect(h.auditLog.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'inspection.pickup.submitted',
        entity: 'booking',
        entityId: 'booking_1',
      }),
    );

    // Approval is blocked until the customer completes the e-signature.
    const blocked = await captureError(() => h.service.approve(APPROVER, 'insp_1'));
    expect(blocked).toBeInstanceOf(BadRequestException);
    expect(codeOf(blocked)).toBe('SELF_DRIVE_ESIGN_REQUIRED');
    expect(inspection.status).toBe('submitted');

    // A staff-only signature does not unblock the handover.
    const staffSigned = await h.service.signSelfDriveHandover(
      APPROVER,
      'insp_1',
      { role: 'staff', signerName: 'Counter Staff', signatureDataUrl: SIGNATURE },
      { ip: '10.0.0.1', userAgent: 'jest' },
    );
    expect(staffSigned).toMatchObject({ role: 'staff', signComplete: false, signStatus: 'pending' });
    const stillBlocked = await captureError(() => h.service.approve(APPROVER, 'insp_1'));
    expect(codeOf(stillBlocked)).toBe('SELF_DRIVE_ESIGN_REQUIRED');

    const signed = await h.service.signSelfDriveHandover(
      APPROVER,
      'insp_1',
      { role: 'customer', signerName: 'Asha Rao', otpVerified: true, signatureDataUrl: SIGNATURE },
      { ip: '10.0.0.1', userAgent: 'jest' },
    );
    expect(signed).toMatchObject({
      success: true,
      inspectionId: 'insp_1',
      type: 'pickup',
      role: 'customer',
      provider: 'local-deterministic',
      verificationMethod: 'local-sha256-deterministic',
      signComplete: true,
      signStatus: 'signed',
    });
    expect(signed.signatureHash).toMatch(/^[a-f0-9]{64}$/);
    expect(signed.documentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(signed.envelopeId).toBeTruthy();
    expect(inspection.signatures.customer).toMatchObject({
      role: 'customer',
      signerName: 'Asha Rao',
      verified: true,
      otpVerified: true,
      provider: 'local-deterministic',
      documentHash: signed.documentHash,
      signatureHash: signed.signatureHash,
    });
    expect(inspection.signatures.documentHash).toBe(signed.documentHash);
    // Raw signature bytes are never persisted or audited.
    expect(JSON.stringify(inspection)).not.toContain('data:image');
    expect(JSON.stringify(h.auditLog.write.mock.calls)).not.toContain('data:image');
    expect(h.auditLog.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'inspection.selfdrive.signed' }),
    );

    const status = await h.service.getSelfDriveStatus(APPROVER, 'insp_1');
    expect(status).toMatchObject({
      inspectionId: 'insp_1',
      phase: 'pre',
      status: 'submitted',
      readiness: { applicable: true, ready: true, reasons: [], signComplete: true },
      signatures: {
        customer: expect.objectContaining({ verified: true, signerName: 'Asha Rao' }),
        staff: expect.objectContaining({ verified: true, signerName: 'Counter Staff' }),
      },
    });
    expect(status.selfDrive).toMatchObject({
      photoSetComplete: true,
      checklistComplete: true,
      signStatus: 'signed',
      signComplete: true,
      photoCount: 8,
      damageEvidence: [expect.objectContaining({ zone: 'left_door', preExisting: true })],
    });

    // Duplicate signing is rejected, as is a malformed signature.
    const duplicateSign = await captureError(() =>
      h.service.signSelfDriveHandover(APPROVER, 'insp_1', {
        role: 'customer',
        signatureDataUrl: SIGNATURE,
      }),
    );
    expect(codeOf(duplicateSign)).toBe('SELF_DRIVE_ALREADY_SIGNED');
    const badSignature = await captureError(() =>
      h.service.signSelfDriveHandover(APPROVER, 'insp_1', {
        role: 'customer',
        signatureDataUrl: 'not-a-data-url',
      }),
    );
    expect(codeOf(badSignature)).toBe('SELF_DRIVE_SIGNATURE_INVALID');

    // Approved self-drive pickup unlocks the ride and carries signed evidence.
    const approved = await h.service.approve(APPROVER, 'insp_1');
    expect(approved.status).toBe('approved');
    expect(approved.approvedBy).toBe('staff_2');
    expect(h.booking.status).toBe('Ride Started');
    expect(h.booking.pickupHandover).toMatchObject({
      status: 'approved',
      inspectionId: 'insp_1',
      odometer: 1000,
      selfDrive: {
        phase: 'pre',
        photoSetHash: inspection.selfDrive.photoSetHash,
        photoSetComplete: true,
        checklistComplete: true,
        signStatus: 'signed',
        signComplete: true,
        documentHash: signed.documentHash,
        damageCount: 1,
      },
    });
    expect(h.auditLog.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'inspection.pickup.approved' }),
    );

    // Once inspection evidence changes after signing, approval is blocked as stale.
    const h2 = makeHarness({ booking: baseBooking({ status: 'Pending' }) });
    const first = await h2.service.submitSelfDriveInspection(SUBMITTER, {
      bookingId: 'booking_1',
      phase: 'pre',
      photoSet: photoSet('car', 'pre'),
      checklist: baseChecklist(),
    });
    await h2.service.signSelfDriveHandover(APPROVER, String(first._id), {
      role: 'customer',
      signatureDataUrl: SIGNATURE,
    });
    (first as any).checklist.odometerKm = 1005;
    const stale = await captureError(() => h2.service.approve(APPROVER, String(first._id)));
    expect(codeOf(stale)).toBe('SELF_DRIVE_ESIGN_STALE');
    expect(first.status).toBe('submitted');
  });

  it('submits post-ride inspection, links new damage evidence to booking, and completes only after e-sign', async () => {
    const booking = baseBooking({
      status: 'Ride Started',
      pickupHandover: {
        status: 'approved',
        inspectionId: 'insp_pre',
        odometer: 1000,
        meterReading: 1000,
        meterType: 'km',
        fuelLevel: 80,
        selfDrive: { phase: 'pre', signStatus: 'signed', signComplete: true },
      },
    });
    const h = makeHarness({ booking, paidTotal: 5000, pendingPayments: 0 });
    const postChecklist = baseChecklist({
      odometerKm: 1250,
      fuelLevelPct: 65,
      exteriorScratches: [
        { zone: 'rear_bumper', description: 'Deep rear bumper scratch', severity: 'major', photoSlots: ['rear'], charge: 1500 },
        { zone: 'left_door', description: 'Old scratch still present', photoSlots: ['left'], preExisting: true },
      ],
    });
    const inspection = await h.service.submitSelfDriveInspection(SUBMITTER, {
      bookingId: 'booking_1',
      phase: 'post',
      photoSet: photoSet('car', 'post'),
      checklist: postChecklist,
    });
    expect(inspection).toMatchObject({
      type: 'return',
      status: 'submitted',
      odometer: 1250,
      fuelLevel: 65,
    });
    expect(inspection.selfDrive).toMatchObject({ phase: 'post', signStatus: 'pending' });
    expect(inspection.selfDrive.checks).toMatchObject({
      newDamageCount: 1,
      preExistingDamageCount: 1,
      odometerKm: 1250,
      fuelLevelPct: 65,
    });
    expect(inspection.damageClaim).toMatchObject({ status: 'proposed', amount: 1500 });
    expect(inspection.damageClaim.lineItems).toHaveLength(1);
    expect(h.booking.returnHandover).toMatchObject({
      status: 'submitted',
      inspectionId: 'insp_1',
      selfDrive: { phase: 'post', signStatus: 'pending', damageCount: 2 },
    });
    expect(h.booking.damageEvidence).toEqual([
      expect.objectContaining({
        inspectionId: 'insp_1',
        inspectionType: 'return',
        phase: 'post',
        bookingId: 'booking_1',
        zone: 'rear_bumper',
        preExisting: false,
        charge: 1500,
        evidenceHash: inspection.damage[0].evidenceHash,
      }),
      expect.objectContaining({
        inspectionId: 'insp_1',
        inspectionType: 'return',
        phase: 'post',
        zone: 'left_door',
        preExisting: true,
      }),
    ]);

    const blocked = await captureError(() => h.service.approve(APPROVER, 'insp_1'));
    expect(codeOf(blocked)).toBe('SELF_DRIVE_ESIGN_REQUIRED');
    await h.service.signSelfDriveHandover(APPROVER, 'insp_1', {
      role: 'customer',
      signerName: 'Asha Rao',
      signatureDataUrl: SIGNATURE,
    });
    const approved = await h.service.approve(APPROVER, 'insp_1');
    expect(approved.status).toBe('approved');
    expect(h.booking.status).toBe('Completed');
    expect(h.booking.returnHandover).toMatchObject({
      status: 'approved',
      inspectionId: 'insp_1',
      odometer: 1250,
      fuelLevel: 65,
      selfDrive: {
        phase: 'post',
        signStatus: 'signed',
        signComplete: true,
        damageCount: 2,
      },
    });
    expect(h.booking.damageEvidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ inspectionId: 'insp_1', zone: 'rear_bumper', preExisting: false }),
      ]),
    );
    expect(h.state.assertCompletionGates).toHaveBeenCalled();

    // Rollback is rejected before any return handover/inspection is stored.
    const rollbackBooking = baseBooking({
      status: 'Ride Started',
      pickupHandover: {
        status: 'approved',
        odometer: 1000,
        meterReading: 1000,
        meterType: 'km',
      },
    });
    const hRollback = makeHarness({ booking: rollbackBooking });
    const rollback = await captureError(() =>
      hRollback.service.submitSelfDriveInspection(SUBMITTER, {
        bookingId: 'booking_1',
        phase: 'post',
        photoSet: photoSet('car', 'post-rb'),
        checklist: baseChecklist({ odometerKm: 900 }),
      }),
    );
    expect(codeOf(rollback)).toBe('SELF_DRIVE_ODOMETER_ROLLBACK');
    expect(hRollback.inspectionsModel.create).not.toHaveBeenCalled();
  });

  it('rejects self-drive endpoints for non-self-drive bookings and invalid phase', async () => {
    const booking = baseBooking({ withDriver: true });
    const h = makeHarness({ booking });
    const notApplicable = await captureError(() =>
      h.service.submitSelfDriveInspection(SUBMITTER, {
        bookingId: 'booking_1',
        phase: 'pre',
        photoSet: photoSet('car', 'pre'),
        checklist: baseChecklist(),
      }),
    );
    expect(codeOf(notApplicable)).toBe('SELF_DRIVE_NOT_APPLICABLE');

    const hSelfDrive = makeHarness();
    const badPhase = await captureError(() =>
      hSelfDrive.service.submitSelfDriveInspection(SUBMITTER, {
        bookingId: 'booking_1',
        phase: 'mid',
        photoSet: photoSet('car', 'pre'),
        checklist: baseChecklist(),
      }),
    );
    expect(codeOf(badPhase)).toBe('SELF_DRIVE_PHASE_INVALID');

    // Signing a non-self-drive inspection is refused.
    const inspection = await h.service.submitStaff(SUBMITTER, {
      bookingId: 'booking_1',
      type: 'pickup',
      checklist: { odometerKm: 1000, fuelLevelPct: 80, exteriorOk: true, documentsOk: true },
      odometer: 1000,
      fuelLevel: 80,
    });
    const signNotApplicable = await captureError(() =>
      h.service.signSelfDriveHandover(APPROVER, String(inspection._id), {
        role: 'customer',
        signatureDataUrl: SIGNATURE,
      }),
    );
    expect(codeOf(signNotApplicable)).toBe('SELF_DRIVE_NOT_APPLICABLE');
  });
});
