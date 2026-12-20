import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { RiderBearerGuard } from '../riders/rider-bearer.guard';
import { DeliveryRiderAuthController } from './delivery-rider-auth.controller';
import {
  DELIVERY_RIDER_ACCESS_MAX_TTL_SECONDS,
  DELIVERY_RIDER_ACCESS_MIN_TTL_SECONDS,
  DELIVERY_RIDER_OTP_MAX_MAX_ATTEMPTS,
  DELIVERY_RIDER_OTP_MAX_RESEND_SECONDS,
  DELIVERY_RIDER_OTP_MIN_MAX_ATTEMPTS,
  DELIVERY_RIDER_OTP_MIN_RESEND_SECONDS,
  DELIVERY_RIDER_OTP_MIN_TTL_SECONDS,
  DELIVERY_RIDER_REFRESH_MAX_TTL_DAYS,
  RiderAuthService,
  hashRiderOtp,
  hashRiderRefreshToken,
  resolveRiderAccessTtlSeconds,
  resolveRiderOtpMaxAttempts,
  resolveRiderOtpResendSeconds,
  resolveRiderOtpSecret,
  resolveRiderOtpTtlSeconds,
  resolveRiderRefreshTtlDays,
  verifyRiderOtpHash,
} from './delivery-rider-auth.service';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const JWT_SECRET = 'rider-auth-test-secret';
const ENV = {
  NODE_ENV: 'test',
  DELIVERY_RIDER_OTP_SECRET: 'rider-otp-test-secret',
  JWT_ACCESS_SECRET: JWT_SECRET,
} as NodeJS.ProcessEnv;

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
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    if (Number.isFinite(ms) && /^\d{4}-\d{2}-\d{2}T/.test(value)) return ms;
  }
  return value;
}

function matches(doc: any, filter: any): boolean {
  if (!filter || typeof filter !== 'object') return true;
  for (const [key, condition] of Object.entries(filter)) {
    const actual = doc?.[key];
    if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
      for (const [op, expected] of Object.entries(condition)) {
        const av = comparable(actual);
        const ev = comparable(expected);
        if (op === '$gt' && !(av !== undefined && av !== null && av > ev)) return false;
        if (op === '$gte' && !(av !== undefined && av !== null && av >= ev)) return false;
        if (op === '$lt' && !(av !== undefined && av !== null && av < ev)) return false;
        if (op === '$in' && (!Array.isArray(expected) || !expected.map(comparable).includes(av))) {
          return false;
        }
        if (op === '$exists' && (actual !== undefined) !== Boolean(expected)) return false;
      }
      continue;
    }
    if (condition === null) {
      if (actual !== null && actual !== undefined) return false;
      continue;
    }
    if (comparable(actual) !== comparable(condition)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: any): void {
  for (const [key, value] of Object.entries(update?.$set ?? {})) doc[key] = clone(value);
  for (const key of Object.keys(update?.$unset ?? {})) delete doc[key];
  for (const [key, value] of Object.entries(update?.$inc ?? {})) {
    doc[key] = Number(doc[key] ?? 0) + Number(value);
  }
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
      select: () => query,
    };
    return query;
  }

  findOne(filter: any = {}) {
    const row = this.rows.find((entry) => matches(entry, filter));
    const query: any = {
      lean: async () => (row ? clone(row) : null),
      select: () => query,
    };
    return query;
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

  async findOneAndUpdate(filter: any, update: any, options: any = {}) {
    let row = this.rows.find((entry) => matches(entry, filter));
    if (!row) {
      if (!options.upsert) return null;
      row = { _id: `doc_${++this.seq}`, createdAt: new Date(), updatedAt: new Date() };
      for (const [key, value] of Object.entries(filter ?? {})) {
        if (key.startsWith('$')) continue;
        if (value && typeof value === 'object' && !(value instanceof Date)) continue;
        row[key] = clone(value);
      }
      applyUpdate(row, { $set: update?.$setOnInsert ?? {} });
      applyUpdate(row, update);
      this.rows.push(row);
      return clone(row);
    }
    applyUpdate(row, update);
    return clone(row);
  }
}

function riderRow(overrides: Record<string, any> = {}) {
  return {
    riderId: 'rider_1',
    companyId: 'comp_a',
    phone: '9876543210',
    status: 'active',
    onboardingStatus: 'active',
    kycStatus: 'approved',
    subscriptionStatus: 'none',
    ...overrides,
  };
}

function deviceRow(overrides: Record<string, any> = {}) {
  return {
    companyId: 'comp_a',
    riderId: 'rider_1',
    deviceId: 'pwa-device-1',
    platform: 'pwa',
    status: 'active',
    pushStatus: 'none',
    ...overrides,
  };
}

function makeTenantConnection(companyIds: string[] = ['comp_single']) {
  return {
    db: {
      collection: () => ({
        find: () => ({
          limit: () => ({
            toArray: async () =>
              companyIds.map((companyId) => ({ companyId })),
          }),
        }),
      }),
    },
  } as any;
}

function makeHarness(
  options: {
    riders?: any[];
    devices?: any[];
    tenantIds?: string[];
    sendOtp?: jest.Mock;
    configSecret?: string;
  } = {},
) {
  const riders = new FakeModel(options.riders ?? []);
  const devices = new FakeModel(options.devices ?? []);
  const sendOtp =
    options.sendOtp ??
    jest.fn(async (input: any) => ({
      delivered: true,
      provider: 'dev-otp',
      channel: input.channel,
      messageId: 'dev-otp-msg',
      devMode: true,
      fixtureCode: input.code,
    }));
  const providers: any = {
    otp: {
      name: 'dev-otp',
      live: false,
      devMode: true,
      fixtureCode: () => '123456',
      sendOtp,
    },
  };
  const jwt = new JwtService();
  const config = {
    get: (key: string) => (key === 'app.jwtAccessSecret' ? options.configSecret ?? JWT_SECRET : undefined),
  } as unknown as ConfigService;
  const audit = { write: jest.fn(async () => undefined) };
  const connection =makeTenantConnection(options.tenantIds ?? ['comp_single']);
  const service = new RiderAuthService(
    riders as any,
    devices as any,
    providers,
    jwt,
    config,
    audit as any,
    connection,
  );
  return { riders, devices, sendOtp, providers, jwt, config, audit, connection, service };
}

async function requestAndVerify(
  h: ReturnType<typeof makeHarness>,
  input: {
    phone?: string;
    companyId?: string;
    deviceId?: string;
    requestNow?: Date;
    verifyNow?: Date;
    env?: NodeJS.ProcessEnv;
  } = {},
) {
  const phone = input.phone ?? '9876543210';
  const companyId = input.companyId ?? 'comp_a';
  const deviceId = input.deviceId ?? 'pwa-device-1';
  const env = input.env ?? ENV;
  const requestNow = input.requestNow ?? NOW;
  const requested = await h.service.requestOtp(
    { phone, deviceId, channel: 'sms' },
    { companyId, now: requestNow, env },
  );
  const session = await h.service.verifyOtp(
    { phone, otp: '123456', deviceId, otpRequestId: requested.requestId },
    { companyId, now: input.verifyNow ?? requestNow, env },
  );
  return { requested, session, phone, companyId, deviceId };
}

describe('rider auth OTP request/verify (Chunk 5.1)', () => {
  it('hashes OTP at rest, enforces resend cooldown and never returns/logs the raw OTP', async () => {
    const h = makeHarness({ riders: [riderRow()] });
    const result = await h.service.requestOtp(
      { phone: '9876543210', deviceId: 'pwa-device-1' },
      { companyId: 'comp_a', now: NOW, env: ENV },
    );
    expect(result).toEqual({
      requestId: expect.stringMatching(/^rotp_/),
      expiresAt: new Date(NOW.getTime() + 300_000).toISOString(),
      channel: 'sms',
      resendAfterSec: 60,
    });
    expect(JSON.stringify(result)).not.toContain('123456');
    expect(h.sendOtp).toHaveBeenCalledWith({
      phone: '9876543210',
      code: '123456',
      channel: 'sms',
      purpose: 'rider_login',
    });
    const stored = clone(h.riders.rows[0]);
    expect(stored.authOtpRequestId).toBe(result.requestId);
    expect(stored.authOtpHash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.authOtpHash).not.toContain('123456');
    expect(stored.authOtpHash).toBe(
      hashRiderOtp(
        { companyId: 'comp_a', phone: '9876543210', requestId: result.requestId, otp: '123456' },
        ENV,
      ),
    );
    expect(stored.authOtpExpiresAt).toEqual(new Date(NOW.getTime() + 300_000));
    expect(stored.authOtpAttempts).toBe(0);
    expect(stored.authOtpDeviceId).toBe('pwa-device-1');
    expect(stored.authOtpChannel).toBe('sms');
    expect(JSON.stringify(stored)).not.toContain('123456');
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('123456');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.rider.otp_requested',
        after: expect.objectContaining({ phoneMasked: '98******10', channel: 'sms' }),
      }),
    );

    // Cooldown blocks immediate resend (429) without calling the provider again.
    await expect(
      h.service.requestOtp(
        { phone: '9876543210', deviceId: 'pwa-device-1' },
        { companyId: 'comp_a', now: new Date(NOW.getTime() + 15_000), env: ENV },
      ),
    ).rejects.toMatchObject({
      status: 429,
      response: expect.objectContaining({ code: 'RIDER_OTP_COOLDOWN', retryAfterSec: 45 }),
    });
    expect(h.sendOtp).toHaveBeenCalledTimes(1);

    // After cooldown a fresh request rotates requestId/hash.
    const second = await h.service.requestOtp(
      { phone: '9876543210', deviceId: 'pwa-device-1', channel: 'whatsapp' },
      { companyId: 'comp_a', now: new Date(NOW.getTime() + 61_000), env: ENV },
    );
    expect(second.requestId).not.toBe(result.requestId);
    expect(second.channel).toBe('whatsapp');
    expect(h.riders.rows[0].authOtpHash).not.toBe(stored.authOtpHash);
    expect(h.sendOtp).toHaveBeenCalledTimes(2);
  });

  it('resolves the company from a single existing rider/single tenant or rejects ambiguity', async () => {
    const singleRider = makeHarness({ riders: [riderRow()] });
    const result = await singleRider.service.requestOtp(
      { phone: '9876543210', deviceId: 'pwa-device-1' },
      { now: NOW, env: ENV },
    );
    expect(result.requestId).toMatch(/^rotp_/);
    expect(singleRider.riders.rows).toHaveLength(1);

    const ambiguous = makeHarness({
      riders: [riderRow(), riderRow({ riderId: 'rider_2', companyId: 'comp_b' })],
    });
    await expect(
      ambiguous.service.requestOtp(
        { phone: '9876543210', deviceId: 'pwa-device-1' },
        { now: NOW, env: ENV },
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ code: 'RIDER_COMPANY_REQUIRED' }),
    });
    // Explicit company resolves the ambiguity.
    const resolved = await ambiguous.service.requestOtp(
      { phone: '9876543210', deviceId: 'pwa-device-1' },
      { companyId: 'comp_b', now: NOW, env: ENV },
    );
    expect(resolved.requestId).toMatch(/^rotp_/);
    expect(ambiguous.riders.rows.find((r) => r.riderId === 'rider_2')?.authOtpHash).toBeTruthy();
    expect(ambiguous.riders.rows.find((r) => r.riderId === 'rider_1')?.authOtpHash).toBeUndefined();

    const multiTenant = makeHarness({ tenantIds: ['comp_a', 'comp_b'] });
    await expect(
      multiTenant.service.requestOtp(
        { phone: '9123456780', deviceId: 'pwa-device-1' },
        { now: NOW, env: ENV },
      ),
    ).rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'RIDER_COMPANY_REQUIRED' }) });

    const envDefault = makeHarness({ tenantIds: [] });
    const withDefault = await envDefault.service.requestOtp(
      { phone: '9123456780', deviceId: 'pwa-device-1' },
      { now: NOW, env: { ...ENV, DELIVERY_RIDER_COMPANY_ID: '' } as any },
    ).catch((error) => error);
    expect(withDefault).toBeInstanceOf(BadRequestException);
    const resolvedByConfig = await envDefault.service.requestOtp(
      { phone: '9123456780', deviceId: 'pwa-device-1' },
      { now: NOW, env: { ...ENV, DELIVERY_RIDER_DEFAULT_COMPANY_ID: 'comp_from_env' } as any },
    );
    expect(resolvedByConfig.requestId).toMatch(/^rotp_/);
    expect(envDefault.riders.rows[0].companyId).toBe('comp_from_env');
  });

  it('registers a new rider from a single tenant, issues rider JWT + rotating refresh session and consumes OTP once', async () => {
    const h = makeHarness({ tenantIds: ['comp_single'] });
    const requested = await h.service.requestOtp(
      { phone: '9876543210', deviceId: 'pwa-device-1' },
      { now: NOW, env: ENV },
    );
    expect(h.riders.rows).toHaveLength(1);
    expect(h.riders.rows[0]).toMatchObject({
      companyId: 'comp_single',
      phone: '9876543210',
      status: 'pending_kyc',
      onboardingStatus: 'pending_kyc',
      kycStatus: 'pending',
    });
    const riderId = h.riders.rows[0].riderId as string;
    expect(riderId).toMatch(/^rider_/);

    const verifyAt = new Date(NOW.getTime() + 30_000);
    const session = await h.service.verifyOtp(
      {
        phone: '9876543210',
        otp: '123456',
        deviceId: 'pwa-device-1',
        otpRequestId: requested.requestId,
        deviceInfo: 'Chrome PWA / Android',
      },
      { now: verifyAt, env: ENV },
    );
    expect(session).toMatchObject({
      riderId,
      expiresIn: 900,
      isNewRider: true,
      onboardingStatus: 'pending_kyc',
    });
    expect(session.accessToken.split('.')).toHaveLength(3);
    expect(session.refreshToken).toMatch(/^rrt_/);

    const payload = await h.jwt.verifyAsync(session.accessToken, { secret: JWT_SECRET });
    expect(payload).toMatchObject({
      kind: 'rider',
      role: 'rider',
      type: 'access',
      riderId,
      companyId: 'comp_single',
      deviceId: 'pwa-device-1',
    });
    expect(payload.exp - payload.iat).toBe(900);

    const riderAfter = h.riders.rows[0];
    expect(riderAfter.phoneVerifiedAt).toEqual(verifyAt);
    expect(riderAfter.lastLoginAt).toEqual(verifyAt);
    expect(riderAfter.authOtpHash).toBeUndefined();
    expect(riderAfter.authOtpRequestId).toBeUndefined();
    expect(riderAfter.authOtpConsumedAt).toEqual(verifyAt);
    expect(riderAfter.authLastDeviceId).toBe('pwa-device-1');
    expect(JSON.stringify(riderAfter)).not.toContain('123456');

    expect(h.devices.rows).toHaveLength(1);
    const device = h.devices.rows[0];
    expect(device).toMatchObject({
      companyId: 'comp_single',
      riderId,
      deviceId: 'pwa-device-1',
      status: 'active',
      platform: 'pwa',
      deviceInfo: 'Chrome PWA / Android',
      lastLoginAt: verifyAt,
    });
    expect(device.refreshTokenHash).toBe(hashRiderRefreshToken(session.refreshToken));
    expect(device.refreshTokenHash).not.toBe(session.refreshToken);
    expect(device.refreshTokenExpiresAt).toEqual(
      new Date(verifyAt.getTime() + 30 * 24 * 3600 * 1000),
    );
    expect(JSON.stringify(device)).not.toContain(session.refreshToken);

    // Single-use: replaying the same OTP fails and does not rotate/issue tokens.
    const replay = await h.service
      .verifyOtp(
        {
          phone: '9876543210',
          otp: '123456',
          deviceId: 'pwa-device-1',
          otpRequestId: requested.requestId,
        },
        { now: new Date(verifyAt.getTime() + 1_000), env: ENV },
      )
      .catch((error) => error);
    expect(replay).toBeInstanceOf(BadRequestException);
    expect(replay.getResponse()).toEqual(expect.objectContaining({ code: 'RIDER_OTP_INVALID' }));

    // Re-login after cooldown reports isNewRider false and keeps original verification time.
    const secondRequest = await h.service.requestOtp(
      { phone: '9876543210', deviceId: 'pwa-device-1' },
      { now: new Date(verifyAt.getTime() + 120_000), env: ENV },
    );
    const secondSession = await h.service.verifyOtp(
      {
        phone: '9876543210',
        otp: '123456',
        deviceId: 'pwa-device-1',
        otpRequestId: secondRequest.requestId,
      },
      { now: new Date(verifyAt.getTime() + 130_000), env: ENV },
    );
    expect(secondSession.isNewRider).toBe(false);
    expect(secondSession.riderId).toBe(riderId);
    expect(h.riders.rows[0].phoneVerifiedAt).toEqual(verifyAt);
    expect(h.devices.rows).toHaveLength(1);
  });

  it('enforces OTP expiry, device binding and attempt limits without leaking whether an account exists', async () => {
    const wrongHarness = makeHarness({ riders: [riderRow()] });
    const wrongEnv = { ...ENV, DELIVERY_RIDER_OTP_MAX_ATTEMPTS: '3' } as NodeJS.ProcessEnv;
    const requestedWrong = await wrongHarness.service.requestOtp(
      { phone: '9876543210', deviceId: 'pwa-device-1' },
      { companyId: 'comp_a', now: NOW, env: wrongEnv },
    );
    const first = await wrongHarness.service
      .verifyOtp(
        { phone: '9876543210', otp: '000000', deviceId: 'pwa-device-1' },
        { companyId: 'comp_a', now: NOW, env: wrongEnv },
      )
      .catch((error) => error);
    expect(first).toBeInstanceOf(UnauthorizedException);
    expect(first.getResponse()).toEqual(
      expect.objectContaining({ code: 'RIDER_OTP_INVALID', remainingAttempts: 2 }),
    );
    const second = await wrongHarness.service
      .verifyOtp(
        { phone: '9876543210', otp: '000000', deviceId: 'pwa-device-1' },
        { companyId: 'comp_a', now: NOW, env: wrongEnv },
      )
      .catch((error) => error);
    expect(second.getResponse()).toEqual(
      expect.objectContaining({ code: 'RIDER_OTP_INVALID', remainingAttempts: 1 }),
    );
    const third = await wrongHarness.service
      .verifyOtp(
        { phone: '9876543210', otp: '000000', deviceId: 'pwa-device-1' },
        { companyId: 'comp_a', now: NOW, env: wrongEnv },
      )
      .catch((error) => error);
    expect(third).toBeInstanceOf(HttpException);
    expect(third.getStatus()).toBe(429);
    expect(third.getResponse()).toEqual(
      expect.objectContaining({ code: 'RIDER_OTP_ATTEMPTS_EXCEEDED' }),
    );
    expect(wrongHarness.riders.rows[0].authOtpAttempts).toBe(3);
    expect(wrongHarness.riders.rows[0].authOtpHash).toBeUndefined();
    expect(wrongHarness.riders.rows[0].authOtpRequestId).toBeUndefined();
    // Even the correct code is unusable after the lockout clears the hash.
    await expect(
      wrongHarness.service.verifyOtp(
        {
          phone: '9876543210',
          otp: '123456',
          deviceId: 'pwa-device-1',
          otpRequestId: requestedWrong.requestId,
        },
        { companyId: 'comp_a', now: NOW, env: wrongEnv },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDER_OTP_INVALID' }),
    });

    const expiryHarness = makeHarness({ riders: [riderRow()] });
    await expiryHarness.service.requestOtp(
      { phone: '9876543210', deviceId: 'pwa-device-1' },
      { companyId: 'comp_a', now: NOW, env: ENV },
    );
    await expect(
      expiryHarness.service.verifyOtp(
        { phone: '9876543210', otp: '123456', deviceId: 'pwa-device-1' },
        { companyId: 'comp_a', now: new Date(NOW.getTime() + 301_000), env: ENV },
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ code: 'RIDER_OTP_EXPIRED' }),
    });
    expect(expiryHarness.devices.rows).toHaveLength(0);

    const deviceHarness = makeHarness({ riders: [riderRow()] });
    await deviceHarness.service.requestOtp(
      { phone: '9876543210', deviceId: 'pwa-device-1' },
      { companyId: 'comp_a', now: NOW, env: ENV },
    );
    await expect(
      deviceHarness.service.verifyOtp(
        { phone: '9876543210', otp: '123456', deviceId: 'other-device' },
        { companyId: 'comp_a', now: NOW, env: ENV },
      ),
    ).rejects.toMatchObject({
      status: 401,
      response: expect.objectContaining({ code: 'RIDER_OTP_DEVICE_MISMATCH' }),
    });
    const bound = await deviceHarness.service.verifyOtp(
      { phone: '9876543210', otp: '123456', deviceId: 'pwa-device-1' },
      { companyId: 'comp_a', now: NOW, env: ENV },
    );
    expect(bound.riderId).toBe('rider_1');

    const blockedHarness = makeHarness({ riders: [riderRow({ status: 'blocked' })] });
    await expect(
      blockedHarness.service.requestOtp(
        { phone: '9876543210', deviceId: 'pwa-device-1' },
        { companyId: 'comp_a', now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(blockedHarness.sendOtp).not.toHaveBeenCalled();

    // Unknown phone with explicit company: request creates a pending rider, so
    // verify without a prior request answers the same generic invalid error.
    const unknownHarness = makeHarness();
    await expect(
      unknownHarness.service.verifyOtp(
        { phone: '9123456780', otp: '123456', deviceId: 'pwa-device-1' },
        { companyId: 'comp_a', now: NOW, env: ENV },
      ),
    ).rejects.toMatchObject({
      status: 401,
      response: expect.objectContaining({ code: 'RIDER_OTP_INVALID' }),
    });

    // Provider outage (production fail-closed) leaves no OTP state or rider row.
    const downHarness = makeHarness({
      sendOtp: jest.fn(async () => {
        throw new ServiceUnavailableException({ code: 'PROVIDER_NOT_CONFIGURED', provider: 'otp' });
      }),
    });
    await expect(
      downHarness.service.requestOtp(
        { phone: '9876543210', deviceId: 'pwa-device-1' },
        { companyId: 'comp_a', now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(downHarness.riders.rows).toHaveLength(0);
  });
});

describe('rider refresh rotation, logout and session revocation (Chunk 5.1)', () => {
  it('rotates refresh tokens atomically and rejects old/stolen/expired/mismatched refresh tokens', async () => {
    const h = makeHarness({ riders: [riderRow()] });
    const { session: first } = await requestAndVerify(h, { verifyNow: new Date(NOW.getTime() + 5_000) });

    const refreshAt = new Date(NOW.getTime() + 10_000);
    const second = await h.service.refresh(
      { refreshToken: first.refreshToken, deviceId: 'pwa-device-1' },
      { now: refreshAt, env: ENV },
    );
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(second.accessToken).not.toBe(first.accessToken);
    expect(second).toMatchObject({
      riderId: 'rider_1',
      isNewRider: false,
      onboardingStatus: 'active',
      expiresIn: 900,
    });
    const device = h.devices.rows[0];
    expect(device.refreshTokenHash).toBe(hashRiderRefreshToken(second.refreshToken));
    expect(device.refreshTokenRotatedAt).toEqual(refreshAt);
    expect(device.refreshTokenIssuedAt).toEqual(refreshAt);
    expect(device.lastRefreshAt).toEqual(refreshAt);

    // Old refresh token (stolen/replayed) is rejected and does not rotate again.
    const oldAttempt = await h.service
      .refresh({ refreshToken: first.refreshToken, deviceId: 'pwa-device-1' }, { now: refreshAt, env: ENV })
      .catch((error) => error);
    expect(oldAttempt).toBeInstanceOf(UnauthorizedException);
    expect(oldAttempt.getResponse()).toEqual(
      expect.objectContaining({ code: 'RIDER_REFRESH_INVALID' }),
    );
    expect(h.devices.rows[0].refreshTokenHash).toBe(hashRiderRefreshToken(second.refreshToken));

    // Token bound to a different device id is rejected.
    await expect(
      h.service.refresh({ refreshToken: second.refreshToken, deviceId: 'other-device' }, { now: refreshAt, env: ENV }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // Expired refresh token is rejected.
    h.devices.rows[0].refreshTokenExpiresAt = new Date(refreshAt.getTime() - 1_000);
    const expired = await h.service
      .refresh({ refreshToken: second.refreshToken, deviceId: 'pwa-device-1' }, { now: refreshAt, env: ENV })
      .catch((error) => error);
    expect(expired.getResponse()).toEqual(expect.objectContaining({ code: 'RIDER_REFRESH_EXPIRED' }));

    // Blocked rider cannot refresh and the device session is revoked.
    h.devices.rows[0].refreshTokenExpiresAt = new Date(refreshAt.getTime() + 3600_000);
    h.riders.rows[0].status = 'blocked';
    const blocked = await h.service
      .refresh({ refreshToken: second.refreshToken, deviceId: 'pwa-device-1' }, { now: refreshAt, env: ENV })
      .catch((error) => error);
    expect(blocked).toBeInstanceOf(ForbiddenException);
    expect(h.devices.rows[0]).toMatchObject({
      status: 'revoked',
      revocationReason: 'rider_blocked',
    });
    expect(h.devices.rows[0].refreshTokenHash).toBeUndefined();
  });

  it('logs out current device or all devices, clearing refresh/push tokens idempotently', async () => {
    const h = makeHarness({ riders: [riderRow()] });
    const first = await requestAndVerify(h, {
      deviceId: 'pwa-device-1',
      requestNow: NOW,
      verifyNow: new Date(NOW.getTime() + 1_000),
    });
    // Register a second device after cooldown.
    const secondRequest = await h.service.requestOtp(
      { phone: '9876543210', deviceId: 'pwa-device-2' },
      { companyId: 'comp_a', now: new Date(NOW.getTime() + 120_000), env: ENV },
    );
    const secondSession = await h.service.verifyOtp(
      {
        phone: '9876543210',
        otp: '123456',
        deviceId: 'pwa-device-2',
        otpRequestId: secondRequest.requestId,
      },
      { companyId: 'comp_a', now: new Date(NOW.getTime() + 121_000), env: ENV },
    );
    expect(h.devices.rows.filter((row) => row.status === 'active')).toHaveLength(2);
    // Simulate a stored push token on device 1.
    h.devices.rows.find((row) => row.deviceId === 'pwa-device-1')!.pushSubscription =
      'https://push.example/sub-1';

    const payload1 = await h.jwt.verifyAsync(first.session.accessToken, { secret: JWT_SECRET });
    const ack = await h.service.logout(
      {
        companyId: payload1.companyId,
        riderId: payload1.riderId,
        deviceId: payload1.deviceId,
      },
      { refreshToken: first.session.refreshToken },
      { now: new Date(NOW.getTime() + 130_000), env: ENV },
    );
    expect(ack).toEqual({
      ok: true,
      id: 'pwa-device-1',
      status: 'revoked',
      message: 'Logged out current device',
    });
    const device1 = h.devices.rows.find((row) => row.deviceId === 'pwa-device-1')!;
    expect(device1).toMatchObject({
      status: 'revoked',
      revocationReason: 'logout_device',
      pushStatus: 'none',
    });
    expect(device1.refreshTokenHash).toBeUndefined();
    expect(device1.pushSubscription).toBeUndefined();
    const device2 = h.devices.rows.find((row) => row.deviceId === 'pwa-device-2')!;
    expect(device2.status).toBe('active');
    // Logging out an already-revoked device is idempotent.
    const again = await h.service.logout(
      { companyId: 'comp_a', riderId: 'rider_1', deviceId: 'pwa-device-1' },
      {},
      { now: new Date(NOW.getTime() + 131_000), env: ENV },
    );
    expect(again.ok).toBe(true);
    // Revoked refresh token can no longer refresh.
    await expect(
      h.service.refresh(
        { refreshToken: first.session.refreshToken, deviceId: 'pwa-device-1' },
        { now: new Date(NOW.getTime() + 132_000), env: ENV },
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // Logout all devices revokes the remaining session too.
    const payload2 = await h.jwt.verifyAsync(secondSession.accessToken, { secret: JWT_SECRET });
    const all = await h.service.logout(
      {
        companyId: payload2.companyId,
        riderId: payload2.riderId,
        deviceId: payload2.deviceId,
      },
      { allDevices: true },
      { now: new Date(NOW.getTime() + 140_000), env: ENV },
    );
    expect(all).toEqual({
      ok: true,
      status: 'revoked',
      message: 'Logged out from all devices',
    });
    expect(h.devices.rows.every((row) => row.status === 'revoked')).toBe(true);
    expect(h.devices.rows.every((row) => row.refreshTokenHash === undefined)).toBe(true);
    await expect(
      h.service.refresh(
        { refreshToken: secondSession.refreshToken, deviceId: 'pwa-device-2' },
        { now: new Date(NOW.getTime() + 141_000), env: ENV },
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // Without refreshToken or deviceId in the principal, logout asks for a binding.
    await expect(
      h.service.logout({ companyId: 'comp_a', riderId: 'rider_1' }, {}, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ code: 'RIDER_LOGOUT_DEVICE_REQUIRED' }),
    });
  });
});

describe('rider auth namespace isolation + config clamps (Chunk 5.1)', () => {
  it('accepts only rider bearer tokens on rider routes, rejects staff tokens/cookies, and rejects rider tokens on staff guard', async () => {
    const h = makeHarness({ riders: [riderRow()] });
    const { session } = await requestAndVerify(h);
    const guard = new RiderBearerGuard(h.jwt, h.config);

    const ctx = (req: any) => ({
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => undefined,
      getClass: () => undefined,
    });
    const riderReq: any = { headers: { authorization: `Bearer ${session.accessToken}` } };
    await expect(guard.canActivate(ctx(riderReq) as any)).resolves.toBe(true);
    expect(riderReq.deliveryRider).toMatchObject({
      riderId: 'rider_1',
      companyId: 'comp_a',
      deviceId: 'pwa-device-1',
    });

    const staffToken = await h.jwt.signAsync(
      { sub: 'user_1', role: 'staff', companyId: 'comp_a' },
      { secret: JWT_SECRET, expiresIn: 900 },
    );
    const staffReq: any = { headers: { authorization: `Bearer ${staffToken}` } };
    await expect(guard.canActivate(ctx(staffReq) as any)).rejects.toBeInstanceOf(ForbiddenException);

    const cookieOnlyReq: any = { headers: { cookie: `wh_access=${session.accessToken}` } };
    await expect(guard.canActivate(ctx(cookieOnlyReq) as any)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    const tamperedReq: any = {
      headers: { authorization: `Bearer ${session.accessToken.slice(0, -2)}xx` },
    };
    await expect(guard.canActivate(ctx(tamperedReq) as any)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    // Staff JwtAuthGuard must reject rider-namespace tokens before user lookup.
    const userModel = { findById: jest.fn() };
    const staffGuard = new JwtAuthGuard(
      { getAllAndOverride: () => false } as any,
      h.jwt,
      h.config,
      userModel as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const staffRouteReq: any = {
      method: 'GET',
      headers: { authorization: `Bearer ${session.accessToken}` },
    };
    await expect(staffGuard.canActivate(ctx(staffRouteReq) as any)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(userModel.findById).not.toHaveBeenCalled();
  });

  it('wires controller routes/interceptors/guards and clamps auth env config with production secret fail-closed', () => {
    const proto = DeliveryRiderAuthController.prototype;
    expect(Reflect.getMetadata(PATH_METADATA, proto.requestOtp)).toBe('otp/request');
    expect(Reflect.getMetadata(PATH_METADATA, proto.verifyOtp)).toBe('otp/verify');
    expect(Reflect.getMetadata(PATH_METADATA, proto.refresh)).toBe('refresh');
    expect(Reflect.getMetadata(PATH_METADATA, proto.logout)).toBe('logout');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.requestOtp)).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.verifyOtp)).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.refresh)).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.logout)).toBe(200);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.verifyOtp) ?? []).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.requestOtp) ?? []).not.toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, proto.logout) ?? []).toContain(RiderBearerGuard);

    expect(resolveRiderOtpTtlSeconds({})).toBe(300);
    expect(resolveRiderOtpTtlSeconds({ DELIVERY_RIDER_OTP_TTL_SEC: '1' })).toBe(
      DELIVERY_RIDER_OTP_MIN_TTL_SECONDS,
    );
    expect(resolveRiderOtpTtlSeconds({ DELIVERY_RIDER_OTP_TTL_SEC: '9999' })).toBe(900);
    expect(resolveRiderOtpResendSeconds({})).toBe(60);
    expect(resolveRiderOtpResendSeconds({ DELIVERY_RIDER_OTP_RESEND_SEC: '1' })).toBe(
      DELIVERY_RIDER_OTP_MIN_RESEND_SECONDS,
    );
    expect(resolveRiderOtpResendSeconds({ DELIVERY_RIDER_OTP_RESEND_SEC: '9999' })).toBe(
      DELIVERY_RIDER_OTP_MAX_RESEND_SECONDS,
    );
    expect(resolveRiderOtpMaxAttempts({})).toBe(5);
    expect(resolveRiderOtpMaxAttempts({ DELIVERY_RIDER_OTP_MAX_ATTEMPTS: '0' })).toBe(
      DELIVERY_RIDER_OTP_MIN_MAX_ATTEMPTS,
    );
    expect(resolveRiderOtpMaxAttempts({ DELIVERY_RIDER_OTP_MAX_ATTEMPTS: '99' })).toBe(
      DELIVERY_RIDER_OTP_MAX_MAX_ATTEMPTS,
    );
    expect(resolveRiderRefreshTtlDays({})).toBe(30);
    expect(resolveRiderRefreshTtlDays({ DELIVERY_RIDER_REFRESH_TTL_DAYS: '0' })).toBe(1);
    expect(resolveRiderRefreshTtlDays({ DELIVERY_RIDER_REFRESH_TTL_DAYS: '999' })).toBe(
      DELIVERY_RIDER_REFRESH_MAX_TTL_DAYS,
    );
    expect(resolveRiderAccessTtlSeconds({})).toBe(900);
    expect(resolveRiderAccessTtlSeconds({ DELIVERY_RIDER_ACCESS_TTL_SECONDS: '1' })).toBe(
      DELIVERY_RIDER_ACCESS_MIN_TTL_SECONDS,
    );
    expect(resolveRiderAccessTtlSeconds({ DELIVERY_RIDER_ACCESS_TTL_SECONDS: '99999' })).toBe(
      DELIVERY_RIDER_ACCESS_MAX_TTL_SECONDS,
    );

    expect(resolveRiderOtpSecret({ NODE_ENV: 'test' })).toBe('dev-delivery-rider-otp-secret');
    expect(resolveRiderOtpSecret({ NODE_ENV: 'production', JWT_ACCESS_SECRET: 'j' })).toBe('j');
    expect(() => resolveRiderOtpSecret({ NODE_ENV: 'production' })).toThrow(
      ServiceUnavailableException,
    );
    const requestId = 'rotp_hash_check';
    const hash = hashRiderOtp(
      { companyId: 'comp_a', phone: '9876543210', requestId, otp: '123456' },
      ENV,
    );
    expect(
      verifyRiderOtpHash(
        { companyId: 'comp_a', phone: '9876543210', requestId, otp: '123456' },
        hash,
        ENV,
      ),
    ).toBe(true);
    expect(
      verifyRiderOtpHash(
        { companyId: 'comp_a', phone: '9876543210', requestId, otp: '654321' },
        hash,
        ENV,
      ),
    ).toBe(false);
    expect(
      verifyRiderOtpHash(
        { companyId: 'comp_a', phone: '9876543210', requestId, otp: '123456' },
        'not-hex',
        ENV,
      ),
    ).toBe(false);
  });
});
