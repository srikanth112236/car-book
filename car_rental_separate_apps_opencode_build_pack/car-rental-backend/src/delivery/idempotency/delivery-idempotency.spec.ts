import 'reflect-metadata';
import { BadRequestException, ConflictException, HttpException } from '@nestjs/common';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { defer, from, lastValueFrom } from 'rxjs';
import { DeliveryIdempotencyService, DELIVERY_IDEMPOTENCY_DEFAULT_TTL_SECONDS, DELIVERY_IDEMPOTENCY_MAX_TTL_SECONDS, DELIVERY_IDEMPOTENCY_MIN_TTL_SECONDS, buildDeliveryRequestScope, hashDeliveryRequestPayload, normalizeDeliveryIdempotencyKey, resolveIdempotencyLeaseSeconds, resolveIdempotencyTtlSeconds, resolveIdempotencyWaitMs, stableStringify } from './delivery-idempotency.service';
import { DELIVERY_IDEMPOTENCY_REPLAYED_HEADER, DeliveryIdempotencyInterceptor } from './delivery-idempotency.interceptor';
import { DeliveryIdempotencyRecordSchema } from './schemas/delivery-idempotency-record.schema';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';
import { DeliveryAdminController } from '../admin/delivery-admin.controller';

function matches(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    const actual = doc[key];
    if (expected instanceof Date) {
      if (!(actual instanceof Date) || actual.getTime() !== expected.getTime()) return false;
      continue;
    }
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      if ('$lte' in expected) {
        const a = actual instanceof Date ? actual.getTime() : new Date(actual).getTime();
        const b = expected.$lte instanceof Date ? expected.$lte.getTime() : Number(expected.$lte);
        if (!(a <= b)) return false;
      }
      if ('$exists' in expected) {
        const exists = actual !== undefined;
        if (Boolean(expected.$exists) !== exists) return false;
      }
      continue;
    }
    if (actual !== expected) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: any) {
  for (const [key, value] of Object.entries(update.$set ?? {})) doc[key] = value;
  for (const key of Object.keys(update.$unset ?? {})) delete doc[key];
}

/** In-memory stand-in for the Mongoose model with unique keyHash enforcement. */
class FakeIdemModel {
  docs: any[] = [];
  private seq = 0;

  async create(input: any) {
    if (this.docs.some((doc) => doc.keyHash === input.keyHash)) {
      const err: any = new Error('E11000 duplicate key error collection: deliveryidempotencykeys index: ux_deliveryidempotencykeys_key_hash');
      err.code = 11000;
      throw err;
    }
    const now = new Date();
    const doc = {
      _id: `idem_${++this.seq}`,
      createdAt: now,
      updatedAt: now,
      ...input,
    };
    this.docs.push(doc);
    return { ...doc };
  }

  findOne(filter: Record<string, any>) {
    const doc = this.docs.find((row) => matches(row, filter));
    return {
      lean: async () => (doc ? { ...doc } : null),
    };
  }

  async findOneAndUpdate(filter: Record<string, any>, update: any) {
    const doc = this.docs.find((row) => matches(row, filter));
    if (!doc) return null;
    applyUpdate(doc, update);
    return { ...doc };
  }

  async updateOne(filter: Record<string, any>, update: any) {
    const doc = this.docs.find((row) => matches(row, filter));
    if (!doc) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(doc, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }

  async deleteOne(filter: Record<string, any>) {
    const index = this.docs.findIndex((row) => matches(row, filter));
    if (index < 0) return { deletedCount: 0 };
    this.docs.splice(index, 1);
    return { deletedCount: 1 };
  }

  async deleteMany(filter: Record<string, any>) {
    const before = this.docs.length;
    this.docs = this.docs.filter((row) => !matches(row, filter));
    return { deletedCount: before - this.docs.length };
  }
}

function makeService() {
  const model = new FakeIdemModel();
  const service = new DeliveryIdempotencyService(model as any);
  return { model, service };
}

function makeRes(statusCode = 201) {
  return {
    statusCode,
    headers: {} as Record<string, string>,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    setHeader(key: string, value: string) {
      this.headers[key.toLowerCase()] = String(value);
      return this;
    },
    getHeader(key: string) {
      return this.headers[key.toLowerCase()];
    },
  };
}

function makeCtx(req: any, res: any): any {
  return {
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => res,
    }),
  };
}

function makeHandler(fn: () => any) {
  return {
    handle: () => defer(() => from(Promise.resolve().then(fn))),
  } as any;
}

function makeReq(overrides: Record<string, any> = {}) {
  const headers = overrides.headers ?? { 'idempotency-key': 'idem-key-0001' };
  return {
    method: 'POST',
    originalUrl: '/api/v1/admin/delivery/zones',
    headers,
    body: { name: 'Bengaluru Central', pincode: '560001' },
    query: {},
    user: { sub: 'user_1', companyId: 'comp_a' },
    ...overrides,
    ...(overrides.headers ? { headers: overrides.headers } : { headers }),
  };
}

async function intercept(interceptor: DeliveryIdempotencyInterceptor, req: any, res: any, fn: () => any) {
  return lastValueFrom(interceptor.intercept(makeCtx(req, res), makeHandler(fn)));
}

describe('delivery idempotency primitives and config (Chunk 2.6)', () => {
  it('validates Idempotency-Key format and resolves env TTL/lease/wait with clamps', () => {
    expect(normalizeDeliveryIdempotencyKey('  idem-key-0001  ')).toBe('idem-key-0001');
    expect(normalizeDeliveryIdempotencyKey('A'.repeat(128))).toHaveLength(128);
    for (const bad of [undefined, null, '', 'short', 'bad key with spaces', 'A'.repeat(129), 'bad/key']) {
      expect(() => normalizeDeliveryIdempotencyKey(bad as any)).toThrow(BadRequestException);
    }
    expect(DELIVERY_IDEMPOTENCY_DEFAULT_TTL_SECONDS).toBe(24 * 3600);
    expect(resolveIdempotencyTtlSeconds({})).toBe(86400);
    expect(resolveIdempotencyTtlSeconds({ DELIVERY_IDEMPOTENCY_TTL_SECONDS: '120' })).toBe(120);
    expect(resolveIdempotencyTtlSeconds({ DELIVERY_IDEMPOTENCY_TTL_SECONDS: '1' })).toBe(DELIVERY_IDEMPOTENCY_MIN_TTL_SECONDS);
    expect(resolveIdempotencyTtlSeconds({ DELIVERY_IDEMPOTENCY_TTL_SECONDS: '99999999' })).toBe(DELIVERY_IDEMPOTENCY_MAX_TTL_SECONDS);
    expect(resolveIdempotencyTtlSeconds({ DELIVERY_IDEMPOTENCY_TTL_SECONDS: 'abc' })).toBe(86400);

    expect(resolveIdempotencyLeaseSeconds({})).toBe(60);
    expect(resolveIdempotencyLeaseSeconds({ DELIVERY_IDEMPOTENCY_LEASE_SECONDS: '1' })).toBe(5);
    expect(resolveIdempotencyLeaseSeconds({ DELIVERY_IDEMPOTENCY_LEASE_SECONDS: '9999' })).toBe(600);

    expect(resolveIdempotencyWaitMs({})).toBe(3000);
    expect(resolveIdempotencyWaitMs({ DELIVERY_IDEMPOTENCY_WAIT_MS: '-5' })).toBe(0);
    expect(resolveIdempotencyWaitMs({ DELIVERY_IDEMPOTENCY_WAIT_MS: '99999' })).toBe(10000);
  });

  it('hashes requests deterministically regardless of key order and scopes by method/path/tenant/actor', () => {
    const a = hashDeliveryRequestPayload({ query: { page: '1' }, body: { b: 1, a: { z: true, y: [1, 2, undefined] } } });
    const b = hashDeliveryRequestPayload({ body: { a: { y: [1, 2, null], z: true }, b: 1 }, query: { page: '1' } });
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(hashDeliveryRequestPayload({ a: 1 })).not.toBe(hashDeliveryRequestPayload({ a: 2 }));
    expect(stableStringify({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(stableStringify(new Date('2026-12-19T00:00:00.000Z'))).toBe('"2026-12-19T00:00:00.000Z"');

    const base = buildDeliveryRequestScope({ method: 'post', path: '/api/v1/admin/delivery/zones/?x=1', companyId: 'comp_a', actorId: 'user_1' });
    expect(base).toBe('POST /api/v1/admin/delivery/zones|company:comp_a|actor:user_1');
    expect(buildDeliveryRequestScope({ method: 'POST', path: '/api/v1/admin/delivery/zones', companyId: 'comp_b', actorId: 'user_1' })).not.toBe(base);
    expect(buildDeliveryRequestScope({ method: 'POST', path: '/api/v1/admin/delivery/zones' })).toBe('POST /api/v1/admin/delivery/zones');
  });
});

describe('DeliveryIdempotencyService storage, replay, TTL and concurrency (Chunk 2.6)', () => {
  it('reserves with hash-only storage, completes, and replays the same response without storing raw keys', async () => {
    const { model, service } = makeService();
    const t0 = new Date('2026-12-19T10:00:00.000Z');
    const scope = 'POST /api/v1/public/marketplace/delivery/book|company:comp_a';
    const first = await service.begin({
      scope,
      key: 'idem-key-0001',
      requestHash: 'req-hash-1',
      method: 'POST',
      path: '/api/v1/public/marketplace/delivery/book',
      companyId: 'comp_a',
      ttlSeconds: 120,
      leaseSeconds: 10,
      now: t0,
    });
    expect(first).toMatchObject({ owner: true, replayed: false, keyHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(first.leaseToken).toBeTruthy();
    expect(model.docs).toHaveLength(1);
    expect(model.docs[0]).toMatchObject({
      keyHash: first.keyHash,
      scope,
      requestHash: 'req-hash-1',
      status: 'in_progress',
      isError: false,
      expiresAt: new Date(t0.getTime() + 120_000),
      leaseExpiresAt: new Date(t0.getTime() + 10_000),
    });
    expect(JSON.stringify(model.docs[0])).not.toContain('idem-key-0001');

    // Wrong lease token cannot complete or delete the reservation.
    await expect(
      service.complete({ keyHash: first.keyHash, leaseToken: 'wrong-token', statusCode: 201, body: { jobId: 'job_1' } }),
    ).resolves.toBe(false);
    await expect(service.release({ keyHash: first.keyHash, leaseToken: 'wrong-token' })).resolves.toBe(false);
    expect(model.docs[0].status).toBe('in_progress');

    await expect(
      service.complete({
        keyHash: first.keyHash,
        leaseToken: first.leaseToken!,
        statusCode: 201,
        body: { jobId: 'job_1', quoteId: 'dq_1', total: 139.24 },
      }),
    ).resolves.toBe(true);
    expect(model.docs[0]).toMatchObject({
      status: 'completed',
      statusCode: 201,
      isError: false,
      responseBody: { jobId: 'job_1', quoteId: 'dq_1', total: 139.24 },
    });
    expect(model.docs[0].leaseToken).toBeUndefined();
    expect(model.docs[0].completedAt).toBeInstanceOf(Date);
    expect(JSON.stringify(model.docs[0])).not.toContain('idem-key-0001');

    const replay = await service.begin({
      scope,
      key: 'idem-key-0001',
      requestHash: 'req-hash-1',
      method: 'POST',
      path: '/api/v1/public/marketplace/delivery/book',
      companyId: 'comp_a',
      now: new Date(t0.getTime() + 30_000),
    });
    expect(replay).toMatchObject({
      owner: false,
      replayed: true,
      keyHash: first.keyHash,
      statusCode: 201,
      isError: false,
      body: { jobId: 'job_1', quoteId: 'dq_1', total: 139.24 },
    });
    expect(model.docs).toHaveLength(1);

    // Same key with a different payload is rejected (409 IDEMPOTENCY_KEY_REUSED).
    await expect(
      service.begin({
        scope,
        key: 'idem-key-0001',
        requestHash: 'req-hash-DIFFERENT',
        method: 'POST',
        path: '/x',
        now: new Date(t0.getTime() + 30_000),
      }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'IDEMPOTENCY_KEY_REUSED' }) });

    // Same key on another route/tenant gets its own scope reservation.
    const other = await service.begin({
      scope: 'POST /api/v1/admin/delivery/zones|company:comp_b',
      key: 'idem-key-0001',
      requestHash: 'req-hash-1',
      now: new Date(t0.getTime() + 30_000),
    });
    expect(other).toMatchObject({ owner: true, replayed: false });
    expect(other.keyHash).not.toBe(first.keyHash);
    expect(model.docs).toHaveLength(2);
  });

  it('replays deterministic 4xx errors and releases reservations on retryable failure', async () => {
    const { model, service } = makeService();
    const scope = 'POST /api/v1/public/marketplace/delivery/book';
    const first = await service.begin({ scope, key: 'idem-key-0002', requestHash: 'h-400' });
    await expect(
      service.complete({
        keyHash: first.keyHash,
        leaseToken: first.leaseToken!,
        statusCode: 422,
        body: { code: 'NOT_SERVICEABLE', reasonCode: 'OUTSIDE_SERVICE_RADIUS' },
        isError: true,
      }),
    ).resolves.toBe(true);
    const replay = await service.begin({ scope, key: 'idem-key-0002', requestHash: 'h-400' });
    expect(replay).toMatchObject({
      owner: false,
      replayed: true,
      statusCode: 422,
      isError: true,
      body: { code: 'NOT_SERVICEABLE', reasonCode: 'OUTSIDE_SERVICE_RADIUS' },
    });

    const retryable = await service.begin({ scope, key: 'idem-key-0003', requestHash: 'h-500' });
    await expect(service.release({ keyHash: retryable.keyHash, leaseToken: retryable.leaseToken! })).resolves.toBe(true);
    expect(model.docs.find((d) => d.keyHash === retryable.keyHash)).toBeUndefined();
    const retried = await service.begin({ scope, key: 'idem-key-0003', requestHash: 'h-500' });
    expect(retried.owner).toBe(true);
    expect(retried.leaseToken).not.toBe(retryable.leaseToken);
  });

  it('handles TTL expiry, stale lease takeover, active in-progress 409 and pruneExpired', async () => {
    const { model, service } = makeService();
    const scope = 'POST /api/v1/public/marketplace/delivery/book';
    const t0 = new Date('2026-12-19T10:00:00.000Z');

    // Active lease -> in-progress conflict when wait budget is zero.
    const active = await service.begin({
      scope,
      key: 'idem-key-0004',
      requestHash: 'h-active',
      ttlSeconds: 60,
      leaseSeconds: 10,
      now: t0,
      waitMs: 0,
    });
    await expect(
      service.begin({ scope, key: 'idem-key-0004', requestHash: 'h-active', waitMs: 0, now: t0 }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'IDEMPOTENCY_IN_PROGRESS' }) });

    // Stale lease (before TTL expiry) is taken over atomically; old owner can no longer complete.
    const takeover = await service.begin({
      scope,
      key: 'idem-key-0004',
      requestHash: 'h-active',
      ttlSeconds: 60,
      leaseSeconds: 10,
      now: new Date(t0.getTime() + 15_000),
      waitMs: 0,
    });
    expect(takeover.owner).toBe(true);
    expect(takeover.leaseToken).not.toBe(active.leaseToken);
    await expect(
      service.complete({ keyHash: active.keyHash, leaseToken: active.leaseToken!, statusCode: 201, body: { stale: true } }),
    ).resolves.toBe(false);
    await expect(
      service.complete({ keyHash: takeover.keyHash, leaseToken: takeover.leaseToken!, statusCode: 201, body: { fresh: true } }),
    ).resolves.toBe(true);

    // Expired TTL row is replaced even if it was completed.
    const expired = await service.begin({
      scope,
      key: 'idem-key-0005',
      requestHash: 'h-exp',
      ttlSeconds: 60,
      leaseSeconds: 10,
      now: t0,
      waitMs: 0,
    });
    await service.complete({ keyHash: expired.keyHash, leaseToken: expired.leaseToken!, statusCode: 201, body: { n: 1 } });
    const afterTtl = await service.begin({
      scope,
      key: 'idem-key-0005',
      requestHash: 'h-exp',
      ttlSeconds: 60,
      leaseSeconds: 10,
      now: new Date(t0.getTime() + 61_000),
      waitMs: 0,
    });
    expect(afterTtl).toMatchObject({ owner: true, replayed: false });
    const inserted = model.docs.find((d) => d.keyHash === afterTtl.keyHash)!;
    expect(inserted.expiresAt.getTime()).toBeGreaterThanOrEqual(t0.getTime() + 121_000);
    expect(inserted.expiresAt.getTime()).toBeLessThan(t0.getTime() + 122_000);

    // pruneExpired removes only past-expiry rows.
    const count = await service.pruneExpired(new Date(t0.getTime() + 125_000));
    expect(count).toBe(2);
    expect(model.docs).toHaveLength(0);
  });

  it('keeps only schema/index parity with manifest and TTL index config (Chunk 2.6)', () => {
    const specs = buildDeliveryCollectionSpecs({});
    const expected = specs.find((spec) => spec.name === 'deliveryidempotencykeys')!;
    expect(expected).toBeTruthy();
    expect(DeliveryIdempotencyRecordSchema.get('collection')).toBe('deliveryidempotencykeys');
    const actual = new Map<string, any>();
    for (const [key, opts] of DeliveryIdempotencyRecordSchema.indexes()) {
      if (opts?.name) actual.set(opts.name, { key, unique: Boolean(opts.unique), expireAfterSeconds: opts.expireAfterSeconds });
    }
    for (const index of expected.indexes) {
      expect(actual.get(index.name)).toEqual({
        key: index.key,
        unique: Boolean(index.unique),
        expireAfterSeconds: index.expireAfterSeconds,
      });
    }
    const ttl = expected.indexes.find((index) => index.name === 'ttl_deliveryidempotencykeys_expires_at')!;
    expect(ttl).toMatchObject({ key: { expiresAt: 1 }, expireAfterSeconds: 0 });
  });
});

describe('DeliveryIdempotencyInterceptor end-to-end replay/conflict (Chunk 2.6)', () => {
  it('replays duplicate POSTs without re-running the handler and marks Idempotency-Replayed', async () => {
    const { model, service } = makeService();
    const interceptor = new DeliveryIdempotencyInterceptor(service);
    const handler = jest.fn(async () => ({ zoneId: 'zone_1' }));

    const res1 = makeRes(201);
    const body1 = await intercept(interceptor, makeReq(), res1, handler);
    expect(body1).toEqual({ zoneId: 'zone_1' });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(res1.headers[DELIVERY_IDEMPOTENCY_REPLAYED_HEADER.toLowerCase()]).toBe('false');
    expect(res1.statusCode).toBe(201);

    const res2 = makeRes(500); // whatever default; interceptor should restore stored 201
    const body2 = await intercept(interceptor, makeReq(), res2, handler);
    expect(body2).toEqual({ zoneId: 'zone_1' });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(res2.headers[DELIVERY_IDEMPOTENCY_REPLAYED_HEADER.toLowerCase()]).toBe('true');
    expect(res2.statusCode).toBe(201);
    expect(model.docs).toHaveLength(1);

    // Same key + different body -> 409, handler not called again.
    await expect(
      intercept(interceptor, makeReq({ body: { name: 'Different zone' } }), makeRes(201), handler),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'IDEMPOTENCY_KEY_REUSED' }) });
    // Same key + different query string -> 409.
    await expect(
      intercept(interceptor, makeReq({ query: { dryRun: 'true' } }), makeRes(201), handler),
    ).rejects.toMatchObject({ status: 409 });
    expect(handler).toHaveBeenCalledTimes(1);

    // Different route or tenant scope is an independent reservation.
    const res3 = makeRes(201);
    await intercept(interceptor, makeReq({ originalUrl: '/api/v1/admin/delivery/slots' }), res3, handler);
    const res4 = makeRes(201);
    await intercept(
      interceptor,
      makeReq({ user: { sub: 'user_2', companyId: 'comp_b' } }),
      res4,
      handler,
    );
    expect(handler).toHaveBeenCalledTimes(3);
    expect(model.docs).toHaveLength(3);
  });

  it('rejects missing/invalid Idempotency-Key and caches 4xx but releases 5xx errors', async () => {
    const { model, service } = makeService();
    const interceptor = new DeliveryIdempotencyInterceptor(service);

    const neverCalled = jest.fn(async () => ({ ok: true }));
    for (const headers of [{}, { 'idempotency-key': 'short' }, { 'idempotency-key': 'bad key with spaces' }]) {
      await expect(intercept(interceptor, makeReq({ headers }), makeRes(201), neverCalled)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    expect(neverCalled).not.toHaveBeenCalled();
    expect(model.docs).toHaveLength(0);

    const badHandler = jest.fn(async () => {
      throw new BadRequestException('parcel weight must be positive');
    });
    await expect(
      intercept(interceptor, makeReq({ headers: { 'idempotency-key': 'idem-key-0010' } }), makeRes(201), badHandler),
    ).rejects.toMatchObject({ status: 400 });
    expect(badHandler).toHaveBeenCalledTimes(1);
    expect(model.docs[0]).toMatchObject({ status: 'completed', statusCode: 400, isError: true });
    // Replay returns the same 4xx without invoking the handler.
    const replayErr = await intercept(
      interceptor,
      makeReq({ headers: { 'idempotency-key': 'idem-key-0010' } }),
      makeRes(201),
      badHandler,
    ).catch((e) => e);
    expect(replayErr).toBeInstanceOf(HttpException);
    expect((replayErr as HttpException).getStatus()).toBe(400);
    expect((replayErr as HttpException).getResponse()).toEqual(
      expect.objectContaining({ message: 'parcel weight must be positive' }),
    );
    expect(badHandler).toHaveBeenCalledTimes(1);

    let attempts = 0;
    const flakyHandler = jest.fn(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('temporary db outage');
      return { booked: true };
    });
    const req5xx = makeReq({ headers: { 'idempotency-key': 'idem-key-0011' } });
    await expect(intercept(interceptor, req5xx, makeRes(201), flakyHandler)).rejects.toThrow('temporary db outage');
    expect(model.docs.find((d) => d.status === 'in_progress')).toBeUndefined();
    const retryBody = await intercept(interceptor, req5xx, makeRes(201), flakyHandler);
    expect(retryBody).toEqual({ booked: true });
    expect(flakyHandler).toHaveBeenCalledTimes(2);
  });

  it('concurrent duplicate POSTs create exactly one job and both callers receive the same response', async () => {
    const { model, service } = makeService();
    const interceptor = new DeliveryIdempotencyInterceptor(service);
    let creates = 0;
    const handler = jest.fn(async () => {
      creates += 1;
      await new Promise((resolve) => setTimeout(resolve, 60));
      return { jobId: 'job_1', jobNumber: 'DEL-20261219-ABC12', quoteId: 'dq_1', total: 139.24 };
    });

    const resA = makeRes(201);
    const resB = makeRes(201);
    const [a, b] = await Promise.all([
      intercept(interceptor, makeReq({ headers: { 'idempotency-key': 'idem-key-0020' } }), resA, handler),
      intercept(interceptor, makeReq({ headers: { 'idempotency-key': 'idem-key-0020' } }), resB, handler),
    ]);
    expect(creates).toBe(1);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ jobId: 'job_1', jobNumber: 'DEL-20261219-ABC12', quoteId: 'dq_1', total: 139.24 });
    expect(b).toEqual(a);
    expect(resA.statusCode).toBe(201);
    expect(resB.statusCode).toBe(201);
    const replayedFlags = [
      resA.headers[DELIVERY_IDEMPOTENCY_REPLAYED_HEADER.toLowerCase()],
      resB.headers[DELIVERY_IDEMPOTENCY_REPLAYED_HEADER.toLowerCase()],
    ].sort();
    expect(replayedFlags).toEqual(['false', 'true']);
    expect(model.docs).toHaveLength(1);
    expect(model.docs[0]).toMatchObject({
      status: 'completed',
      statusCode: 201,
      responseBody: expect.objectContaining({ jobId: 'job_1' }),
    });
  });

  it('returns 409 IDEMPOTENCY_IN_PROGRESS when a concurrent owner exceeds the wait budget', async () => {
    const { service } = makeService();
    const interceptor = new DeliveryIdempotencyInterceptor(service);
    const originalWait = process.env.DELIVERY_IDEMPOTENCY_WAIT_MS;
    process.env.DELIVERY_IDEMPOTENCY_WAIT_MS = '10';
    try {
      const slowHandler = jest.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 120));
        return { ok: true };
      });
      const req = () => makeReq({ headers: { 'idempotency-key': 'idem-key-0030' } });
      const first = intercept(interceptor, req(), makeRes(201), slowHandler);
      const second = intercept(interceptor, req(), makeRes(201), slowHandler);
      const [firstResult, secondResult] = await Promise.allSettled([first, second]);
      expect(firstResult.status).toBe('fulfilled');
      expect(secondResult.status).toBe('rejected');
      const reason: any = (secondResult as PromiseRejectedResult).reason;
      expect(reason).toBeInstanceOf(ConflictException);
      expect(reason.getResponse()).toEqual(expect.objectContaining({ code: 'IDEMPOTENCY_IN_PROGRESS' }));
      expect(slowHandler).toHaveBeenCalledTimes(1);
    } finally {
      if (originalWait === undefined) delete process.env.DELIVERY_IDEMPOTENCY_WAIT_MS;
      else process.env.DELIVERY_IDEMPOTENCY_WAIT_MS = originalWait;
    }
  });

  it('wires DeliveryIdempotencyInterceptor onto admin POST create routes', () => {
    for (const method of ['createZone', 'createPricingRule', 'createSlot'] as const) {
      const interceptors = Reflect.getMetadata(INTERCEPTORS_METADATA, DeliveryAdminController.prototype[method]) ?? [];
      expect(interceptors).toContain(DeliveryIdempotencyInterceptor);
    }
  });
});
