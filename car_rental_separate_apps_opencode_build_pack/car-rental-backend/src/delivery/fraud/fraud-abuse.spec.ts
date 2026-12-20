import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  FRAUD_DEFAULTS,
  classifyLocationAbuseReason,
  evaluateBookingVelocity,
  evaluateDuplicateProofPhoto,
  evaluateFraudRisk,
  evaluateLocationAbuse,
  evaluateRepeatedCancelDecline,
  hashFraudIdentifier,
  maskFraudIdentifier,
  normalizeFraudIdentifier,
  resolveFraudPolicy,
} from './fraud.rules';
import { FraudAbuseService } from './fraud-abuse.service';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  DELIVERY_FRAUD_HASH_SECRET: 'fraud-test-secret',
  DELIVERY_QUOTE_SECRET: 'quote-test-secret',
  DELIVERY_TRACKING_SECRET: 'tracking-test-secret',
};

const TIGHT_ENV: NodeJS.ProcessEnv = {
  ...ENV,
  DELIVERY_FRAUD_VELOCITY_WINDOW_MINUTES: '60',
  DELIVERY_FRAUD_BOOKING_MAX_PER_PHONE: '3',
  DELIVERY_FRAUD_REPEAT_WINDOW_MINUTES: '60',
  DELIVERY_FRAUD_CANCEL_WARN_COUNT: '2',
  DELIVERY_FRAUD_CANCEL_HOLD_COUNT: '3',
  DELIVERY_FRAUD_DECLINE_WARN_COUNT: '2',
  DELIVERY_FRAUD_DECLINE_HOLD_COUNT: '4',
};

const ADMIN_A = {
  sub: 'admin_a',
  id: 'admin_a',
  companyId: 'comp_a',
  role: 'TENANT_ADMIN',
  permissions: ['*'],
} as any;
const ADMIN_B = {
  sub: 'admin_b',
  id: 'admin_b',
  companyId: 'comp_b',
  role: 'TENANT_ADMIN',
  permissions: ['*'],
} as any;

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map((entry) => clone(entry)) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, any>)) out[key] = clone(item);
    return out as T;
  }
  return value;
}

function getPath(doc: any, path: string): any {
  return String(path)
    .split('.')
    .reduce((acc, part) => (acc === undefined || acc === null ? undefined : acc[part]), doc);
}

function setPath(doc: any, path: string, value: any): void {
  const parts = String(path).split('.');
  let target = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!target[parts[i]] || typeof target[parts[i]] !== 'object') target[parts[i]] = {};
    target = target[parts[i]];
  }
  target[parts[parts.length - 1]] = value;
}

function deletePath(doc: any, path: string): void {
  const parts = String(path).split('.');
  let target = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!target || typeof target !== 'object') return;
    target = target[parts[i]];
  }
  if (target && typeof target === 'object') delete target[parts[parts.length - 1]];
}

function comparable(value: any): any {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return value;
}

function matchesCondition(actual: any, expected: any): boolean {
  if (expected instanceof RegExp) return expected.test(String(actual ?? ''));
  if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
    for (const [op, value] of Object.entries(expected)) {
      const a = comparable(actual);
      const b = comparable(value);
      if (op === '$in') {
        if (!(value as any[]).some((entry) => String(entry) === String(actual))) return false;
      } else if (op === '$exists') {
        if ((actual !== undefined) !== Boolean(value)) return false;
      } else if (op === '$ne') {
        if (String(actual) === String(value)) return false;
      } else if (op === '$gt') {
        if (a === undefined || a === null || !(a > b)) return false;
      } else if (op === '$gte') {
        if (a === undefined || a === null || !(a >= b)) return false;
      } else if (op === '$lt') {
        if (a === undefined || a === null || !(a < b)) return false;
      } else if (op === '$lte') {
        if (a === undefined || a === null || !(a <= b)) return false;
      } else {
        return false;
      }
    }
    return true;
  }
  if (actual instanceof Date || expected instanceof Date) {
    return new Date(actual).getTime() === new Date(expected).getTime();
  }
  if (typeof expected === 'boolean') return Boolean(actual) === expected;
  if (actual === undefined || actual === null) return expected === undefined || expected === null;
  return String(actual) === String(expected);
}

function matchesFilter(doc: any, filter: Record<string, any> = {}): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$or') {
      if (!(expected as any[]).some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === '$and') {
      if (!(expected as any[]).every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (!matchesCondition(getPath(doc, key), expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: Record<string, any>): void {
  for (const [key, value] of Object.entries(update.$set ?? {})) setPath(doc, key, clone(value));
  for (const key of Object.keys(update.$unset ?? {})) deletePath(doc, key);
  for (const [key, value] of Object.entries(update.$inc ?? {})) {
    setPath(doc, key, Number(getPath(doc, key) ?? 0) + Number(value));
  }
  for (const [key, value] of Object.entries(update.$addToSet ?? {})) {
    const current = getPath(doc, key);
    const arr = Array.isArray(current) ? [...current] : [];
    const additions =
      value && typeof value === 'object' && Array.isArray((value as any).$each)
        ? (value as any).$each
        : [value];
    for (const entry of additions) {
      if (!arr.some((item) => JSON.stringify(item) === JSON.stringify(entry))) arr.push(clone(entry));
    }
    setPath(doc, key, arr);
  }
}

class FakeModel {
  docs: any[] = [];
  createCalls: any[] = [];
  private seq = 0;

  constructor(seed: any[] = []) {
    this.docs = seed.map((row) => ({
      _id: row._id || `doc_${++this.seq}`,
      ...clone(row),
    }));
  }

  async create(input: any) {
    this.createCalls.push(clone(input));
    const doc = { _id: `doc_${++this.seq}`, ...clone(input) };
    this.docs.push(doc);
    return clone(doc);
  }

  find(filter: Record<string, any> = {}) {
    let rows = this.docs.filter((doc) => matchesFilter(doc, filter)).map(clone);
    const query: any = {
      sort(spec: Record<string, 1 | -1>) {
        if (spec) {
          const entries = Object.entries(spec);
          rows.sort((a, b) => {
            for (const [key, dir] of entries) {
              const av = comparable(getPath(a, key));
              const bv = comparable(getPath(b, key));
              if (av === bv) continue;
              return (av > bv ? 1 : -1) * dir;
            }
            return 0;
          });
        }
        return query;
      },
      skip(n: number) {
        rows = rows.slice(n);
        return query;
      },
      limit(n: number) {
        rows = rows.slice(0, n);
        return query;
      },
      lean: async () => rows,
    };
    return query;
  }

  findOne(filter: Record<string, any> = {}) {
    const row = this.docs.find((doc) => matchesFilter(doc, filter)) ?? null;
    return { lean: async () => (row ? clone(row) : null) };
  }

  async updateOne(filter: Record<string, any>, update: Record<string, any>) {
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    if (!doc) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(doc, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }
}

function makeHarness(seed: {
  events?: any[];
  blacklist?: any[];
  jobs?: any[];
  riders?: any[];
  auditFails?: boolean;
} = {}) {
  const events = new FakeModel(seed.events ?? []);
  const blacklist = new FakeModel(seed.blacklist ?? []);
  const jobs = new FakeModel(seed.jobs ?? []);
  const riders = new FakeModel(seed.riders ?? []);
  const auditEntries: any[] = [];
  const audit = {
    write: jest.fn(async (entry: any) => {
      if (seed.auditFails) throw new Error('audit offline');
      auditEntries.push(clone(entry));
    }),
  };
  const service = new FraudAbuseService(
    events as any,
    blacklist as any,
    jobs as any,
    riders as any,
    audit as any,
  );
  return { service, events, blacklist, jobs, riders, audit, auditEntries };
}

function jobAt(phone: string, createdAt: Date, overrides: Record<string, any> = {}) {
  return {
    jobId: `job_${createdAt.getTime()}`,
    companyId: 'comp_a',
    createdAt,
    customerContact: { name: 'Asha Rao', phone },
    ...overrides,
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

describe('fraud/spoof/abuse rules (Chunk 7.4)', () => {
  it('resolves env-clamped policy defaults and normalizes/masks/HMAC-hashes identifiers', () => {
    const defaults = resolveFraudPolicy({});
    expect(defaults).toMatchObject(FRAUD_DEFAULTS);
    expect(defaults.locationMaxAccuracyM).toBe(50);
    expect(defaults.velocityWindowMinutes).toBe(60);
    expect(defaults.repeatWindowMinutes).toBe(1440);

    const clamped = resolveFraudPolicy({
      DELIVERY_FRAUD_VELOCITY_WINDOW_MINUTES: '99999',
      DELIVERY_FRAUD_REPEAT_WINDOW_MINUTES: '1',
      DELIVERY_FRAUD_BOOKING_MAX_PER_PHONE: '0',
      DELIVERY_FRAUD_CANCEL_WARN_COUNT: '-4',
      DELIVERY_FRAUD_CANCEL_HOLD_COUNT: '9999',
      DELIVERY_FRAUD_DECLINE_WARN_COUNT: 'abc',
      DELIVERY_FRAUD_DECLINE_HOLD_COUNT: '1',
      DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M: '1000',
      DELIVERY_LOCATION_MAX_SPEED_KPH: '5',
      DELIVERY_HEARTBEAT_MAX_AGE_SECONDS: '1',
    });
    expect(clamped.velocityWindowMinutes).toBe(1440);
    expect(clamped.repeatWindowMinutes).toBe(5);
    expect(clamped.bookingMaxPerPhone).toBe(1);
    expect(clamped.cancelWarnCount).toBe(1);
    expect(clamped.cancelHoldCount).toBe(100);
    expect(clamped.declineWarnCount).toBe(FRAUD_DEFAULTS.declineWarnCount);
    expect(clamped.declineHoldCount).toBe(2);
    expect(clamped.locationMaxAccuracyM).toBe(500);
    expect(clamped.locationMaxSpeedKph).toBe(20);
    expect(clamped.locationStaleAfterSec).toBe(5);

    expect(normalizeFraudIdentifier('phone', '+91 98765 43210')).toBe('9876543210');
    expect(normalizeFraudIdentifier('phone', '09876543210')).toBe('9876543210');
    expect(normalizeFraudIdentifier('email', ' Asha@Example.COM ')).toBe('asha@example.com');
    expect(normalizeFraudIdentifier('riderId', '  rider_1 ')).toBe('rider_1');
    expect(maskFraudIdentifier('phone', '9876543210')).toBe('98******10');
    expect(maskFraudIdentifier('email', 'asha@example.com')).toBe('a***@example.com');
    expect(maskFraudIdentifier('deviceId', 'device-secret-1234')).toBe('de***34');

    const hashA = hashFraudIdentifier('phone', '+91 98765 43210', ENV);
    const hashB = hashFraudIdentifier('phone', '9876543210', ENV);
    const hashOtherSecret = hashFraudIdentifier('phone', '9876543210', {
      ...ENV,
      DELIVERY_FRAUD_HASH_SECRET: 'other-secret',
    });
    expect(hashA).toBe(hashB);
    expect(hashA).toMatch(/^[a-f0-9]{64}$/);
    expect(hashA).not.toContain('9876543210');
    expect(hashA).not.toBe(hashOtherSecret);
    expect(() =>
      hashFraudIdentifier('phone', '9876543210', { NODE_ENV: 'production' }),
    ).toThrow(ServiceUnavailableException);
  });

  it('evaluates booking velocity windows with action/identifier filtering and retry hints', () => {
    const policy = resolveFraudPolicy({
      DELIVERY_FRAUD_BOOKING_MAX_PER_PHONE: '2',
      DELIVERY_FRAUD_VELOCITY_WINDOW_MINUTES: '10',
    });
    const hash = hashFraudIdentifier('phone', '9876543210', ENV);
    const allowed = evaluateBookingVelocity({
      events: [
        { identifierHash: hash, action: 'booking_create', createdAt: new Date(NOW.getTime() - 11 * 60_000) },
        { identifierHash: hash, action: 'booking_create', createdAt: new Date(NOW.getTime() - 5 * 60_000) },
        { identifierHash: hash, action: 'other_action', createdAt: new Date(NOW.getTime() - 60_000) },
        { identifierHash: 'other', action: 'booking_create', createdAt: new Date(NOW.getTime() - 60_000) },
      ],
      identifierHash: hash,
      now: NOW,
      policy,
    });
    expect(allowed).toMatchObject({ allowed: true, count: 1, limit: 2, retryAfterSec: 0 });

    const blocked = evaluateBookingVelocity({
      events: [
        { identifierHash: hash, action: 'booking_create', createdAt: new Date(NOW.getTime() - 9 * 60_000) },
        // Job-derived rows have no action and still count as booking creations.
        { identifierHash: hash, createdAt: new Date(NOW.getTime() - 60_000) },
      ],
      identifierHash: hash,
      now: NOW,
      policy,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.count).toBe(2);
    expect(blocked.reasonCode).toBe('VELOCITY_LIMIT_EXCEEDED');
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
  });

  it('detects spoof/teleport/speed/device/order anomalies but ignores normal GPS and stale noise', () => {
    const now = NOW;
    const previous = {
      lat: 12.9716,
      lng: 77.5946,
      accuracyM: 10,
      lastLocationAt: new Date(now.getTime() - 10_000),
      lastSeq: 5,
    };
    const base = {
      lat: 12.9717,
      lng: 77.5947,
      accuracyM: 10,
      ts: new Date(now.getTime() - 1_000),
      seq: 6,
      previous,
      now,
    };

    expect(evaluateLocationAbuse(base)).toMatchObject({ accepted: true, flags: [] });
    expect(evaluateLocationAbuse({ ...base, mockLocationFlagged: true })).toMatchObject({
      accepted: false,
      flags: ['mock_location'],
      reasonCode: 'LOCATION_SPOOFED',
    });
    expect(evaluateLocationAbuse({ ...base, accuracyM: 60 })).toMatchObject({
      accepted: false,
      flags: ['location_inaccurate'],
      reasonCode: 'LOCATION_INACCURATE',
    });
    expect(
      evaluateLocationAbuse({ ...base, ts: new Date(now.getTime() + 10_000) }),
    ).toMatchObject({ accepted: false, flags: ['timestamp_anomaly'] });
    expect(
      evaluateLocationAbuse({ ...base, ts: new Date(now.getTime() - 60_000) }),
    ).toMatchObject({ accepted: false, stale: true, flags: [], reasonCode: 'LOCATION_STALE' });
    expect(evaluateLocationAbuse({ ...base, seq: 5 })).toMatchObject({
      accepted: false,
      flags: ['out_of_order'],
      reasonCode: 'LOCATION_OUT_OF_ORDER',
    });
    expect(
      evaluateLocationAbuse({
        ...base,
        activeJobId: 'job_1',
        lastDeviceId: 'device_a',
        deviceId: 'device_b',
      }),
    ).toMatchObject({
      accepted: false,
      flags: ['device_changed_mid_job'],
      reasonCode: 'LOCATION_DEVICE_MISMATCH',
    });
    expect(evaluateLocationAbuse({ ...base, speedKph: 180 })).toMatchObject({
      accepted: false,
      flags: ['speed_impossible'],
      reasonCode: 'LOCATION_SPEED_IMPOSSIBLE',
    });
    expect(evaluateLocationAbuse({ ...base, lat: 13.2, lng: 77.8 })).toMatchObject({
      accepted: false,
      flags: ['teleport_detected'],
      reasonCode: 'LOCATION_TELEPORT',
    });
    // A mocked ping reports the spoof flag; teleport detection is covered separately above.
    const spoofTeleport = evaluateLocationAbuse({ ...base, lat: 13.2, mockLocationFlagged: true });
    expect(spoofTeleport.flags).toEqual(['mock_location']);

    expect(classifyLocationAbuseReason('LOCATION_INACCURATE').abuse).toBe(false);
    expect(classifyLocationAbuseReason('LOCATION_STALE').abuse).toBe(false);
    expect(classifyLocationAbuseReason('LOCATION_JOB_MISMATCH').abuse).toBe(false);
    expect(classifyLocationAbuseReason('LOCATION_SPOOFED')).toMatchObject({
      abuse: true,
      flags: ['mock_location'],
      severity: 'high',
    });
    expect(classifyLocationAbuseReason('LOCATION_TELEPORT')).toMatchObject({
      abuse: true,
      flags: ['teleport_detected'],
    });
    expect(classifyLocationAbuseReason('LOCATION_DEVICE_MISMATCH')).toMatchObject({
      abuse: true,
      flags: ['device_changed_mid_job'],
    });
  });

  it('scopes repeated cancel/decline holds to low-completion abusers and combines risk evaluations', () => {
    const policy = resolveFraudPolicy(TIGHT_ENV);
    expect(
      evaluateRepeatedCancelDecline({ recentCancellations: 1, declinedOffers: 1, policy }),
    ).toMatchObject({ action: 'none', riskFlags: [], severity: 'none' });
    expect(
      evaluateRepeatedCancelDecline({
        recentCancellations: 2,
        completedJobs: 0,
        policy,
      }),
    ).toMatchObject({ action: 'flag', riskFlags: ['repeated_cancellations'], severity: 'medium' });
    // Good completion history prevents a cancellation hold even at the hold count.
    expect(
      evaluateRepeatedCancelDecline({
        recentCancellations: 3,
        completedJobs: 10,
        policy,
      }),
    ).toMatchObject({ action: 'flag', riskFlags: ['repeated_cancellations'] });
    expect(
      evaluateRepeatedCancelDecline({
        recentCancellations: 3,
        completedJobs: 0,
        policy,
      }),
    ).toMatchObject({ action: 'hold', severity: 'high' });
    expect(
      evaluateRepeatedCancelDecline({ declinedOffers: 2, completedJobs: 0, policy }),
    ).toMatchObject({ action: 'flag', riskFlags: ['repeated_offer_declines'] });
    expect(
      evaluateRepeatedCancelDecline({ declinedOffers: 4, completedJobs: 0, policy }),
    ).toMatchObject({ action: 'hold', severity: 'high' });
    expect(
      evaluateRepeatedCancelDecline({ declinedOffers: 4, completedJobs: 1, acceptedOffers: 1, policy }),
    ).toMatchObject({ action: 'flag' });

    expect(evaluateDuplicateProofPhoto({ imageHash: 'ABC', existingHashes: ['abc'] })).toMatchObject({
      duplicate: true,
      flag: 'duplicate_proof_image',
    });
    expect(evaluateDuplicateProofPhoto({ imageHash: 'abc', existingHashes: ['def'] }).duplicate).toBe(
      false,
    );

    const risk = evaluateFraudRisk({
      blacklist: { matched: true, reason: 'chargeback' },
      velocity: { allowed: false, reasonCode: 'VELOCITY_LIMIT_EXCEEDED' },
      extraFlags: ['something_else'],
    });
    expect(risk).toMatchObject({
      blocked: true,
      blockReasonCode: 'FRAUD_BLACKLISTED',
      severity: 'critical',
    });
    expect(risk.riskFlags).toEqual(
      expect.arrayContaining(['blacklist_match', 'velocity_limit_exceeded', 'something_else']),
    );
  });
});

describe('FraudAbuseService blacklist + booking/rider gates (Chunk 7.4)', () => {
  it('does not block or flag normal bookings below velocity/blacklist thresholds', async () => {
    const h = makeHarness({
      jobs: [
        jobAt('9876543210', new Date(NOW.getTime() - 5 * 60_000)),
        jobAt('9876543210', new Date(NOW.getTime() - 10 * 60_000)),
      ],
    });
    const decision = await h.service.assertBookingAllowed({
      companyId: 'comp_a',
      phone: '9876543210',
      email: 'asha@example.com',
      now: NOW,
      env: TIGHT_ENV,
    });
    expect(decision).toMatchObject({ allowed: true, blocked: false, severity: 'none', riskFlags: [] });
    expect(h.events.docs).toHaveLength(0);
    expect(h.auditEntries).toHaveLength(0);
  });

  it('blocks blacklisted phone/email with masked evidence only and tenant scoping', async () => {
    const h = makeHarness();
    const createdPhone = await h.service.createBlacklistEntry(
      ADMIN_A,
      { type: 'phone', value: '+91 98765 43210', reason: 'Chargeback abuse' },
      { now: NOW, env: ENV },
    );
    const createdEmail = await h.service.createBlacklistEntry(
      ADMIN_A,
      { type: 'email', value: 'Fraud@Example.com', reason: 'Fake account' },
      { now: NOW, env: ENV },
    );
    expect(createdPhone.entryId).toMatch(/^frbl_/);
    expect(createdPhone.maskedValue).toBe('98******10');
    expect(createdEmail.maskedValue).toBe('f***@example.com');

    const stored = h.blacklist.docs;
    expect(stored).toHaveLength(2);
    for (const row of stored) {
      expect(row.valueHash).toMatch(/^[a-f0-9]{64}$/);
      expect(JSON.stringify(row)).not.toContain('9876543210');
      expect(JSON.stringify(row)).not.toContain('fraud@example.com');
      expect(JSON.stringify(row)).not.toContain('Fraud@Example.com');
    }

    const byPhone = await captureError(() =>
      h.service.assertBookingAllowed({
        companyId: 'comp_a',
        phone: '9876543210',
        now: NOW,
        env: ENV,
      }),
    );
    expect(byPhone).toBeInstanceOf(ForbiddenException);
    expect(byPhone.getResponse()).toMatchObject({ code: 'FRAUD_BLACKLISTED', statusCode: 403 });

    const byEmail = await captureError(() =>
      h.service.assertBookingAllowed({
        companyId: 'comp_a',
        phone: '9000000001',
        email: 'FRAUD@example.com',
        now: NOW,
        env: ENV,
      }),
    );
    expect(byEmail).toBeInstanceOf(ForbiddenException);

    // Other tenants are not blocked by comp_a's blacklist.
    await expect(
      h.service.assertBookingAllowed({
        companyId: 'comp_b',
        phone: '9876543210',
        now: NOW,
        env: ENV,
      }),
    ).resolves.toMatchObject({ allowed: true });

    const events = h.events.docs.filter((row) => row.eventType === 'blacklist_match');
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      companyId: 'comp_a',
      eventType: 'blacklist_match',
      action: 'booking_create',
      riskFlags: ['blacklist_match'],
      severity: 'critical',
      blocked: true,
      reasonCode: 'FRAUD_BLACKLISTED',
    });
    expect(events[0].metadata).toMatchObject({
      type: 'phone',
      maskedValue: '98******10',
      entryId: createdPhone.entryId,
    });
    expect(events[0].identifierHash).toMatch(/^[a-f0-9]{64}$/);
    expect(h.auditEntries.filter((entry) => entry.action === 'delivery.fraud.blacklist_blocked')).toHaveLength(2);
    const serializedEvidence = JSON.stringify([h.events.docs, h.auditEntries]);
    expect(serializedEvidence).not.toContain('9876543210');
    expect(serializedEvidence).not.toContain('fraud@example.com');
    expect(serializedEvidence).not.toContain('Fraud@Example.com');
  });

  it('enforces booking velocity per tenant/phone/window with 429 retryAfterSec and no raw PII', async () => {
    const h = makeHarness({
      jobs: [
        jobAt('9876543210', new Date(NOW.getTime() - 5 * 60_000)),
        jobAt('9876543210', new Date(NOW.getTime() - 10 * 60_000)),
        jobAt('9876543210', new Date(NOW.getTime() - 15 * 60_000)),
        // Ignored: outside velocity window, another phone, another tenant.
        jobAt('9876543210', new Date(NOW.getTime() - 90 * 60_000)),
        jobAt('9123456789', new Date(NOW.getTime() - 5 * 60_000)),
        jobAt('9876543210', new Date(NOW.getTime() - 5 * 60_000), { companyId: 'comp_b' }),
      ],
    });
    const error = await captureError(() =>
      h.service.assertBookingAllowed({
        companyId: 'comp_a',
        phone: '9876543210',
        now: NOW,
        env: TIGHT_ENV,
      }),
    );
    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(429);
    expect(error.getResponse()).toMatchObject({
      code: 'VELOCITY_LIMIT_EXCEEDED',
      statusCode: 429,
      windowMinutes: 60,
    });
    expect(error.getResponse().retryAfterSec).toBeGreaterThan(0);

    const event = h.events.docs.find((row) => row.eventType === 'booking_velocity');
    expect(event).toMatchObject({
      companyId: 'comp_a',
      action: 'booking_create',
      riskFlags: ['velocity_limit_exceeded'],
      severity: 'high',
      blocked: true,
      reasonCode: 'VELOCITY_LIMIT_EXCEEDED',
    });
    expect(event.metadata).toMatchObject({
      type: 'phone',
      maskedValue: '98******10',
      count: 3,
      limit: 3,
      windowMinutes: 60,
    });
    expect(h.auditEntries.some((entry) => entry.action === 'delivery.fraud.velocity_blocked')).toBe(true);
    const serializedEvidence = JSON.stringify([h.events.docs, h.auditEntries]);
    expect(serializedEvidence).not.toContain('9876543210');

    // Other phone, other tenant and expired window are allowed.
    await expect(
      h.service.assertBookingAllowed({
        companyId: 'comp_a',
        phone: '9123456789',
        now: NOW,
        env: TIGHT_ENV,
      }),
    ).resolves.toMatchObject({ allowed: true });
    await expect(
      h.service.assertBookingAllowed({
        companyId: 'comp_b',
        phone: '9876543210',
        now: NOW,
        env: TIGHT_ENV,
      }),
    ).resolves.toMatchObject({ allowed: true });
    await expect(
      h.service.assertBookingAllowed({
        companyId: 'comp_a',
        phone: '9876543210',
        now: new Date(NOW.getTime() + 61 * 60_000),
        env: TIGHT_ENV,
      }),
    ).resolves.toMatchObject({ allowed: true });
  });

  it('manages tenant-scoped blacklist admin lifecycle, validation, expiry and reactivation', async () => {
    const h = makeHarness();
    const created = await h.service.createBlacklistEntry(
      ADMIN_A,
      {
        type: 'phone',
        value: '9876543210',
        reason: 'Repeated COD refusal',
        expiresAt: new Date(NOW.getTime() + 60 * 60_000).toISOString(),
      },
      { now: NOW, env: ENV },
    );
    await expect(
      h.service.createBlacklistEntry(
        ADMIN_A,
        {
          type: 'phone',
          value: '9876543210',
          reason: 'Duplicate update',
          expiresAt: new Date(NOW.getTime() + 60 * 60_000).toISOString(),
        },
        { now: new Date(NOW.getTime() + 60_000), env: ENV },
      ),
    ).resolves.toMatchObject({ entryId: created.entryId, active: true, reason: 'Duplicate update' });
    expect(h.blacklist.docs).toHaveLength(1);
    expect(
      h.auditEntries.some((entry) => entry.action === 'delivery.fraud.blacklist_updated'),
    ).toBe(true);

    const listed = await h.service.listBlacklist(ADMIN_A, { type: 'phone', active: 'true', q: '98' });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ entryId: created.entryId, maskedValue: '98******10', active: true });
    await expect(h.service.listBlacklist(ADMIN_B, {})).resolves.toEqual([]);
    await expect(h.service.listBlacklist(ADMIN_A, { active: 'false' })).resolves.toEqual([]);

    // Expired rows stop matching.
    await expect(
      h.service.assertBookingAllowed({
        companyId: 'comp_a',
        phone: '9876543210',
        now: new Date(NOW.getTime() + 2 * 60 * 60_000),
        env: ENV,
      }),
    ).resolves.toMatchObject({ allowed: true });

    const revoked = await h.service.revokeBlacklistEntry(
      ADMIN_A,
      created.entryId,
      { reason: 'Appeal approved' },
      { now: new Date(NOW.getTime() + 90_000) },
    );
    expect(revoked).toMatchObject({ active: false, deactivationReason: 'Appeal approved' });
    await expect(
      h.service.revokeBlacklistEntry(ADMIN_A, created.entryId, { reason: 'Again' }),
    ).resolves.toMatchObject({ active: false });
    await expect(
      h.service.revokeBlacklistEntry(ADMIN_B, created.entryId, { reason: 'Cross tenant' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    const reactivated = await h.service.createBlacklistEntry(
      ADMIN_A,
      { type: 'phone', value: '9876543210', reason: 'New chargeback' },
      { now: new Date(NOW.getTime() + 120_000), env: ENV },
    );
    expect(reactivated).toMatchObject({ entryId: created.entryId, active: true });
    expect(h.blacklist.docs[0].deactivatedAt).toBeUndefined();
    expect(h.auditEntries.some((entry) => entry.action === 'delivery.fraud.blacklist_reactivated')).toBe(
      true,
    );
    expect(h.auditEntries.some((entry) => entry.action === 'delivery.fraud.blacklist_revoked')).toBe(
      true,
    );

    await expect(
      h.service.createBlacklistEntry(
        ADMIN_A,
        { type: 'phone' as any, value: '9876543210', reason: 'Bad expiry', expiresAt: new Date(NOW.getTime() - 1000).toISOString() },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.createBlacklistEntry(
        ADMIN_A,
        { type: 'not-a-type' as any, value: '9876543210', reason: 'Bad type' },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.createBlacklistEntry(
        ADMIN_A,
        { type: 'phone', value: '98', reason: 'Short value' },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.revokeBlacklistEntry(ADMIN_A, 'frbl_missing', { reason: 'Missing row' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('blocks blacklisted rider/device at accept gate with hashed evidence only', async () => {
    const h = makeHarness();
    await h.service.createBlacklistEntry(
      ADMIN_A,
      { type: 'riderId', value: 'rider_1', reason: 'Account takeover' },
      { now: NOW, env: ENV },
    );
    await h.service.createBlacklistEntry(
      ADMIN_A,
      { type: 'deviceId', value: 'device-secret-1234', reason: 'Emulator farm' },
      { now: NOW, env: ENV },
    );
    await expect(
      h.service.assertRiderAllowed({
        companyId: 'comp_a',
        riderId: 'rider_1',
        action: 'offer_accept',
        offerId: 'offer_1',
        now: NOW,
        env: ENV,
      }),
    ).rejects.toMatchObject({ response: { code: 'FRAUD_BLACKLISTED', action: 'offer_accept' } });
    await expect(
      h.service.assertRiderAllowed({
        companyId: 'comp_a',
        riderId: 'rider_2',
        deviceId: 'device-secret-1234',
        action: 'offer_accept',
        offerId: 'offer_2',
        now: NOW,
        env: ENV,
      }),
    ).rejects.toMatchObject({ response: { code: 'FRAUD_BLACKLISTED' } });
    await expect(
      h.service.assertRiderAllowed({
        companyId: 'comp_a',
        riderId: 'rider_2',
        deviceId: 'device-clean-5678',
        action: 'offer_accept',
        now: NOW,
        env: ENV,
      }),
    ).resolves.toBeUndefined();
    await expect(
      h.service.assertRiderAllowed({
        companyId: 'comp_b',
        riderId: 'rider_1',
        action: 'offer_accept',
        now: NOW,
        env: ENV,
      }),
    ).resolves.toBeUndefined();

    const blockedEvents = h.events.docs.filter((row) => row.eventType === 'blacklist_match');
    expect(blockedEvents).toHaveLength(2);
    expect(blockedEvents[0].metadata).toMatchObject({
      type: 'riderId',
      maskedValue: 'ri***_1',
      entryId: expect.stringMatching(/^frbl_/),
    });
    const evidence = JSON.stringify([h.events.docs, h.auditEntries, h.blacklist.docs]);
    expect(evidence).not.toContain('device-secret-1234');
    // Blocker never writes raw identifier into event/audit; stored valueHash only.
    expect(h.events.docs.every((row) => row.identifierHash)).toBe(true);
  });
});

describe('FraudAbuseService spoof/location/device/pattern/proof evidence (Chunk 7.4)', () => {
  it('flags location abuse on rejected spoof/teleport/device pings and ignores stale/inaccurate noise', async () => {
    const h = makeHarness({
      jobs: [{ jobId: 'job_1', companyId: 'comp_a', riskFlags: [] }],
    });
    const spoof = await h.service.recordLocationAbuse({
      companyId: 'comp_a',
      riderId: 'rider_1',
      reasonCode: 'LOCATION_SPOOFED',
      jobId: 'job_1',
      deviceId: 'device-secret-1234',
      seq: 8,
      accuracyM: 20,
      platform: 'android',
      now: NOW,
      env: ENV,
    });
    expect(spoof).toMatchObject({
      eventType: 'location_abuse',
      action: 'location_ping',
      riskFlags: ['mock_location'],
      severity: 'high',
      blocked: true,
      reasonCode: 'LOCATION_SPOOFED',
      riderId: 'rider_1',
      jobId: 'job_1',
    });
    expect(spoof.deviceIdHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(spoof)).not.toContain('device-secret-1234');

    const noise = await h.service.recordLocationAbuse({
      companyId: 'comp_a',
      riderId: 'rider_1',
      reasonCode: 'LOCATION_INACCURATE',
      jobId: 'job_1',
      now: NOW,
      env: ENV,
    });
    const stale = await h.service.recordLocationAbuse({
      companyId: 'comp_a',
      riderId: 'rider_1',
      reasonCode: 'LOCATION_STALE',
      jobId: 'job_1',
      now: NOW,
      env: ENV,
    });
    expect(noise).toBeNull();
    expect(stale).toBeNull();

    await h.service.recordLocationAbuse({
      companyId: 'comp_a',
      riderId: 'rider_1',
      reasonCode: 'LOCATION_TELEPORT',
      jobId: 'job_1',
      now: NOW,
      env: ENV,
    });
    await h.service.recordLocationAbuse({
      companyId: 'comp_a',
      riderId: 'rider_1',
      reasonCode: 'LOCATION_DEVICE_MISMATCH',
      jobId: 'job_1',
      now: NOW,
      env: ENV,
    });
    await h.service.recordLocationAbuse({
      companyId: 'comp_a',
      riderId: 'rider_1',
      reasonCode: 'LOCATION_SPEED_IMPOSSIBLE',
      jobId: 'job_1',
      now: NOW,
      env: ENV,
    });
    await h.service.recordLocationAbuse({
      companyId: 'comp_a',
      riderId: 'rider_1',
      reasonCode: 'LOCATION_OUT_OF_ORDER',
      jobId: 'job_1',
      now: NOW,
      env: ENV,
    });

    expect(h.events.docs).toHaveLength(5);
    expect(h.events.docs.map((row) => row.riskFlags[0])).toEqual([
      'mock_location',
      'teleport_detected',
      'device_changed_mid_job',
      'speed_impossible',
      'out_of_order',
    ]);
    const job = h.jobs.docs.find((row) => row.jobId === 'job_1')!;
    expect(job.riskFlags).toEqual(
      expect.arrayContaining([
        'mock_location',
        'teleport_detected',
        'device_changed_mid_job',
        'speed_impossible',
        'out_of_order',
      ]),
    );
    const locationAudits = h.auditEntries.filter((entry) => entry.action === 'delivery.fraud.location_abuse');
    expect(locationAudits).toHaveLength(5);
    expect(locationAudits[0]).toMatchObject({
      companyId: 'comp_a',
      actorId: 'rider_1',
      entity: 'delivery.rider',
      entityId: 'rider_1',
      after: { reasonCode: 'LOCATION_SPOOFED', riskFlags: ['mock_location'], jobId: 'job_1' },
    });
    expect(JSON.stringify(h.auditEntries)).not.toContain('device-secret-1234');
  });

  it('records mid-job device changes as audited risk flags and survives audit failure', async () => {
    const h = makeHarness({
      jobs: [{ jobId: 'job_1', companyId: 'comp_a', riskFlags: [] }],
      auditFails: true,
    });
    const event = await h.service.recordDeviceChange({
      companyId: 'comp_a',
      riderId: 'rider_1',
      jobId: 'job_1',
      action: 'pickup_verify',
      deviceId: 'new-device-secret',
      expectedDeviceId: 'old-device-secret',
      now: NOW,
      env: ENV,
    });
    expect(event).toMatchObject({
      eventType: 'device_change',
      action: 'pickup_verify',
      riskFlags: ['device_changed_mid_job'],
      severity: 'high',
      blocked: true,
      reasonCode: 'DEVICE_CHANGED_MID_JOB',
    });
    expect(event.deviceIdHash).toMatch(/^[a-f0-9]{64}$/);
    expect(h.jobs.docs[0].riskFlags).toContain('device_changed_mid_job');
    const serialized = JSON.stringify([event, h.jobs.docs]);
    expect(serialized).not.toContain('new-device-secret');
    expect(serialized).not.toContain('old-device-secret');
    // Audit failures are swallowed (delivery action/evidence must still persist).
    await expect(h.audit.write).toHaveBeenCalled();
  });

  it('flags repeated offer declines only across tenant/window and holds only zero-completion abusers', async () => {
    const h = makeHarness({
      riders: [
        { companyId: 'comp_a', riderId: 'rider_1', completedJobs: 0, activeWarnings: 0 },
        { companyId: 'comp_a', riderId: 'rider_2', completedJobs: 2, activeWarnings: 0 },
      ],
      events: [
        {
          eventId: 'old_decline',
          companyId: 'comp_a',
          riderId: 'rider_1',
          eventType: 'offer_decline',
          action: 'offer_decline',
          riskFlags: [],
          severity: 'low',
          blocked: false,
          reasons: [],
          metadata: {},
          createdAt: new Date(NOW.getTime() - 2 * 60 * 60_000),
        },
        {
          eventId: 'other_tenant_decline',
          companyId: 'comp_b',
          riderId: 'rider_1',
          eventType: 'offer_decline',
          action: 'offer_decline',
          riskFlags: [],
          severity: 'low',
          blocked: false,
          reasons: [],
          metadata: {},
          createdAt: new Date(NOW.getTime() - 60_000),
        },
      ],
    });
    const decline = (riderId: string, offsetMin: number, offerId: string) =>
      h.service.recordOfferDecline({
        companyId: 'comp_a',
        riderId,
        offerId,
        jobId: `job_${offerId}`,
        reason: 'too_far',
        now: new Date(NOW.getTime() + offsetMin * 60_000),
        env: TIGHT_ENV,
      });

    const first = await decline('rider_1', 0, 'offer_1');
    expect(first).toMatchObject({ action: 'none', count: 1, windowMinutes: 60, riskFlags: [] });
    expect(h.auditEntries.filter((entry) => entry.action === 'delivery.fraud.repeated_offer_declines')).toHaveLength(0);

    const second = await decline('rider_1', 1, 'offer_2');
    expect(second).toMatchObject({
      action: 'flag',
      count: 2,
      riskFlags: ['repeated_offer_declines'],
      severity: 'medium',
    });
    let rider1 = h.riders.docs.find((row) => row.riderId === 'rider_1')!;
    expect(rider1.activeWarnings).toBe(1);
    expect(rider1.cooldownUntil).toBeUndefined();

    const third = await decline('rider_1', 2, 'offer_3');
    expect(third.action).toBe('flag');
    rider1 = h.riders.docs.find((row) => row.riderId === 'rider_1')!;
    expect(rider1.activeWarnings).toBe(1);

    const fourth = await decline('rider_1', 3, 'offer_4');
    expect(fourth).toMatchObject({ action: 'hold', count: 4, severity: 'high' });
    expect(fourth.holdUntil).toBeDefined();
    rider1 = h.riders.docs.find((row) => row.riderId === 'rider_1')!;
    expect(rider1.cooldownUntil).toBeInstanceOf(Date);
    expect(rider1.activeWarnings).toBe(2);

    const fifth = await decline('rider_1', 4, 'offer_5');
    expect(fifth.action).toBe('hold');
    expect(fifth.holdUntil).toBeUndefined();
    expect(h.riders.docs.find((row) => row.riderId === 'rider_1')!.activeWarnings).toBe(2);

    // Rider with completed jobs gets flagged but not held.
    await decline('rider_2', 0, 'offer_6');
    const rider2Second = await decline('rider_2', 1, 'offer_7');
    expect(rider2Second.action).toBe('flag');
    await decline('rider_2', 2, 'offer_8');
    const rider2Fourth = await decline('rider_2', 3, 'offer_9');
    expect(rider2Fourth.action).toBe('flag');
    expect(rider2Fourth.holdUntil).toBeUndefined();
    const rider2 = h.riders.docs.find((row) => row.riderId === 'rider_2')!;
    expect(rider2.cooldownUntil).toBeUndefined();

    const patternAudits = h.auditEntries.filter(
      (entry) => entry.action === 'delivery.fraud.repeated_offer_declines',
    );
    expect(patternAudits.length).toBeGreaterThanOrEqual(5);
    expect(patternAudits[0].after).toMatchObject({
      offerId: 'offer_2',
      riskFlags: ['repeated_offer_declines'],
      declinesInWindow: 2,
      windowMinutes: 60,
      completedJobs: 0,
    });
    expect(JSON.stringify(h.auditEntries)).not.toContain('9876543210');
  });

  it('flags repeated rider cancellations with counters/job risk flags and false-positive safe holds', async () => {
    const h = makeHarness({
      riders: [
        { companyId: 'comp_a', riderId: 'rider_1', completedJobs: 0, activeWarnings: 0, cancelledJobs: 0 },
        { companyId: 'comp_a', riderId: 'rider_2', completedJobs: 10, activeWarnings: 0, cancelledJobs: 0 },
      ],
      jobs: [
        { jobId: 'job_1', companyId: 'comp_a', riskFlags: [] },
        { jobId: 'job_2', companyId: 'comp_a', riskFlags: [] },
        { jobId: 'job_3', companyId: 'comp_a', riskFlags: [] },
        { jobId: 'job_4', companyId: 'comp_a', riskFlags: [] },
        { jobId: 'job_5', companyId: 'comp_a', riskFlags: [] },
        { jobId: 'job_6', companyId: 'comp_a', riskFlags: [] },
      ],
      events: [
        {
          eventId: 'old_cancel',
          companyId: 'comp_a',
          riderId: 'rider_1',
          eventType: 'rider_cancel',
          action: 'rider_cancel',
          riskFlags: [],
          severity: 'low',
          blocked: false,
          reasons: [],
          metadata: {},
          createdAt: new Date(NOW.getTime() - 3 * 60 * 60_000),
        },
        {
          eventId: 'other_tenant_cancel',
          companyId: 'comp_b',
          riderId: 'rider_1',
          eventType: 'rider_cancel',
          action: 'rider_cancel',
          riskFlags: [],
          severity: 'low',
          blocked: false,
          reasons: [],
          metadata: {},
          createdAt: new Date(NOW.getTime() - 60_000),
        },
      ],
    });
    const cancel = (riderId: string, jobId: string, offsetMin: number) =>
      h.service.recordRiderCancellation({
        companyId: 'comp_a',
        riderId,
        jobId,
        reason: 'vehicle_breakdown',
        now: new Date(NOW.getTime() + offsetMin * 60_000),
        env: TIGHT_ENV,
      });

    const first = await cancel('rider_1', 'job_1', 0);
    expect(first).toMatchObject({ action: 'none', count: 1, riskFlags: [] });
    let rider1 = h.riders.docs.find((row) => row.riderId === 'rider_1')!;
    expect(rider1).toMatchObject({ cancelledJobs: 1, recentCancellations: 1, activeWarnings: 0 });

    const second = await cancel('rider_1', 'job_2', 1);
    expect(second).toMatchObject({
      action: 'flag',
      count: 2,
      riskFlags: ['repeated_cancellations'],
      severity: 'medium',
    });
    rider1 = h.riders.docs.find((row) => row.riderId === 'rider_1')!;
    expect(rider1).toMatchObject({ cancelledJobs: 2, recentCancellations: 2, activeWarnings: 1 });
    expect(h.jobs.docs.find((row) => row.jobId === 'job_2')!.riskFlags).toContain('repeated_cancellations');

    const third = await cancel('rider_1', 'job_3', 2);
    expect(third).toMatchObject({ action: 'hold', count: 3, severity: 'high' });
    expect(third.holdUntil).toBeDefined();
    rider1 = h.riders.docs.find((row) => row.riderId === 'rider_1')!;
    expect(rider1).toMatchObject({ cancelledJobs: 3, recentCancellations: 3, activeWarnings: 2 });
    expect(rider1.cooldownUntil).toBeInstanceOf(Date);
    expect(h.jobs.docs.find((row) => row.jobId === 'job_3')!.riskFlags).toContain('repeated_cancellations');

    // Rider with completed jobs is flagged, never held.
    await cancel('rider_2', 'job_4', 0);
    await cancel('rider_2', 'job_5', 1);
    const rider2Third = await cancel('rider_2', 'job_6', 2);
    expect(rider2Third.action).toBe('flag');
    expect(rider2Third.holdUntil).toBeUndefined();
    const rider2 = h.riders.docs.find((row) => row.riderId === 'rider_2')!;
    expect(rider2.cooldownUntil).toBeUndefined();
    expect(rider2).toMatchObject({ cancelledJobs: 3, recentCancellations: 3, activeWarnings: 1 });

    const audits = h.auditEntries.filter(
      (entry) => entry.action === 'delivery.fraud.repeated_cancellations',
    );
    expect(audits.length).toBeGreaterThanOrEqual(3);
    expect(audits[0].after).toMatchObject({
      jobId: 'job_2',
      riskFlags: ['repeated_cancellations'],
      cancellationsInWindow: 2,
      windowMinutes: 60,
      completedJobs: 0,
    });
  });

  it('records duplicate proof image fraud evidence and admin risk-event listing masks/sanitizes data', async () => {
    const h = makeHarness({
      jobs: [{ jobId: 'job_1', companyId: 'comp_a', riskFlags: [] }],
    });
    await h.service.recordDuplicateProof({
      companyId: 'comp_a',
      riderId: 'rider_1',
      jobId: 'job_1',
      stage: 'pickup',
      existingMediaId: 'pmedia_1',
      existingJobId: 'job_old',
      imageHash: 'abc123',
      now: NOW,
      env: ENV,
    });
    const event = h.events.docs[0];
    expect(event).toMatchObject({
      companyId: 'comp_a',
      eventType: 'duplicate_proof_image',
      action: 'proof_upload',
      riskFlags: ['duplicate_proof_image'],
      severity: 'high',
      blocked: true,
      reasonCode: 'DUPLICATE_PROOF_IMAGE_HASH',
    });
    expect(event.metadata).toMatchObject({
      stage: 'pickup',
      existingMediaId: 'pmedia_1',
      existingJobId: 'job_old',
      imageHash: 'abc123',
    });
    expect(h.jobs.docs[0].riskFlags).toContain('duplicate_proof_image');
    expect(
      h.auditEntries.some(
        (entry) =>
          entry.action === 'delivery.fraud.duplicate_proof_image' &&
          entry.entity === 'proof.media' &&
          entry.entityId === 'pmedia_1',
      ),
    ).toBe(true);

    // Seed unsafe/foreign rows to prove admin list filters + allow-list metadata.
    h.events.docs.push({
      _id: 'doc_unsafe',
      eventId: 'fevt_unsafe',
      companyId: 'comp_a',
      eventType: 'location_abuse',
      action: 'location_ping',
      riderId: 'rider_1',
      riskFlags: ['mock_location'],
      severity: 'medium',
      blocked: true,
      reasonCode: 'LOCATION_SPOOFED',
      reasons: ['manually seeded'],
      metadata: {
        maskedValue: '98******10',
        phone: '9876543210',
        nested: { raw: '9876543210' },
        seq: 3,
      },
      createdAt: new Date(NOW.getTime() + 60_000),
    });
    h.events.docs.push({
      _id: 'doc_other_tenant',
      eventId: 'fevt_other',
      companyId: 'comp_b',
      eventType: 'location_abuse',
      action: 'location_ping',
      riskFlags: ['mock_location'],
      severity: 'high',
      blocked: true,
      reasons: [],
      metadata: {},
      createdAt: new Date(NOW.getTime() + 120_000),
    });

    const listed = await h.service.listRiskEvents(ADMIN_A, { eventType: 'location_abuse', severity: 'medium' });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      eventId: 'fevt_unsafe',
      riskFlags: ['mock_location'],
      severity: 'medium',
      blocked: true,
      reasonCode: 'LOCATION_SPOOFED',
    });
    expect(listed[0].metadata).toEqual({ maskedValue: '98******10', seq: 3 });
    expect(JSON.stringify(listed)).not.toContain('9876543210');

    const page = await h.service.listRiskEvents(ADMIN_A, { page: 1, limit: 1 });
    expect(page).toHaveLength(1);
    expect(page[0].eventId).toBe('fevt_unsafe');
    const otherTenant = await h.service.listRiskEvents(ADMIN_B, {});
    expect(otherTenant).toHaveLength(1);
    expect(otherTenant[0].eventId).toBe('fevt_other');

    const fromTo = await h.service.listRiskEvents(ADMIN_A, {
      eventType: 'location_abuse',
      from: new Date(NOW.getTime() - 1000).toISOString(),
      to: new Date(NOW.getTime() + 60_000).toISOString(),
    });
    expect(fromTo.map((row) => row.eventId)).toEqual(['fevt_unsafe']);
  });
});
