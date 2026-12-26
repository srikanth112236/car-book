import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Logger,
  RequestMethod,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { RiderJobFlowController } from '../rider-flow/rider-job-flow.controller';
import {
  DELIVERY_JOB_OTP_DEFAULT_MAX_RESENDS,
  DELIVERY_JOB_OTP_DEFAULT_RESEND_COOLDOWN_SEC,
  DELIVERY_JOB_OTP_MAX_MAX_RESENDS,
  DELIVERY_JOB_OTP_MAX_RESEND_COOLDOWN_SEC,
  DELIVERY_JOB_OTP_MIN_MAX_RESENDS,
  DELIVERY_JOB_OTP_MIN_RESEND_COOLDOWN_SEC,
  hashDeliveryJobOtp,
  normalizeDeliveryJobOtpChannel,
  resolveDeliveryJobOtpMaxResends,
  resolveDeliveryJobOtpResendCooldownSec,
} from '../jobs/delivery-job-otp';
import {
  HandoverOtpService,
  normalizeOtpRecipientPhone,
} from './handover-otp.service';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const ENV = {
  NODE_ENV: 'test',
  DELIVERY_JOB_OTP_SECRET: 'test-otp-secret',
  DELIVERY_DEV_JOB_OTP_CODE: '864209',
} as NodeJS.ProcessEnv;
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const OTHER_RIDER = { companyId: 'comp_a', riderId: 'rider_2' } as any;

function offsetSec(base: Date, seconds: number): Date {
  return new Date(base.getTime() + seconds * 1000);
}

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

function comparable(value: any): any {
  if (value instanceof Date) return value.getTime();
  return value;
}

function valuesEqual(actual: any, expected: any): boolean {
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  if (expected instanceof Date || actual instanceof Date) {
    return comparable(actual) === comparable(expected);
  }
  if (typeof expected === 'number' || typeof actual === 'number') return Number(actual) === Number(expected);
  return actual === expected || String(actual) === String(expected);
}

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    const actual = doc?.[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
      for (const [op, value] of Object.entries(expected)) {
        if (op === '$exists') {
          if (Boolean(value) !== (actual !== undefined)) return false;
        } else if (op === '$in') {
          if (!(value as any[]).some((entry) => valuesEqual(actual, entry))) return false;
        } else if (op === '$gte') {
          if (!(comparable(actual) >= comparable(value))) return false;
        } else if (op === '$lte') {
          if (!(comparable(actual) <= comparable(value))) return false;
        } else {
          return false;
        }
      }
      continue;
    }
    if (!valuesEqual(actual, expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: Record<string, any>): void {
  for (const [key, value] of Object.entries(update.$set ?? {})) doc[key] = clone(value);
  for (const key of Object.keys(update.$unset ?? {})) delete doc[key];
  for (const [key, value] of Object.entries(update.$inc ?? {})) {
    doc[key] = Number(doc[key] ?? 0) + Number(value);
  }
}

class FakeJobModel {
  rows: any[] = [];
  updateCalls: any[] = [];

  constructor(seed: any[]) {
    this.rows = seed.map(clone);
  }

  findOne(filter: Record<string, any> = {}) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter)) ?? null;
    const q: any = {
      session() {
        return q;
      },
      lean: async () => (row ? clone(row) : null),
      then(resolve: any, reject: any) {
        return Promise.resolve(row ? clone(row) : null).then(resolve, reject);
      },
    };
    return q;
  }

  async findOneAndUpdate(filter: Record<string, any>, update: Record<string, any>, _options?: any) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    if (!row) return null;
    applyUpdate(row, update);
    return clone(row);
  }

  async updateOne(filter: Record<string, any>, update: Record<string, any>) {
    this.updateCalls.push({ filter: clone(filter), update: clone(update) });
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(row, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }
}

function baseJob(overrides: Record<string, any> = {}) {
  const secret = String(ENV.DELIVERY_JOB_OTP_SECRET);
  const envForHash = { ...ENV };
  void secret;
  const job: any = {
    jobId: 'job_1',
    jobNumber: 'DEL-1',
    companyId: 'comp_a',
    status: 'en_route_pickup',
    pickup: {
      contactName: 'Asha',
      contactPhone: '9876543210',
      geo: { lat: 12.9716, lng: 77.5946 },
    },
    drop: {
      contactName: 'Ravi',
      contactPhone: '9123456780',
      geo: { lat: 12.9352, lng: 77.6245 },
    },
    stops: [
      { type: 'pickup', contact: { name: 'Asha', phone: '9876543210' } },
      { type: 'drop', contact: { name: 'Ravi', phone: '9123456780' } },
    ],
    customerContact: { name: 'Asha', phone: '9876543210' },
    assignment: {
      assignmentId: 'asg_1',
      riderId: 'rider_1',
      status: 'en_route_pickup',
      leaseToken: 'lease_1',
      leaseExpiresAt: offsetSec(NOW, 3600),
    },
    pickupOtpHash: hashDeliveryJobOtp({ companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '135791' }, envForHash),
    dropOtpHash: hashDeliveryJobOtp({ companyId: 'comp_a', jobId: 'job_1', stage: 'drop', otp: '246802' }, envForHash),
    pickupOtpExpiresAt: offsetSec(NOW, 3600),
    dropOtpExpiresAt: offsetSec(NOW, 3600),
    pickupOtpAttempts: 0,
    dropOtpAttempts: 0,
    pickupOtpResendCount: 0,
    dropOtpResendCount: 0,
    ...overrides,
  };
  return job;
}

function makeHarness(job = baseJob(), options: { sendOtp?: jest.Mock } = {}) {
  const jobs = new FakeJobModel([job]);
  const sent: any[] = [];
  let sequence = 0;
  const sendOtp =
    options.sendOtp ??
    jest.fn(async (input: any) => {
      sent.push(clone(input));
      sequence += 1;
      return {
        delivered: true,
        provider: 'dev-otp',
        channel: input.channel,
        messageId: `dev-otp-${sequence}`,
        devMode: true,
        fixtureCode: input.code,
      };
    });
  const providers = { otp: { name: 'dev-otp', sendOtp } };
  const audits: any[] = [];
  const audit = {
    write: jest.fn(async (entry: any) => {
      audits.push(clone(entry));
      return entry;
    }),
  };
  const service = new HandoverOtpService(jobs as any, providers as any, audit as any);
  return { jobs, sent, sendOtp, audits, audit, service };
}

async function captureError(fn: () => Promise<any>): Promise<any> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected function to reject');
}

describe('handover OTP service rules + metadata (Chunk 6.1)', () => {
  it('resolves resend cooldown/max-resend env bounds and channel normalization', () => {
    expect(DELIVERY_JOB_OTP_DEFAULT_RESEND_COOLDOWN_SEC).toBe(30);
    expect(DELIVERY_JOB_OTP_MIN_RESEND_COOLDOWN_SEC).toBe(10);
    expect(DELIVERY_JOB_OTP_MAX_RESEND_COOLDOWN_SEC).toBe(300);
    expect(DELIVERY_JOB_OTP_DEFAULT_MAX_RESENDS).toBe(5);
    expect(DELIVERY_JOB_OTP_MIN_MAX_RESENDS).toBe(1);
    expect(DELIVERY_JOB_OTP_MAX_MAX_RESENDS).toBe(20);

    expect(resolveDeliveryJobOtpResendCooldownSec({})).toBe(30);
    expect(resolveDeliveryJobOtpResendCooldownSec({ DELIVERY_JOB_OTP_RESEND_COOLDOWN_SEC: '1' })).toBe(10);
    expect(resolveDeliveryJobOtpResendCooldownSec({ DELIVERY_JOB_OTP_RESEND_COOLDOWN_SEC: '9999' })).toBe(300);
    expect(resolveDeliveryJobOtpResendCooldownSec({ DELIVERY_JOB_OTP_RESEND_COOLDOWN_SEC: 'nope' })).toBe(30);
    expect(resolveDeliveryJobOtpMaxResends({})).toBe(5);
    expect(resolveDeliveryJobOtpMaxResends({ DELIVERY_JOB_OTP_MAX_RESENDS: '0' })).toBe(1);
    expect(resolveDeliveryJobOtpMaxResends({ DELIVERY_JOB_OTP_MAX_RESENDS: '99' })).toBe(20);

    expect(normalizeDeliveryJobOtpChannel(undefined)).toBe('sms');
    expect(normalizeDeliveryJobOtpChannel('WHATSAPP')).toBe('whatsapp');
    expect(normalizeDeliveryJobOtpChannel('sms', 'whatsapp')).toBe('sms');
    expect(() => normalizeDeliveryJobOtpChannel('email')).toThrow(BadRequestException);

    expect(normalizeOtpRecipientPhone('9876543210')).toBe('9876543210');
    expect(normalizeOtpRecipientPhone('+91 98765 43210')).toBe('9876543210');
    expect(normalizeOtpRecipientPhone('919876543210')).toBe('9876543210');
    expect(normalizeOtpRecipientPhone('12345')).toBeUndefined();
    expect(normalizeOtpRecipientPhone('5876543210')).toBeUndefined();

    const proto = RiderJobFlowController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, proto.resendOtp)).toBe('jobs/:id/otp/resend');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.resendOtp)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.resendOtp)).toBe(200);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.resendOtp)).toContain(
      DeliveryIdempotencyInterceptor,
    );
    const route = DELIVERY_ROUTES.find(
      (entry) => entry.method === 'POST' && entry.path === '/api/v1/rider/jobs/{id}/otp/resend',
    );
    expect(route).toBeTruthy();
    expect(route!.auth).toBe('riderBearer');
    expect(route!.idempotency).toBe('required');
    expect(route!.requestDto).toBe('RiderHandoverOtpResendDto');
    expect(route!.responseDto).toBe('DeliveryActionAckDto');
  });

  it('delivers initial pickup/drop OTPs per channel without leaking raw codes', async () => {
    const h = makeHarness(baseJob({ pickupOtpSentAt: undefined, dropOtpSentAt: undefined }));
    const outcomes = await h.service.deliverInitialOtps({
      companyId: 'comp_a',
      jobId: 'job_1',
      job: h.jobs.rows[0],
      pickupOtp: '135791',
      dropOtp: '246802',
      now: NOW,
      env: ENV,
    });
    expect(outcomes.pickup).toMatchObject({ stage: 'pickup', channel: 'sms', delivered: true, provider: 'dev-otp' });
    expect(outcomes.drop).toMatchObject({ stage: 'drop', channel: 'sms', delivered: true, provider: 'dev-otp' });
    expect(JSON.stringify(outcomes)).not.toContain('135791');
    expect(JSON.stringify(outcomes)).not.toContain('246802');
    expect(h.sendOtp).toHaveBeenCalledTimes(2);
    expect(h.sent[0]).toMatchObject({ phone: '9876543210', code: '135791', channel: 'sms', purpose: 'handover_pickup' });
    expect(h.sent[1]).toMatchObject({ phone: '9123456780', code: '246802', channel: 'sms', purpose: 'handover_drop' });
    expect(h.jobs.rows[0]).toMatchObject({
      pickupOtpSentAt: NOW,
      pickupOtpChannel: 'sms',
      dropOtpSentAt: NOW,
      dropOtpChannel: 'sms',
    });
    const auditJson = JSON.stringify(h.audits);
    expect(auditJson).not.toContain('135791');
    expect(auditJson).not.toContain('246802');
    expect(auditJson).not.toContain('fixtureCode');
    expect(h.audits.filter((a) => a.action === 'delivery.otp.sent')).toHaveLength(2);

    // Provider failure on one stage does not throw or set sent metadata for that stage.
    const failingSend = jest
      .fn()
      .mockResolvedValueOnce({
        delivered: true,
        provider: 'dev-otp',
        channel: 'whatsapp',
        messageId: 'msg_1',
        devMode: true,
      })
      .mockRejectedValueOnce(new ServiceUnavailableException({ code: 'PROVIDER_NOT_CONFIGURED' }));
    const h2 = makeHarness(baseJob(), { sendOtp: failingSend });
    const outcomes2 = await h2.service.deliverInitialOtps({
      companyId: 'comp_a',
      jobId: 'job_1',
      job: h2.jobs.rows[0],
      pickupOtp: '135791',
      dropOtp: '246802',
      channel: 'whatsapp',
      now: NOW,
      env: ENV,
    });
    expect(outcomes2.pickup).toMatchObject({ delivered: true, channel: 'whatsapp' });
    expect(outcomes2.drop).toMatchObject({ delivered: false, errorCode: 'PROVIDER_NOT_CONFIGURED' });
    expect(h2.jobs.rows[0].pickupOtpSentAt).toEqual(NOW);
    expect(h2.jobs.rows[0].dropOtpSentAt).toBeUndefined();
    expect(h2.audits.some((a) => a.action === 'delivery.otp.delivery_failed')).toBe(true);

    // Missing recipient phone is reported honestly without calling the provider.
    const h3 = makeHarness(baseJob({ pickup: { contactName: 'Asha' }, drop: { contactName: 'Ravi' } }));
    const outcomes3 = await h3.service.deliverInitialOtps({
      companyId: 'comp_a',
      jobId: 'job_1',
      job: { ...h3.jobs.rows[0], stops: [], customerContact: {} },
      pickupOtp: '135791',
      dropOtp: '246802',
      now: NOW,
      env: ENV,
    });
    expect(outcomes3.pickup).toMatchObject({ delivered: false, errorCode: 'RECIPIENT_UNAVAILABLE' });
    expect(outcomes3.drop).toMatchObject({ delivered: false, errorCode: 'RECIPIENT_UNAVAILABLE' });
    expect(h3.sendOtp).not.toHaveBeenCalled();
  });
});

describe('handover OTP verification: TTL, brute-force lockout and single-use (Chunk 6.1)', () => {
  it('rejects wrong OTPs with incrementing attempts, locks out at max, and never accepts after lockout', async () => {
    const lockEnv = { ...ENV, DELIVERY_JOB_OTP_MAX_ATTEMPTS: '3' } as NodeJS.ProcessEnv;
    const h = makeHarness();
    const job = h.jobs.rows[0];

    const wrong1 = await captureError(() =>
      h.service.verifyAndConsume({ companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '555555', now: NOW, env: lockEnv }),
    );
    expect(wrong1).toBeInstanceOf(UnauthorizedException);
    expect(wrong1.getResponse()).toMatchObject({ code: 'PICKUP_OTP_INVALID', remainingAttempts: 2 });
    expect(job.pickupOtpAttempts).toBe(1);
    expect(job.pickupOtpConsumedAt).toBeUndefined();

    const wrong2 = await captureError(() =>
      h.service.verifyAndConsume({ companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '555556', now: NOW, env: lockEnv }),
    );
    expect(wrong2).toBeInstanceOf(UnauthorizedException);
    expect(job.pickupOtpAttempts).toBe(2);

    const wrong3 = await captureError(() =>
      h.service.verifyAndConsume({ companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '555557', now: NOW, env: lockEnv }),
    );
    expect(wrong3).toBeInstanceOf(HttpException);
    expect(wrong3.getStatus()).toBe(429);
    expect(wrong3.getResponse()).toMatchObject({ code: 'PICKUP_OTP_ATTEMPTS_EXCEEDED', maxAttempts: 3 });
    expect(job.pickupOtpAttempts).toBe(3);

    // Even the correct OTP is refused once attempts are exhausted.
    const lockedCorrect = await captureError(() =>
      h.service.verifyAndConsume({ companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '135791', now: NOW, env: lockEnv }),
    );
    expect(lockedCorrect).toBeInstanceOf(HttpException);
    expect(lockedCorrect.getStatus()).toBe(429);
    expect(lockedCorrect.getResponse()).toMatchObject({ code: 'PICKUP_OTP_ATTEMPTS_EXCEEDED' });
    expect(job.pickupOtpConsumedAt).toBeUndefined();
    expect(job.pickupOtpHash).toBeTruthy();

    const failures = h.audits.filter((a) => a.action === 'delivery.proof.otp_failed');
    expect(failures).toHaveLength(3);
    expect(failures[0].after).toEqual({ stage: 'pickup', attempts: 1, maxAttempts: 3 });
    expect(JSON.stringify(h.audits)).not.toContain('135791');
    expect(JSON.stringify(h.audits)).not.toContain('fixtureCode');
  });

  it('consumes a correct OTP once (single-use), clears the hash, and rejects expired/missing/used codes', async () => {
    const h = makeHarness();
    const job = h.jobs.rows[0];
    const verified = await h.service.verifyAndConsume({
      companyId: 'comp_a',
      jobId: 'job_1',
      stage: 'pickup',
      otp: '135791',
      now: NOW,
      env: ENV,
    });
    expect(verified).toMatchObject({ verified: true, consumed: true });
    expect(verified.verifiedAt).toEqual(NOW);
    expect(job.pickupOtpConsumedAt).toEqual(NOW);
    expect(job.pickupOtpHash).toBeUndefined();
    expect(job.pickupOtpExpiresAt).toBeUndefined();
    // Drop OTP remains independent and usable.
    expect(job.dropOtpHash).toBeTruthy();
    expect(job.dropOtpConsumedAt).toBeUndefined();

    const replay = await captureError(() =>
      h.service.verifyAndConsume({ companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '135791', now: NOW, env: ENV }),
    );
    expect(replay).toBeInstanceOf(ConflictException);
    expect(replay.getResponse()).toMatchObject({ code: 'PICKUP_OTP_ALREADY_USED' });
    expect(job.pickupOtpAttempts).toBe(0);

    const dropVerified = await h.service.verifyAndConsume({
      companyId: 'comp_a',
      jobId: 'job_1',
      stage: 'drop',
      otp: '246802',
      now: NOW,
      env: ENV,
    });
    expect(dropVerified.verified).toBe(true);
    expect(job.dropOtpHash).toBeUndefined();
    expect(job.dropOtpConsumedAt).toEqual(NOW);
    const dropReplay = await captureError(() =>
      h.service.verifyAndConsume({ companyId: 'comp_a', jobId: 'job_1', stage: 'drop', otp: '246802', now: NOW, env: ENV }),
    );
    expect(dropReplay.getResponse()).toMatchObject({ code: 'DROP_OTP_ALREADY_USED' });

    // Expired: does not consume or bump attempts.
    const expiredH = makeHarness(
      baseJob({
        pickupOtpExpiresAt: offsetSec(NOW, -1),
        pickupOtpHash: hashDeliveryJobOtp({ companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '135791' }, ENV),
      }),
    );
    const expired = await captureError(() =>
      expiredH.service.verifyAndConsume({
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'pickup',
        otp: '135791',
        now: NOW,
        env: ENV,
      }),
    );
    expect(expired).toBeInstanceOf(BadRequestException);
    expect(expired.getResponse()).toMatchObject({ code: 'PICKUP_OTP_EXPIRED' });
    expect(expiredH.jobs.rows[0].pickupOtpConsumedAt).toBeUndefined();
    expect(expiredH.jobs.rows[0].pickupOtpHash).toBeTruthy();
    expect(expiredH.jobs.rows[0].pickupOtpAttempts).toBe(0);

    // Missing hash (not issued).
    const missingH = makeHarness(baseJob({ pickupOtpHash: undefined, stops: [] }));
    const missing = await captureError(() =>
      missingH.service.verifyAndConsume({
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'pickup',
        otp: '135791',
        now: NOW,
        env: ENV,
      }),
    );
    expect(missing).toBeInstanceOf(ConflictException);
    expect(missing.getResponse()).toMatchObject({ code: 'PICKUP_OTP_NOT_ISSUED' });

    // Malformed OTP / wrong job.
    await expect(
      h.service.verifyAndConsume({ companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '12', now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const notFound = await captureError(() =>
      h.service.verifyAndConsume({ companyId: 'comp_b', jobId: 'job_1', stage: 'pickup', otp: '135791', now: NOW, env: ENV }),
    );
    expect(notFound.getResponse()).toMatchObject({ code: 'JOB_NOT_FOUND' });
  });
});

describe('handover OTP resend cooldown, rate limits and per-channel delivery (Chunk 6.1)', () => {
  it('resends a fresh OTP via SMS/WhatsApp, invalidates the old hash, resets attempts and audits without raw codes', async () => {
    const h = makeHarness(baseJob({ pickupOtpAttempts: 2, pickupOtpSentAt: undefined }));
    const job = h.jobs.rows[0];
    const oldHash = job.pickupOtpHash;
    const ack = await h.service.resendHandoverOtp(
      RIDER,
      'job_1',
      { stage: 'pickup', channel: 'whatsapp' },
      { now: NOW, env: ENV },
    );
    expect(ack).toEqual({ ok: true, status: 'sent', message: 'Pickup OTP sent via whatsapp' });
    expect(h.sendOtp).toHaveBeenCalledTimes(1);
    expect(h.sent[0]).toMatchObject({
      phone: '9876543210',
      code: '864209',
      channel: 'whatsapp',
      purpose: 'handover_pickup',
    });
    expect(job.pickupOtpHash).not.toBe(oldHash);
    expect(job.pickupOtpHash).toBe(
      hashDeliveryJobOtp({ companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '864209' }, ENV),
    );
    expect(job.pickupOtpExpiresAt).toEqual(offsetSec(NOW, 24 * 3600));
    expect(job.pickupOtpAttempts).toBe(0);
    expect(job.pickupOtpSentAt).toEqual(NOW);
    expect(job.pickupOtpChannel).toBe('whatsapp');
    expect(job.pickupOtpResendCount).toBe(1);
    // Other stage untouched.
    expect(job.dropOtpResendCount).toBe(0);
    expect(job.dropOtpSentAt).toBeUndefined();
    const resentAudit = h.audits.find((a) => a.action === 'delivery.otp.resent');
    expect(resentAudit.after).toMatchObject({
      stage: 'pickup',
      channel: 'whatsapp',
      provider: 'dev-otp',
      resendCount: 1,
      devMode: true,
    });
    expect(JSON.stringify(h.audits)).not.toContain('864209');
    expect(JSON.stringify(ack)).not.toContain('864209');

    // Old code is invalid and increments attempts; new dev-fixture code verifies once.
    const oldCode = await captureError(() =>
      h.service.verifyAndConsume({ companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '135791', now: offsetSec(NOW, 1), env: ENV }),
    );
    expect(oldCode).toBeInstanceOf(UnauthorizedException);
    expect(job.pickupOtpAttempts).toBe(1);
    const verified = await h.service.verifyAndConsume({
      companyId: 'comp_a',
      jobId: 'job_1',
      stage: 'pickup',
      otp: '864209',
      now: offsetSec(NOW, 2),
      env: ENV,
    });
    expect(verified.verified).toBe(true);
    expect(job.pickupOtpConsumedAt).toEqual(offsetSec(NOW, 2));
  });

  it('enforces resend cooldown, max-resend cap, consumed/lease/status guards and fails closed on provider outage', async () => {
    const cooldownH = makeHarness(baseJob({ pickupOtpSentAt: NOW }));
    const cooldown = await captureError(() =>
      cooldownH.service.resendHandoverOtp(
        RIDER,
        'job_1',
        { stage: 'pickup', channel: 'sms' },
        { now: offsetSec(NOW, 10), env: ENV },
      ),
    );
    expect(cooldown).toBeInstanceOf(HttpException);
    expect(cooldown.getStatus()).toBe(429);
    expect(cooldown.getResponse()).toMatchObject({
      code: 'PICKUP_OTP_RESEND_COOLDOWN',
      retryAfterSec: 20,
      stage: 'pickup',
    });
    expect(cooldownH.sendOtp).not.toHaveBeenCalled();
    expect(cooldownH.jobs.rows[0].pickupOtpResendCount).toBe(0);
    expect(cooldownH.jobs.rows[0].pickupOtpSentAt).toEqual(NOW);

    // After cooldown elapses the resend succeeds.
    const afterCooldown = await cooldownH.service.resendHandoverOtp(
      RIDER,
      'job_1',
      { stage: 'pickup' },
      { now: offsetSec(NOW, 30), env: ENV },
    );
    expect(afterCooldown.status).toBe('sent');
    expect(cooldownH.sendOtp).toHaveBeenCalledTimes(1);
    expect(cooldownH.jobs.rows[0].pickupOtpResendCount).toBe(1);

    // Max resends cap (default 5, configurable).
    const limitEnv = { ...ENV, DELIVERY_JOB_OTP_MAX_RESENDS: '2' } as NodeJS.ProcessEnv;
    const limitH = makeHarness(
      baseJob({
        pickupOtpSentAt: offsetSec(NOW, -120),
        pickupOtpResendCount: 2,
      }),
    );
    const limited = await captureError(() =>
      limitH.service.resendHandoverOtp(
        RIDER,
        'job_1',
        { stage: 'pickup', channel: 'sms' },
        { now: NOW, env: limitEnv },
      ),
    );
    expect(limited).toBeInstanceOf(HttpException);
    expect(limited.getStatus()).toBe(429);
    expect(limited.getResponse()).toMatchObject({
      code: 'PICKUP_OTP_RESEND_LIMIT_EXCEEDED',
      maxResends: 2,
    });
    expect(limitH.sendOtp).not.toHaveBeenCalled();

    // Consumed stage cannot be resent.
    const consumedH = makeHarness(baseJob({ pickupOtpConsumedAt: NOW, pickupOtpHash: undefined }));
    const consumed = await captureError(() =>
      consumedH.service.resendHandoverOtp(
        RIDER,
        'job_1',
        { stage: 'pickup', channel: 'sms' },
        { now: offsetSec(NOW, 100), env: ENV },
      ),
    );
    expect(consumed.getResponse()).toMatchObject({ code: 'PICKUP_OTP_ALREADY_USED' });

    // Only the assigned rider can resend; status/lease guards apply.
    const h = makeHarness(baseJob({ pickupOtpSentAt: offsetSec(NOW, -120) }));
    const wrongRider = await captureError(() =>
      h.service.resendHandoverOtp(
        OTHER_RIDER,
        'job_1',
        { stage: 'pickup', channel: 'sms' },
        { now: NOW, env: ENV },
      ),
    );
    expect(wrongRider.getResponse()).toMatchObject({ code: 'ASSIGNMENT_NOT_ACTIVE' });

    const revokedH = makeHarness(
      baseJob({
        pickupOtpSentAt: offsetSec(NOW, -120),
        assignment: {
          ...baseJob().assignment,
          leaseRevokedAt: offsetSec(NOW, -10),
        },
      }),
    );
    const revoked = await captureError(() =>
      revokedH.service.resendHandoverOtp(
        RIDER,
        'job_1',
        { stage: 'pickup', channel: 'sms' },
        { now: NOW, env: ENV },
      ),
    );
    expect(revoked.getResponse()).toMatchObject({ code: 'ASSIGNMENT_LEASE_REVOKED' });

    const wrongStatusH = makeHarness(
      baseJob({ status: 'in_transit', pickupOtpSentAt: offsetSec(NOW, -120) }),
    );
    const wrongStatus = await captureError(() =>
      wrongStatusH.service.resendHandoverOtp(
        RIDER,
        'job_1',
        { stage: 'pickup', channel: 'sms' },
        { now: NOW, env: ENV },
      ),
    );
    expect(wrongStatus.getResponse()).toMatchObject({ code: 'INVALID_JOB_STATUS' });

    // Drop resend allowed only after pickup and uses drop contact phone.
    const dropH = makeHarness(baseJob({ status: 'in_transit', pickupOtpConsumedAt: NOW }));
    const dropAck = await dropH.service.resendHandoverOtp(
      RIDER,
      'job_1',
      { stage: 'drop', channel: 'sms' },
      { now: NOW, env: ENV },
    );
    expect(dropAck.status).toBe('sent');
    expect(dropH.sent[0]).toMatchObject({ phone: '9123456780', purpose: 'handover_drop' });

    // Missing recipient phone.
    const noPhoneH = makeHarness(
      baseJob({
        pickupOtpSentAt: offsetSec(NOW, -120),
        pickup: { contactName: 'Asha' },
        stops: [],
        customerContact: {},
      }),
    );
    const noPhone = await captureError(() =>
      noPhoneH.service.resendHandoverOtp(
        RIDER,
        'job_1',
        { stage: 'pickup', channel: 'sms' },
        { now: NOW, env: ENV },
      ),
    );
    expect(noPhone).toBeInstanceOf(BadRequestException);
    expect(noPhone.getResponse()).toMatchObject({ code: 'OTP_RECIPIENT_UNAVAILABLE' });

    // Provider outage/returned-not-delivered fails closed and leaves job state untouched.
    for (const sendOtp of [
      jest.fn(async () => {
        throw new ServiceUnavailableException({ code: 'PROVIDER_NOT_CONFIGURED' });
      }),
      jest.fn(async () => ({ delivered: false, provider: 'dev-otp', messageId: 'x', devMode: true })),
    ]) {
      const failH = makeHarness(baseJob({ pickupOtpSentAt: offsetSec(NOW, -120) }), { sendOtp });
      const before = clone(failH.jobs.rows[0]);
      const failed = await captureError(() =>
        failH.service.resendHandoverOtp(
          RIDER,
          'job_1',
          { stage: 'pickup', channel: 'sms' },
          { now: NOW, env: ENV },
        ),
      );
      expect(failed).toBeInstanceOf(ServiceUnavailableException);
      expect(failH.jobs.rows[0].pickupOtpHash).toBe(before.pickupOtpHash);
      expect(failH.jobs.rows[0].pickupOtpResendCount).toBe(0);
      expect(failH.jobs.rows[0].pickupOtpSentAt).toEqual(before.pickupOtpSentAt);
    }
  });

  it('checks OTP without consuming for public customer proof verification and keeps attempts/lockout intact', async () => {
    const h = makeHarness(baseJob());
    const job = h.jobs.rows[0];
    const originalHash = job.pickupOtpHash;
    const result = await h.service.verifyWithoutConsume({
      companyId: 'comp_a',
      jobId: 'job_1',
      stage: 'pickup',
      otp: '135791',
      now: NOW,
      env: ENV,
    });
    expect(result).toEqual({ verified: true, consumed: false, verifiedAt: NOW });
    expect(job.pickupOtpHash).toBe(originalHash);
    expect(job.pickupOtpConsumedAt).toBeUndefined();
    expect(h.audits.some((entry) => entry.action === 'delivery.proof.otp_preverified')).toBe(true);

    const wrong = await captureError(() =>
      h.service.verifyWithoutConsume({
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'pickup',
        otp: '000000',
        now: NOW,
        env: { ...ENV, DELIVERY_JOB_OTP_MAX_ATTEMPTS: '2' },
      }),
    );
    expect(wrong).toBeInstanceOf(UnauthorizedException);
    expect(job.pickupOtpAttempts).toBe(1);
    expect(job.pickupOtpHash).toBe(originalHash);
    expect(job.pickupOtpConsumedAt).toBeUndefined();

    // Authoritative rider consume still works once with the same OTP.
    const consumed = await h.service.verifyAndConsume({
      companyId: 'comp_a',
      jobId: 'job_1',
      stage: 'pickup',
      otp: '135791',
      now: NOW,
      env: ENV,
    });
    expect(consumed).toMatchObject({ verified: true, consumed: true });
    expect(job.pickupOtpConsumedAt).toEqual(NOW);

    const replay = await captureError(() =>
      h.service.verifyWithoutConsume({
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'pickup',
        otp: '135791',
        now: NOW,
        env: ENV,
      }),
    );
    expect(replay).toBeInstanceOf(ConflictException);
    expect(replay.getResponse()).toMatchObject({ code: 'PICKUP_OTP_ALREADY_USED' });
  });

  it('never logs raw handover OTPs during delivery, verification or resend', async () => {
    const spies = [
      jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined),
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined),
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined),
      jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined),
    ];
    try {
      const h = makeHarness(baseJob({ pickupOtpSentAt: undefined }));
      await h.service.deliverInitialOtps({
        companyId: 'comp_a',
        jobId: 'job_1',
        job: h.jobs.rows[0],
        pickupOtp: '135791',
        dropOtp: '246802',
        now: NOW,
        env: ENV,
      });
      await captureError(() =>
        h.service.verifyAndConsume({ companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '555555', now: NOW, env: ENV }),
      );
      await h.service.verifyAndConsume({ companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '135791', now: NOW, env: ENV });
      const resendJob = baseJob({
        jobId: 'job_2',
        status: 'in_transit',
        pickupOtpConsumedAt: NOW,
        dropOtpSentAt: offsetSec(NOW, -120),
      });
      const h2 = makeHarness(resendJob);
      await h2.service.resendHandoverOtp(
        RIDER,
        'job_2',
        { stage: 'drop', channel: 'whatsapp' },
        { now: NOW, env: ENV },
      );
      const auditJson = JSON.stringify([...h.audits, ...h2.audits]);
      for (const secretCode of ['135791', '246802', '864209']) {
        expect(auditJson).not.toContain(secretCode);
      }
      expect(auditJson).not.toContain('fixtureCode');
      const jobJson = JSON.stringify([...h.jobs.rows, ...h2.jobs.rows]);
      expect(jobJson).not.toContain('135791');
      expect(jobJson).not.toContain('246802');
      expect(jobJson).not.toContain('864209');
      const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
      expect(logged).not.toContain('135791');
      expect(logged).not.toContain('246802');
      expect(logged).not.toContain('864209');
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
