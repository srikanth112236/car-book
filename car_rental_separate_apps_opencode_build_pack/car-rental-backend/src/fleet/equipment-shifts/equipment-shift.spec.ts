import 'reflect-metadata';
import { BadRequestException, ConflictException, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { buildDeliveryCollectionSpecs } from '../../delivery/schemas/delivery-index-manifest';
import { EquipmentShiftSchema } from './schemas/equipment-shift.schema';
import { EquipmentShiftsController } from './equipment-shifts.controller';
import { EquipmentShiftsService } from './equipment-shifts.service';
import {
  EQUIPMENT_HOUR_MISMATCH_TOLERANCE_DEFAULT_H,
  EQUIPMENT_IDLE_THRESHOLD_DEFAULT_MIN,
  computeHourMeterSummary,
  computeShiftActivity,
  isCommercialEquipmentClass,
  normalizeAttachmentCheck,
  normalizeGeofenceSnapshot,
  normalizeHourMeterPhoto,
  normalizeOperatorCheck,
  normalizeShiftLogEntry,
  normalizeShiftPing,
  parseHourMeterReading,
  pointInGeofence,
  resolveEquipmentHourMismatchToleranceHours,
  resolveEquipmentIdleThresholdMinutes,
  sha256Hex,
} from './equipment-shift.rules';

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('hour-meter-photo'),
]);
const T0 = new Date('2026-12-19T08:00:00.000Z');
const T1 = new Date('2026-12-19T13:00:00.000Z');
const USER: any = {
  sub: 'staff_1',
  companyId: 'comp_a',
  branchIds: ['br_a'],
  allBranches: true,
  permissions: ['*'],
};
const CENTER = { lat: 12.9716, lng: 77.5946 };
const FAR = { lat: 12.99, lng: 77.62 };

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

function matches(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter || {})) {
    if (key === '$or') {
      const clauses = Array.isArray(expected) ? expected : [];
      if (!clauses.some((clause) => matches(doc, clause))) return false;
      continue;
    }
    const actual = doc?.[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
      for (const [op, value] of Object.entries(expected)) {
        if (op === '$in') {
          if (!(value as any[]).some((entry) => String(entry) === String(actual))) return false;
        } else if (op === '$ne') {
          if (actual === value) return false;
        } else {
          return false;
        }
      }
      continue;
    }
    if (actual instanceof Date || expected instanceof Date) {
      if (new Date(actual).getTime() !== new Date(expected).getTime()) return false;
    } else if (String(actual ?? '') !== String(expected ?? '')) {
      return false;
    }
  }
  return true;
}

function applySet(doc: any, update: Record<string, any>) {
  for (const [key, value] of Object.entries(update.$set ?? {})) doc[key] = clone(value);
}

class FakeModel {
  rows: any[];
  createError?: any;

  constructor(rows: any[] = []) {
    this.rows = rows.map(clone);
  }

  findOne(filter: Record<string, any> = {}) {
    const row = this.rows.find((entry) => matches(entry, filter)) ?? null;
    return { lean: async () => (row ? clone(row) : null) };
  }

  find(filter: Record<string, any> = {}) {
    let sortSpec: Record<string, number> = {};
    let limitCount: number | undefined;
    const query: any = {
      sort(spec: Record<string, number>) {
        sortSpec = spec;
        return query;
      },
      limit(count: number) {
        limitCount = count;
        return query;
      },
      lean: async () => {
        let rows = this.rows.filter((entry) => matches(entry, filter)).map(clone);
        const [field, direction] = Object.entries(sortSpec)[0] ?? [];
        if (field) {
          rows.sort((a, b) => {
            const left = new Date(a[field]).getTime();
            const right = new Date(b[field]).getTime();
            return (left - right) * (direction === -1 ? -1 : 1);
          });
        }
        if (limitCount !== undefined) rows = rows.slice(0, limitCount);
        return rows;
      },
    };
    return query;
  }

  async create(input: any) {
    if (this.createError) throw this.createError;
    const doc = { _id: `row_${this.rows.length + 1}`, ...clone(input) };
    this.rows.push(doc);
    return clone(doc);
  }

  async findOneAndUpdate(filter: Record<string, any>, update: Record<string, any>, _options?: any) {
    const row = this.rows.find((entry) => matches(entry, filter));
    if (!row) return null;
    applySet(row, update);
    return clone(row);
  }

  async updateOne(filter: Record<string, any>, update: Record<string, any>) {
    const row = this.rows.find((entry) => matches(entry, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    applySet(row, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }
}

function baseBooking(overrides: Record<string, any> = {}) {
  return {
    _id: 'booking_1',
    companyId: 'comp_a',
    branchId: 'br_a',
    bookingNumber: 'BK-EQ-1',
    assetClass: 'jcb',
    vehicleId: 'veh_1',
    projectSiteId: 'site_1',
    status: 'Confirmed',
    ...overrides,
  };
}

function baseVehicle(overrides: Record<string, any> = {}) {
  return {
    _id: 'veh_1',
    companyId: 'comp_a',
    assetClass: 'jcb',
    engineHours: 100,
    currentKm: 0,
    ...overrides,
  };
}

function baseGeofence(overrides: Record<string, any> = {}) {
  return {
    _id: 'geo_1',
    companyId: 'comp_a',
    name: 'Site A',
    type: 'circle',
    centerLat: CENTER.lat,
    centerLng: CENTER.lng,
    radiusM: 500,
    active: true,
    ...overrides,
  };
}

function startPayload(overrides: Record<string, any> = {}) {
  return {
    bookingId: 'booking_1',
    geofenceId: 'geo_1',
    operator: { name: 'Ravi Operator', id: 'op_1', licenceNumber: 'DL-1', verified: true },
    attachment: { name: 'Bucket 600mm', id: 'att_1', verified: true },
    hourMeterStartReading: 120.5,
    hourMeterStartPhoto: {
      fileRef: 'private/handover/2026/12/start.png',
      imageHash: sha256Hex('start-photo'),
    },
    location: { lat: CENTER.lat, lng: CENTER.lng },
    notes: 'Morning shift',
    ...overrides,
  };
}

function makeHarness(
  options: {
    booking?: any;
    vehicle?: any;
    geofence?: any;
    shifts?: any[];
  } = {},
) {
  const bookings = new FakeModel([options.booking ?? baseBooking()]);
  const vehicles = new FakeModel([options.vehicle ?? baseVehicle()]);
  const geofences = new FakeModel([options.geofence ?? baseGeofence()]);
  const shifts = new FakeModel(options.shifts ?? []);
  const audit = { write: jest.fn(async () => undefined) };
  const storage = {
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
  const service = new EquipmentShiftsService(
    shifts as any,
    bookings as any,
    vehicles as any,
    geofences as any,
    audit as any,
    storage as any,
  );
  return { service, shifts, bookings, vehicles, geofences, audit, storage };
}

async function captureError(fn: () => Promise<any>): Promise<any> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected function to reject');
}

function syncError(fn: () => any): any {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return null;
}

function codeOf(error: any): string | undefined {
  const response = error?.getResponse?.();
  return response && typeof response === 'object' ? response.code : undefined;
}

describe('commercial equipment shift rules (Chunk 6.4)', () => {
  it('resolves env clamps, equipment classes and validates operator/attachment/hour-meter inputs', () => {
    expect(resolveEquipmentIdleThresholdMinutes({})).toBe(EQUIPMENT_IDLE_THRESHOLD_DEFAULT_MIN);
    expect(resolveEquipmentIdleThresholdMinutes({ EQUIPMENT_IDLE_THRESHOLD_MIN: '0' })).toBe(1);
    expect(resolveEquipmentIdleThresholdMinutes({ EQUIPMENT_IDLE_THRESHOLD_MIN: '999' })).toBe(120);
    expect(resolveEquipmentIdleThresholdMinutes({ EQUIPMENT_IDLE_THRESHOLD_MIN: 'nope' })).toBe(5);
    expect(resolveEquipmentHourMismatchToleranceHours({})).toBe(EQUIPMENT_HOUR_MISMATCH_TOLERANCE_DEFAULT_H);
    expect(resolveEquipmentHourMismatchToleranceHours({ EQUIPMENT_HOUR_MISMATCH_TOLERANCE_H: '-1' })).toBe(0);
    expect(resolveEquipmentHourMismatchToleranceHours({ EQUIPMENT_HOUR_MISMATCH_TOLERANCE_H: '9' })).toBe(2);

    expect(isCommercialEquipmentClass('jcb')).toBe(true);
    expect(isCommercialEquipmentClass('crane')).toBe(true);
    expect(isCommercialEquipmentClass('equipment')).toBe(true);
    expect(isCommercialEquipmentClass('car')).toBe(false);
    expect(isCommercialEquipmentClass('truck')).toBe(false);

    expect(normalizeOperatorCheck({ name: ' Ravi ', id: 'op_1', phone: '9876543210', verified: true })).toEqual({
      name: 'Ravi',
      id: 'op_1',
      phone: '9876543210',
      verified: true,
    });
    expect(normalizeAttachmentCheck({ name: 'Hammer', id: 'att_2', verified: true })).toEqual({
      name: 'Hammer',
      id: 'att_2',
      verified: true,
    });

    const operatorCases: Array<[any, string]> = [
      [undefined, 'EQUIPMENT_OPERATOR_CHECK_FAILED'],
      [{ name: 'A', verified: true }, 'EQUIPMENT_OPERATOR_CHECK_FAILED'],
      [{ name: 'Ravi', verified: false }, 'EQUIPMENT_OPERATOR_CHECK_FAILED'],
    ];
    for (const [raw, expected] of operatorCases) {
      const error = syncError(() => normalizeOperatorCheck(raw));
      expect(error).toBeInstanceOf(BadRequestException);
      expect(codeOf(error)).toBe(expected);
    }
    const attachmentCases: Array<[any, string]> = [
      [undefined, 'EQUIPMENT_ATTACHMENT_CHECK_FAILED'],
      [{ name: 'X', verified: true }, 'EQUIPMENT_ATTACHMENT_CHECK_FAILED'],
      [{ name: 'Bucket', verified: false }, 'EQUIPMENT_ATTACHMENT_CHECK_FAILED'],
    ];
    for (const [raw, expected] of attachmentCases) {
      const error = syncError(() => normalizeAttachmentCheck(raw));
      expect(codeOf(error)).toBe(expected);
    }

    expect(
      normalizeHourMeterPhoto(
        { fileRef: 'private/handover/2026/12/meter.png', imageHash: sha256Hex('meter'), capturedAt: '2026-12-19T08:00:00Z' },
        'start',
      ),
    ).toEqual({
      fileRef: 'private/handover/2026/12/meter.png',
      imageHash: sha256Hex('meter'),
      capturedAt: '2026-12-19T08:00:00.000Z',
    });
    expect(codeOf(syncError(() => normalizeHourMeterPhoto(undefined, 'start')))).toBe(
      'EQUIPMENT_HOUR_METER_PHOTO_REQUIRED',
    );
    expect(codeOf(syncError(() => normalizeHourMeterPhoto({ fileRef: 'bad ref' }, 'end')))).toBe(
      'EQUIPMENT_HOUR_METER_PHOTO_INVALID',
    );
    expect(codeOf(syncError(() => normalizeHourMeterPhoto({ fileRef: 'ok/file.png', imageHash: 'bad' }, 'end')))).toBe(
      'EQUIPMENT_HOUR_METER_PHOTO_INVALID',
    );
    expect(parseHourMeterReading('120.55', 'start')).toBe(120.55);
    expect(codeOf(syncError(() => parseHourMeterReading(-1, 'start')))).toBe(
      'EQUIPMENT_HOUR_METER_READING_INVALID',
    );
    expect(codeOf(syncError(() => parseHourMeterReading(undefined, 'end')))).toBe(
      'EQUIPMENT_HOUR_METER_READING_INVALID',
    );
  });

  it('evaluates circle and polygon geofences and builds geofence snapshots', () => {
    const circle = normalizeGeofenceSnapshot(baseGeofence());
    expect(circle).toMatchObject({ geofenceId: 'geo_1', name: 'Site A', type: 'circle', radiusM: 500 });
    expect(pointInGeofence(circle, CENTER)).toBe(true);
    expect(pointInGeofence(circle, { lat: 12.974, lng: 77.5946 })).toBe(true);
    expect(pointInGeofence(circle, FAR)).toBe(false);
    expect(pointInGeofence(null as any, CENTER)).toBeNull();

    const square = {
      _id: 'geo_poly',
      companyId: 'comp_a',
      name: 'Polygon Site',
      type: 'polygon',
      points: [
        { lat: 12.97, lng: 77.59 },
        { lat: 12.97, lng: 77.60 },
        { lat: 12.98, lng: 77.60 },
        { lat: 12.98, lng: 77.59 },
      ],
      active: true,
    };
    const polygon = normalizeGeofenceSnapshot(square);
    expect(polygon.type).toBe('polygon');
    expect(pointInGeofence(polygon, { lat: 12.975, lng: 77.595 })).toBe(true);
    expect(pointInGeofence(polygon, { lat: 12.99, lng: 77.62 })).toBe(false);
    expect(pointInGeofence(polygon, { lat: 12.97, lng: 77.62 })).toBe(false);

    expect(codeOf(syncError(() => normalizeGeofenceSnapshot({ ...baseGeofence(), radiusM: 0 })))).toBe(
      'EQUIPMENT_GEOFENCE_INVALID',
    );
    expect(
      codeOf(syncError(() => normalizeGeofenceSnapshot({ ...square, points: [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }] }))),
    ).toBe('EQUIPMENT_GEOFENCE_INVALID');
  });

  it('computes geofence-backed idle and waiting timers with threshold episodes', () => {
    const geofence = normalizeGeofenceSnapshot(baseGeofence());
    const summary = computeShiftActivity({
      geofence,
      startedAt: T0,
      idleThresholdMinutes: 5,
      now: T1,
      pings: [
        { at: '2026-12-19T08:00:00.000Z', ...CENTER, moving: false, engineOn: true },
        { at: '2026-12-19T08:06:00.000Z', ...CENTER, moving: true, engineOn: true },
        { at: '2026-12-19T08:10:00.000Z', ...CENTER, moving: false, engineOn: true },
        { at: '2026-12-19T08:13:00.000Z', ...CENTER, moving: false, engineOn: true },
        { at: '2026-12-19T08:20:00.000Z', ...FAR, moving: false, engineOn: true },
        { at: '2026-12-19T08:25:00.000Z', ...FAR, moving: false, engineOn: true },
        { at: '2026-12-19T08:27:00.000Z', ...FAR, moving: true, engineOn: true },
        { at: '2026-12-19T08:30:00.000Z', ...FAR, moving: true, engineOn: true },
      ],
    });
    expect(summary).toMatchObject({
      geofenceConfigured: true,
      geofenceId: 'geo_1',
      pingsCount: 8,
      firstPingAt: '2026-12-19T08:00:00.000Z',
      lastPingAt: '2026-12-19T08:30:00.000Z',
      idleSeconds: 960,
      movingSeconds: 420,
      waitingSeconds: 420,
      outsideGeofenceSeconds: 600,
      idleThresholdExceeded: true,
      waitingThresholdExceeded: true,
      idleTimerExceeded: true,
      lastActivity: 'moving',
      lastInsideGeofence: false,
    });
    expect(summary.idleEpisodes).toHaveLength(2);
    expect(summary.idleEpisodes[0]).toMatchObject({
      startedAt: '2026-12-19T08:00:00.000Z',
      endedAt: '2026-12-19T08:06:00.000Z',
      durationSec: 360,
      thresholdExceeded: true,
    });
    expect(summary.idleEpisodes[1]).toMatchObject({
      startedAt: '2026-12-19T08:10:00.000Z',
      endedAt: '2026-12-19T08:20:00.000Z',
      durationSec: 600,
      thresholdExceeded: true,
    });
    expect(summary.waitingEpisodes).toHaveLength(1);
    expect(summary.waitingEpisodes[0]).toMatchObject({
      startedAt: '2026-12-19T08:20:00.000Z',
      endedAt: '2026-12-19T08:27:00.000Z',
      durationSec: 420,
      thresholdExceeded: true,
    });

    // Below threshold: timer still accrues but episode is not flagged.
    const short = computeShiftActivity({
      geofence,
      startedAt: T0,
      idleThresholdMinutes: 5,
      pings: [
        { at: '2026-12-19T08:00:00.000Z', ...CENTER, moving: false, engineOn: true },
        { at: '2026-12-19T08:02:00.000Z', ...CENTER, moving: false, engineOn: true },
      ],
    });
    expect(short).toMatchObject({
      idleSeconds: 120,
      idleThresholdExceeded: false,
      idleTimerExceeded: false,
      lastActivity: 'idle',
      lastInsideGeofence: true,
    });
    expect(short.idleEpisodes[0]).toMatchObject({ durationSec: 120, thresholdExceeded: false });
    expect(short.idleTimerStartedAt).toBe('2026-12-19T08:00:00.000Z');

    // No geofence: stationary engine-on accrues idle, waiting stays 0.
    const noFence = computeShiftActivity({
      startedAt: T0,
      idleThresholdMinutes: 5,
      pings: [
        { at: '2026-12-19T08:00:00.000Z', ...CENTER, moving: false, engineOn: true },
        { at: '2026-12-19T08:03:00.000Z', ...CENTER, moving: false, engineOn: true },
        { at: '2026-12-19T08:05:00.000Z', ...CENTER, moving: true, engineOn: true },
        { at: '2026-12-19T08:07:00.000Z', ...CENTER, moving: true, engineOn: true },
      ],
    });
    expect(noFence).toMatchObject({
      geofenceConfigured: false,
      geofenceId: null,
      idleSeconds: 300,
      movingSeconds: 120,
      waitingSeconds: 0,
      outsideGeofenceSeconds: 0,
      lastInsideGeofence: null,
      lastActivity: 'moving',
    });

    const ping = normalizeShiftPing({ lat: 12.97, lng: 77.59, speedKph: 5, at: '2026-12-19T08:01:00Z' });
    expect(ping).toMatchObject({ moving: true, engineOn: true, speedKph: 5 });
    expect(ping.at.toISOString()).toBe('2026-12-19T08:01:00.000Z');
    const stationary = normalizeShiftPing({ lat: 12.97, lng: 77.59, speedKph: 1 });
    expect(stationary.moving).toBe(false);
    expect(codeOf(syncError(() => normalizeShiftPing({ lat: 200, lng: 0 })))).toBe('EQUIPMENT_PING_INVALID');
    expect(codeOf(syncError(() => normalizeShiftPing({ lat: 12, lng: 77, speedKph: 999 })))).toBe(
      'EQUIPMENT_PING_INVALID',
    );
    expect(codeOf(syncError(() => normalizeShiftPing({ lat: 12, lng: 77, at: 'not-a-date' })))).toBe(
      'EQUIPMENT_PING_INVALID',
    );
  });

  it('detects hour-meter rollback/mismatch and validates shift log entries', () => {
    const startPhoto = normalizeHourMeterPhoto({ fileRef: 'private/handover/start.png' }, 'start');
    const endPhoto = normalizeHourMeterPhoto({ fileRef: 'private/handover/end.png' }, 'end');
    const ok = computeHourMeterSummary({
      startReading: 120.5,
      endReading: 125,
      startedAt: T0,
      endedAt: T1,
      startPhoto,
      endPhoto,
      toleranceHours: 0.25,
    });
    expect(ok).toMatchObject({
      startReading: 120.5,
      endReading: 125,
      hoursUsed: 4.5,
      elapsedHours: 5,
      toleranceHours: 0.25,
      mismatch: false,
      startedAt: T0.toISOString(),
      endedAt: T1.toISOString(),
    });

    const rollback = syncError(() =>
      computeHourMeterSummary({
        startReading: 120,
        endReading: 119,
        startedAt: T0,
        endedAt: T1,
        startPhoto,
        endPhoto,
        toleranceHours: 0.25,
      }),
    );
    expect(rollback).toBeInstanceOf(BadRequestException);
    expect(codeOf(rollback)).toBe('EQUIPMENT_HOUR_METER_ROLLBACK');
    expect(rollback.getResponse()).toMatchObject({ startReading: 120, endReading: 119 });

    const mismatch = syncError(() =>
      computeHourMeterSummary({
        startReading: 120,
        endReading: 130,
        startedAt: T0,
        endedAt: new Date(T0.getTime() + 3_600_000),
        startPhoto,
        endPhoto,
        toleranceHours: 0.25,
      }),
    );
    expect(mismatch).toBeInstanceOf(BadRequestException);
    expect(codeOf(mismatch)).toBe('EQUIPMENT_HOUR_MISMATCH');
    expect(mismatch.getResponse()).toMatchObject({
      startReading: 120,
      endReading: 130,
      hoursUsed: 10,
      elapsedHours: 1,
      toleranceHours: 0.25,
      mismatchHours: 9,
    });

    const toleranceOk = computeHourMeterSummary({
      startReading: 100,
      endReading: 105.2,
      startedAt: T0,
      endedAt: T1,
      startPhoto,
      endPhoto,
      toleranceHours: 0.25,
    });
    expect(toleranceOk.hoursUsed).toBe(5.2);
    expect(toleranceOk.mismatch).toBe(false);

    const entry = normalizeShiftLogEntry(
      { at: '2026-12-19T09:00:00.000Z', type: 'work', note: 'Trenching', hours: 1.5 },
      { startedAt: T0, endedAt: T1, recordedBy: 'staff_1' },
    );
    expect(entry).toMatchObject({
      type: 'work',
      note: 'Trenching',
      hours: 1.5,
      source: 'operator',
      recordedBy: 'staff_1',
    });
    expect((entry.at as Date).toISOString()).toBe('2026-12-19T09:00:00.000Z');
    expect(normalizeShiftLogEntry({}, { defaultAt: T0, startedAt: T0 }).type).toBe('note');
    expect(codeOf(syncError(() => normalizeShiftLogEntry({ type: 'sleep' }, { startedAt: T0 })))).toBe(
      'EQUIPMENT_SHIFT_LOG_INVALID',
    );
    expect(
      codeOf(syncError(() => normalizeShiftLogEntry({ at: '2026-12-19T07:00:00Z' }, { startedAt: T0 }))),
    ).toBe('EQUIPMENT_SHIFT_LOG_INVALID');
    expect(
      codeOf(
        syncError(() =>
          normalizeShiftLogEntry({ at: '2026-12-19T14:00:00Z' }, { startedAt: T0, endedAt: T1 }),
        ),
      ),
    ).toBe('EQUIPMENT_SHIFT_LOG_INVALID');
    expect(
      codeOf(syncError(() => normalizeShiftLogEntry({ hours: 30 }, { startedAt: T0 }))),
    ).toBe('EQUIPMENT_SHIFT_LOG_INVALID');
  });

  it('keeps the equipment shift schema/indexes in sync with the delivery manifest and controller routes', () => {
    expect(EquipmentShiftSchema.get('collection')).toBe('equipmentshifts');
    const spec = buildDeliveryCollectionSpecs({}).find((entry) => entry.name === 'equipmentshifts')!;
    expect(spec).toBeTruthy();
    expect(spec.domain).toBe('delivery');
    expect(spec.tenantScoped).toBe(true);
    const schemaIndexes = new Map(
      (EquipmentShiftSchema as any).indexes().map(([key, opts]: any) => [opts?.name, { key, opts }]),
    );
    for (const index of spec.indexes) {
      const found: any = schemaIndexes.get(index.name);
      expect(found).toBeTruthy();
      expect(found.key).toEqual(index.key);
      expect(Boolean(found.opts.unique)).toBe(Boolean(index.unique));
    }
    expect(spec.indexes.map((index) => index.name)).toEqual([
      'ux_equipmentshifts_shift_id',
      'ix_equipmentshifts_company_booking',
      'ix_equipmentshifts_company_vehicle_status',
      'ix_equipmentshifts_company_site_status',
    ]);

    const proto = EquipmentShiftsController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, EquipmentShiftsController)).toBe('equipment-shifts');
    expect(Reflect.getMetadata(PATH_METADATA, proto.uploadPhoto)).toBe('photo');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.uploadPhoto)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, proto.uploadPhoto)).toEqual(['inspection.manage']);
    expect(Reflect.getMetadata(METHOD_METADATA, proto.start)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, proto.start)).toEqual(['inspection.manage']);
    expect(Reflect.getMetadata(METHOD_METADATA, proto.list)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, proto.list)).toEqual(['inspection.view']);
    expect(Reflect.getMetadata(METHOD_METADATA, proto.ping)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PATH_METADATA, proto.ping)).toBe(':id/pings');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, proto.ping)).toEqual(['inspection.manage']);
    expect(Reflect.getMetadata(PATH_METADATA, proto.log)).toBe(':id/log');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, proto.log)).toEqual(['inspection.manage']);
    expect(Reflect.getMetadata(PATH_METADATA, proto.end)).toBe(':id/end');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.end)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, proto.end)).toEqual(['inspection.manage']);
    expect(Reflect.getMetadata(PATH_METADATA, proto.evidenceBundle)).toBe(':id/evidence-bundle');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.evidenceBundle)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, proto.evidenceBundle)).toEqual(['inspection.view']);
  });
});

describe('commercial equipment shift proof flow (Chunk 6.4)', () => {
  it('uploads hour-meter proof photos with magic-byte validation and hash', async () => {
    const h = makeHarness();
    const result = await h.service.uploadHourMeterPhoto(
      {
        buffer: PNG_BYTES,
        mimetype: 'image/png',
        originalname: 'meter-start.png',
        size: PNG_BYTES.length,
      } as any,
      'comp_a',
    );
    expect(result).toMatchObject({
      fileRef: 'private/handover/2026/12/hour-meter.png',
      url: '/api/v1/media/private/handover/2026/12/hour-meter.png',
      mimeType: 'image/png',
      sizeBytes: PNG_BYTES.length,
      fileName: 'meter-start.png',
      imageHash: sha256Hex(PNG_BYTES),
    });
    expect(h.storage.savePrivate).toHaveBeenCalledWith(
      PNG_BYTES,
      'hour-meter.png',
      'image/png',
      'handover',
      7 * 24 * 3600,
      'comp_a',
    );
    expect(codeOf(await captureError(() => h.service.uploadHourMeterPhoto(undefined, 'comp_a')))).toBe(
      'EQUIPMENT_PHOTO_INVALID',
    );
    expect(
      codeOf(
        await captureError(() =>
          h.service.uploadHourMeterPhoto(
            { buffer: Buffer.from('nope'), mimetype: 'image/png', originalname: 'x.png', size: 4 } as any,
            'comp_a',
          ),
        ),
      ),
    ).toBe('EQUIPMENT_PHOTO_INVALID');
    expect(
      codeOf(
        await captureError(() =>
          h.service.uploadHourMeterPhoto(
            { buffer: PNG_BYTES, mimetype: 'image/gif', originalname: 'x.gif', size: PNG_BYTES.length } as any,
            'comp_a',
          ),
        ),
      ),
    ).toBe('EQUIPMENT_PHOTO_INVALID');
    expect(
      codeOf(
        await captureError(() =>
          h.service.uploadHourMeterPhoto(
            {
              buffer: Buffer.alloc(16),
              mimetype: 'image/png',
              originalname: 'x.png',
              size: 8 * 1024 * 1024 + 1,
            } as any,
            'comp_a',
          ),
        ),
      ),
    ).toBe('EQUIPMENT_PHOTO_TOO_LARGE');
  });

  it('records hour-meter start/end photos, shift log, geofence idle/waiting timers and dispute evidence bundle', async () => {
    const h = makeHarness();
    const shift = await h.service.startShift(USER, startPayload(), { now: T0 });
    const shiftId = shift.shiftId;
    expect(shiftId).toMatch(/^eshift_/);
    expect(shift).toMatchObject({
      companyId: 'comp_a',
      branchId: 'br_a',
      bookingId: 'booking_1',
      bookingNumber: 'BK-EQ-1',
      vehicleId: 'veh_1',
      assetClass: 'jcb',
      projectSiteId: 'site_1',
      status: 'open',
      operator: { name: 'Ravi Operator', id: 'op_1', licenceNumber: 'DL-1', verified: true },
      attachment: { name: 'Bucket 600mm', id: 'att_1', verified: true },
      geofence: { geofenceId: 'geo_1', name: 'Site A', type: 'circle', radiusM: 500 },
      startedBy: 'staff_1',
      notes: 'Morning shift',
    });
    expect(shift.startedAt).toEqual(T0);
    expect(shift.hourMeter).toMatchObject({
      startReading: 120.5,
      toleranceHours: 0.25,
      startPhoto: { fileRef: 'private/handover/2026/12/start.png' },
    });
    expect(shift.pings).toHaveLength(1);
    expect(shift.pings[0]).toMatchObject({ ...CENTER, moving: false, engineOn: true, source: 'start' });
    expect(shift.activity).toMatchObject({
      pingsCount: 1,
      idleSeconds: 0,
      waitingSeconds: 0,
      geofenceConfigured: true,
      idleThresholdMinutes: 5,
    });
    expect(shift.shiftLog).toHaveLength(1);
    expect(shift.shiftLog[0]).toMatchObject({ type: 'shift_started', source: 'system', hourMeterReading: 120.5 });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'equipment.shift.started',
        entity: 'equipmentShift',
        entityId: shiftId,
      }),
    );

    // Pings: idle on site 08:00 -> 08:16 (960s), waiting off site 08:16 -> 08:25 (540s), moving 08:25 -> 08:30 (300s).
    await h.service.recordPing(
      USER,
      shiftId,
      { at: '2026-12-19T08:06:00Z', ...CENTER, moving: false, engineOn: true },
      { now: new Date('2026-12-19T08:06:00Z') },
    );
    let current = await h.service.getShift(USER, shiftId);
    expect(current.activity).toMatchObject({
      pingsCount: 2,
      idleSeconds: 360,
      idleThresholdExceeded: true,
      lastActivity: 'idle',
      lastInsideGeofence: true,
      idleTimerStartedAt: '2026-12-19T08:00:00.000Z',
    });
    expect(current.activity.idleEpisodes).toHaveLength(1);
    expect(current.activity.idleEpisodes[0]).toMatchObject({
      startedAt: '2026-12-19T08:00:00.000Z',
      endedAt: '2026-12-19T08:06:00.000Z',
      durationSec: 360,
      thresholdExceeded: true,
    });

    current = await h.service.recordPing(
      USER,
      shiftId,
      { at: '2026-12-19T08:16:00Z', ...FAR, moving: false, engineOn: true },
      { now: new Date('2026-12-19T08:16:00Z') },
    );
    expect(current.activity).toMatchObject({
      pingsCount: 3,
      idleSeconds: 960,
      waitingSeconds: 0,
      outsideGeofenceSeconds: 0,
      lastActivity: 'waiting',
      lastInsideGeofence: false,
      waitingTimerStartedAt: '2026-12-19T08:16:00.000Z',
    });
    expect(current.activity.idleEpisodes).toHaveLength(1);
    expect(current.activity.idleEpisodes[0]).toMatchObject({ durationSec: 960, thresholdExceeded: true });

    current = await h.service.recordPing(
      USER,
      shiftId,
      { at: '2026-12-19T08:22:00Z', ...FAR, moving: false, engineOn: true },
      { now: new Date('2026-12-19T08:22:00Z') },
    );
    expect(current.activity).toMatchObject({
      pingsCount: 4,
      idleSeconds: 960,
      waitingSeconds: 360,
      outsideGeofenceSeconds: 360,
      waitingThresholdExceeded: true,
      lastActivity: 'waiting',
    });
    expect(current.activity.waitingEpisodes).toHaveLength(1);
    expect(current.activity.waitingEpisodes[0]).toMatchObject({
      startedAt: '2026-12-19T08:16:00.000Z',
      endedAt: '2026-12-19T08:22:00.000Z',
      durationSec: 360,
      thresholdExceeded: true,
    });

    current = await h.service.recordPing(
      USER,
      shiftId,
      { at: '2026-12-19T08:25:00Z', ...FAR, moving: true, engineOn: true },
      { now: new Date('2026-12-19T08:25:00Z') },
    );
    expect(current.activity).toMatchObject({
      pingsCount: 5,
      waitingSeconds: 540,
      outsideGeofenceSeconds: 540,
      lastActivity: 'moving',
    });
    expect(current.activity.waitingEpisodes[0]).toMatchObject({
      startedAt: '2026-12-19T08:16:00.000Z',
      endedAt: '2026-12-19T08:25:00.000Z',
      durationSec: 540,
    });

    current = await h.service.recordPing(
      USER,
      shiftId,
      { at: '2026-12-19T08:30:00Z', ...FAR, moving: true, engineOn: true },
      { now: new Date('2026-12-19T08:30:00Z') },
    );
    expect(current.activity).toMatchObject({
      pingsCount: 6,
      idleSeconds: 960,
      waitingSeconds: 540,
      movingSeconds: 300,
      outsideGeofenceSeconds: 840,
      idleThresholdExceeded: true,
      waitingThresholdExceeded: true,
      lastActivity: 'moving',
      lastInsideGeofence: false,
    });

    // Operator shift log during the open shift.
    const logged = await h.service.appendLog(
      USER,
      shiftId,
      { at: '2026-12-19T09:00:00Z', type: 'work', note: 'Trenching north edge', hours: 1.5 },
      { now: new Date('2026-12-19T09:00:00Z') },
    );
    expect(logged).toMatchObject({
      success: true,
      shiftId,
      entriesCount: 2,
      entry: { type: 'work', note: 'Trenching north edge', hours: 1.5, source: 'operator' },
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'equipment.shift.log_appended', entityId: shiftId }),
    );

    // End shift: 120.5 -> 125.5 over 5h => 5.0h used, within tolerance.
    const completed = await h.service.endShift(
      USER,
      shiftId,
      {
        hourMeterEndReading: 125.5,
        hourMeterEndPhoto: {
          fileRef: 'private/handover/2026/12/end.png',
          imageHash: sha256Hex('end-photo'),
        },
        logEntries: [
          { at: '2026-12-19T12:30:00Z', type: 'waiting', note: 'Waited for site clearance', hours: 0.5 },
        ],
        endNotes: 'Handed over to night operator',
      },
      { now: T1 },
    );
    expect(completed).toMatchObject({
      shiftId,
      status: 'completed',
      endedAt: T1,
      endedBy: 'staff_1',
      endNotes: 'Handed over to night operator',
    });
    expect(completed.hourMeter).toMatchObject({
      startReading: 120.5,
      endReading: 125.5,
      hoursUsed: 5,
      elapsedHours: 5,
      toleranceHours: 0.25,
      mismatch: false,
      startPhoto: { fileRef: 'private/handover/2026/12/start.png' },
      endPhoto: { fileRef: 'private/handover/2026/12/end.png' },
    });
    expect(completed.activity).toMatchObject({
      idleSeconds: 960,
      waitingSeconds: 540,
      movingSeconds: 300,
      outsideGeofenceSeconds: 840,
      idleThresholdExceeded: true,
      waitingThresholdExceeded: true,
      lastActivity: 'moving',
    });
    expect(completed.shiftLog).toHaveLength(4);
    expect(completed.shiftLog.map((entry: any) => entry.type)).toEqual([
      'shift_started',
      'work',
      'waiting',
      'shift_ended',
    ]);
    expect(completed.evidenceBundleId).toMatch(/^eshb_/);
    expect(completed.evidenceBundleHash).toMatch(/^[a-f0-9]{64}$/);
    expect(completed.bundleGeneratedAt).toEqual(T1);
    expect(h.vehicles.rows[0].engineHours).toBe(125.5);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'equipment.shift.ended',
        entityId: shiftId,
        after: expect.objectContaining({
          hoursUsed: 5,
          elapsedHours: 5,
          idleSeconds: 960,
          waitingSeconds: 540,
          idleThresholdExceeded: true,
          evidenceBundleHash: completed.evidenceBundleHash,
        }),
      }),
    );

    // Dispute evidence bundle is deterministic, complete and integrity-linked.
    const bundle = await h.service.getEvidenceBundle(USER, shiftId);
    expect(bundle).toMatchObject({
      bundleId: completed.evidenceBundleId,
      generatedAt: T1.toISOString(),
      kind: 'equipment_shift_evidence_bundle',
      shiftId,
      bookingId: 'booking_1',
      bookingNumber: 'BK-EQ-1',
      vehicleId: 'veh_1',
      assetClass: 'jcb',
      status: 'completed',
      operator: { name: 'Ravi Operator', verified: true },
      attachment: { name: 'Bucket 600mm', verified: true },
      geofence: { geofenceId: 'geo_1', name: 'Site A', type: 'circle' },
      hourMeter: {
        startReading: 120.5,
        endReading: 125.5,
        hoursUsed: 5,
        elapsedHours: 5,
        toleranceHours: 0.25,
        mismatch: false,
        startPhoto: { fileRef: 'private/handover/2026/12/start.png' },
        endPhoto: { fileRef: 'private/handover/2026/12/end.png' },
      },
      integrity: {
        algorithm: 'sha256',
        canonical: 'sorted-json',
        contentHash: completed.evidenceBundleHash,
        storedHash: completed.evidenceBundleHash,
        matchesStored: true,
      },
    });
    expect(bundle.shiftLog).toHaveLength(4);
    expect(bundle.shiftLog[0]).toMatchObject({
      at: T0.toISOString(),
      type: 'shift_started',
      source: 'system',
    });
    expect(bundle.shiftLog[3]).toMatchObject({
      at: T1.toISOString(),
      type: 'shift_ended',
      source: 'system',
      hourMeterReading: 125.5,
    });
    expect(bundle.activity).toMatchObject({
      idleSeconds: 960,
      waitingSeconds: 540,
      movingSeconds: 300,
      idleThresholdExceeded: true,
      waitingThresholdExceeded: true,
    });
    expect(bundle.pings).toHaveLength(6);
    expect(bundle.pings[0].at).toBe(T0.toISOString());
    expect(bundle.pings[5].at).toBe('2026-12-19T08:30:00.000Z');
    expect(bundle.startLocation).toEqual(CENTER);
    expect(bundle.notes).toBe('Morning shift');
    const bundleAgain = await h.service.getEvidenceBundle(USER, shiftId);
    expect(bundleAgain.integrity.contentHash).toBe(bundle.integrity.contentHash);
    expect(bundleAgain.bundleId).toBe(bundle.bundleId);
    expect(bundleAgain.generatedAt).toBe(T1.toISOString());

    // Closed shift rejects further pings/log/end; list/detail remain available.
    expect(
      codeOf(
        await captureError(() =>
          h.service.recordPing(USER, shiftId, { ...CENTER, moving: false }, { now: T1 }),
        ),
      ),
    ).toBe('EQUIPMENT_SHIFT_ALREADY_CLOSED');
    expect(
      codeOf(await captureError(() => h.service.appendLog(USER, shiftId, { type: 'note' }, { now: T1 }))),
    ).toBe('EQUIPMENT_SHIFT_ALREADY_CLOSED');
    expect(
      codeOf(
        await captureError(() =>
          h.service.endShift(
            USER,
            shiftId,
            {
              hourMeterEndReading: 126,
              hourMeterEndPhoto: { fileRef: 'private/handover/2026/12/end2.png' },
            },
            { now: T1 },
          ),
        ),
      ),
    ).toBe('EQUIPMENT_SHIFT_ALREADY_CLOSED');
    const listed = await h.service.listShifts(USER, { bookingId: 'booking_1' });
    expect(listed).toHaveLength(1);
    expect(listed[0].shiftId).toBe(shiftId);
  });

  it('rejects invalid starts, ping time travel and hour-meter mismatch without mutating the shift', async () => {
    // Use fresh harnesses for each invalid case.
    const hCar = makeHarness({ vehicle: baseVehicle({ assetClass: 'car' }) });
    expect(
      codeOf(await captureError(() => hCar.service.startShift(USER, startPayload(), { now: T0 }))),
    ).toBe('EQUIPMENT_SHIFT_NOT_APPLICABLE');

    const hOp = makeHarness();
    expect(
      codeOf(
        await captureError(() =>
          hOp.service.startShift(
            USER,
            startPayload({ operator: { name: 'Ravi', verified: false } }),
            { now: T0 },
          ),
        ),
      ),
    ).toBe('EQUIPMENT_OPERATOR_CHECK_FAILED');
    expect(
      codeOf(
        await captureError(() =>
          hOp.service.startShift(
            USER,
            startPayload({ attachment: { name: 'Bucket', verified: false } }),
            { now: T0 },
          ),
        ),
      ),
    ).toBe('EQUIPMENT_ATTACHMENT_CHECK_FAILED');
    expect(
      codeOf(
        await captureError(() =>
          hOp.service.startShift(USER, startPayload({ hourMeterStartPhoto: undefined }), { now: T0 }),
        ),
      ),
    ).toBe('EQUIPMENT_HOUR_METER_PHOTO_REQUIRED');
    expect(
      codeOf(
        await captureError(() =>
          hOp.service.startShift(USER, startPayload({ hourMeterStartReading: 90 }), { now: T0 }),
        ),
      ),
    ).toBe('EQUIPMENT_HOUR_METER_ROLLBACK');
    expect(
      codeOf(
        await captureError(() =>
          hOp.service.startShift(USER, startPayload({ geofenceId: 'missing_geo' }), { now: T0 }),
        ),
      ),
    ).toBe('EQUIPMENT_GEOFENCE_NOT_FOUND');
    expect(
      codeOf(
        await captureError(() =>
          hOp.service.startShift(
            USER,
            startPayload({
              hourMeterStartPhoto: { fileRef: 'bad ref with spaces' },
            }),
            { now: T0 },
          ),
        ),
      ),
    ).toBe('EQUIPMENT_HOUR_METER_PHOTO_INVALID');
    expect(
      codeOf(
        await captureError(() =>
          hOp.service.startShift(USER, startPayload({ hourMeterStartReading: -5 }), { now: T0 }),
        ),
      ),
    ).toBe('EQUIPMENT_HOUR_METER_READING_INVALID');

    // Closed booking + already-open shift conflicts.
    const hClosed = makeHarness({ booking: baseBooking({ status: 'Completed' }) });
    expect(
      codeOf(await captureError(() => hClosed.service.startShift(USER, startPayload(), { now: T0 }))),
    ).toBe('EQUIPMENT_BOOKING_CLOSED');
    const hOpen = makeHarness();
    await hOpen.service.startShift(USER, startPayload(), { now: T0 });
    const alreadyOpen = await captureError(() => hOpen.service.startShift(USER, startPayload(), { now: T0 }));
    expect(alreadyOpen).toBeInstanceOf(ConflictException);
    expect(codeOf(alreadyOpen)).toBe('EQUIPMENT_SHIFT_ALREADY_OPEN');

    // Ping validation.
    const shift = await hOpen.service.getShift(USER, hOpen.shifts.rows[0].shiftId);
    const shiftId = shift.shiftId;
    expect(
      codeOf(
        await captureError(() =>
          hOpen.service.recordPing(
            USER,
            shiftId,
            { at: '2026-12-19T07:59:00Z', ...CENTER, moving: false },
            { now: new Date('2026-12-19T08:05:00Z') },
          ),
        ),
      ),
    ).toBe('EQUIPMENT_PING_BEFORE_START');
    expect(
      codeOf(
        await captureError(() =>
          hOpen.service.recordPing(
            USER,
            shiftId,
            { at: '2026-12-19T09:00:00Z', ...CENTER, moving: false },
            { now: new Date('2026-12-19T08:10:00Z') },
          ),
        ),
      ),
    ).toBe('EQUIPMENT_PING_INVALID');
    expect(
      codeOf(
        await captureError(() =>
          hOpen.service.recordPing(USER, shiftId, { lat: 200, lng: 0 }, { now: new Date('2026-12-19T08:10:00Z') }),
        ),
      ),
    ).toBe('EQUIPMENT_PING_INVALID');
    expect(
      codeOf(
        await captureError(() =>
          hOpen.service.appendLog(
            USER,
            shiftId,
            { at: '2026-12-19T07:30:00Z', type: 'note', note: 'Too early' },
            { now: new Date('2026-12-19T08:10:00Z') },
          ),
        ),
      ),
    ).toBe('EQUIPMENT_SHIFT_LOG_INVALID');

    // Hour mismatch: 120.5 -> 130 over 1h (9.5h used > 1h + 0.25h tolerance).
    const mismatch = await captureError(() =>
      hOpen.service.endShift(
        USER,
        shiftId,
        {
          hourMeterEndReading: 130,
          hourMeterEndPhoto: { fileRef: 'private/handover/2026/12/end.png' },
        },
        { now: new Date('2026-12-19T09:00:00Z') },
      ),
    );
    expect(mismatch).toBeInstanceOf(BadRequestException);
    expect(codeOf(mismatch)).toBe('EQUIPMENT_HOUR_MISMATCH');
    expect(mismatch.getResponse()).toMatchObject({
      startReading: 120.5,
      endReading: 130,
      hoursUsed: 9.5,
      elapsedHours: 1,
      toleranceHours: 0.25,
    });
    const afterMismatch = await hOpen.service.getShift(USER, shiftId);
    expect(afterMismatch.status).toBe('open');
    expect(afterMismatch.evidenceBundleHash).toBeUndefined();
    expect(hOpen.vehicles.rows[0].engineHours).toBe(100);
    expect(
      codeOf(
        await captureError(() =>
          hOpen.service.endShift(
            USER,
            shiftId,
            {
              hourMeterEndReading: 119,
              hourMeterEndPhoto: { fileRef: 'private/handover/2026/12/end.png' },
            },
            { now: new Date('2026-12-19T09:00:00Z') },
          ),
        ),
      ),
    ).toBe('EQUIPMENT_HOUR_METER_ROLLBACK');
    expect(
      codeOf(
        await captureError(() =>
          hOpen.service.endShift(USER, shiftId, { hourMeterEndReading: 121 }, { now: new Date('2026-12-19T09:00:00Z') }),
        ),
      ),
    ).toBe('EQUIPMENT_HOUR_METER_PHOTO_REQUIRED');

    // End with a final location ping records it and closes with deterministic bundle.
    const ended = await hOpen.service.endShift(
      USER,
      shiftId,
      {
        hourMeterEndReading: 121.5,
        hourMeterEndPhoto: { fileRef: 'private/handover/2026/12/end.png' },
        location: { ...CENTER, moving: false, engineOn: false },
      },
      { now: new Date('2026-12-19T09:00:00Z') },
    );
    expect(ended.status).toBe('completed');
    expect(ended.endLocation).toEqual(CENTER);
    expect(ended.pings).toHaveLength(2);
    expect(ended.pings[1]).toMatchObject({ ...CENTER, source: 'end', moving: false, engineOn: false });
    expect(ended.activity).toMatchObject({ idleSeconds: 3600, lastActivity: 'engine_off', lastInsideGeofence: true });
    expect(ended.evidenceBundleHash).toMatch(/^[a-f0-9]{64}$/);
  });
});
