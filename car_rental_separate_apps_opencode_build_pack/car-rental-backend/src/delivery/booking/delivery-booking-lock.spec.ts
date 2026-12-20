import 'reflect-metadata';
import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  DELIVERY_BOOKING_LOCK_DEFAULT_TTL_MS,
  DELIVERY_BOOKING_LOCK_DEFAULT_WAIT_MS,
  DELIVERY_BOOKING_LOCK_MAX_TTL_MS,
  DELIVERY_BOOKING_LOCK_MIN_TTL_MS,
  DeliveryBookingLockService,
  buildDeliveryBookingLockKeys,
  resolveBookingLockTtlMs,
  resolveBookingLockWaitMs,
} from './delivery-booking-lock.service';
import { DeliveryBookingLockSchema } from './schemas/delivery-booking-lock.schema';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';

function leaseAvailable(filter: Record<string, any>, existing: any, now: Date): boolean {
  const conditions = Array.isArray(filter.$or) ? filter.$or : [];
  for (const cond of conditions) {
    const clause = cond.leaseExpiresAt;
    if (clause === null) {
      if (existing.leaseExpiresAt === null || existing.leaseExpiresAt === undefined) return true;
      continue;
    }
    if (clause && typeof clause === 'object') {
      if ('$lte' in clause) {
        const lease = existing.leaseExpiresAt instanceof Date ? existing.leaseExpiresAt.getTime() : new Date(existing.leaseExpiresAt ?? 0).getTime();
        const cutoff = clause.$lte instanceof Date ? clause.$lte.getTime() : Number(clause.$lte);
        if (lease <= cutoff) return true;
      }
      if ('$exists' in clause) {
        const exists = existing.leaseExpiresAt !== undefined;
        if (Boolean(clause.$exists) === exists) return true;
      }
    } else if (clause === undefined) {
      return true;
    }
  }
  return false;
}

/** In-memory stand-in for `deliverybookinglocks` with unique lockKey + lease semantics. */
class FakeLockModel {
  docs = new Map<string, any>();
  acquireOrder: string[] = [];
  releaseOrder: string[] = [];
  private seq = 0;

  findOneAndUpdate = jest.fn(async (filter: Record<string, any>, update: any, opts?: any) => {
    const key = String(filter.lockKey);
    const existing = this.docs.get(key);
    const now = new Date();
    if (existing) {
      if (!leaseAvailable(filter, existing, now)) {
        if (opts?.upsert) {
          const err: any = new Error('E11000 duplicate key error collection: deliverybookinglocks index: ux_deliverybookinglocks_lock_key');
          err.code = 11000;
          throw err;
        }
        return null;
      }
      for (const [prop, value] of Object.entries(update.$set ?? {})) existing[prop] = value;
      this.acquireOrder.push(key);
      return { ...existing };
    }
    const doc: any = { _id: `lock_${++this.seq}`, ...(update.$set ?? {}) };
    this.docs.set(key, doc);
    this.acquireOrder.push(key);
    return { ...doc };
  });

  updateOne = jest.fn(async (filter: Record<string, any>, update: any) => {
    const key = String(filter.lockKey);
    const doc = this.docs.get(key);
    if (!doc || doc.token !== filter.token) return { matchedCount: 0, modifiedCount: 0 };
    for (const [prop, value] of Object.entries(update.$set ?? {})) doc[prop] = value;
    for (const prop of Object.keys(update.$unset ?? {})) delete doc[prop];
    this.releaseOrder.push(key);
    return { matchedCount: 1, modifiedCount: 1 };
  });
}

function makeService() {
  const model = new FakeLockModel();
  const service = new DeliveryBookingLockService(model as any);
  return { model, service };
}

describe('delivery booking lock keys + config (Chunk 2.6)', () => {
  it('builds deterministic sorted de-duplicated lock keys without raw PII', () => {
    const a = buildDeliveryBookingLockKeys({
      companyId: 'comp_a',
      quoteId: 'dq_1',
      idempotencyKeyHash: 'h'.repeat(64),
      customerPhone: '+91 98765 43210',
      slotId: 'slot_9',
      extraKeys: ['zone:z1', 'zone:z1', '  '],
    });
    const b = buildDeliveryBookingLockKeys({
      extraKeys: ['zone:z1'],
      slotId: 'slot_9',
      customerPhone: '+919876543210',
      idempotencyKeyHash: 'h'.repeat(64),
      quoteId: 'dq_1',
      companyId: 'comp_a',
    });
    expect(a).toEqual(b);
    expect(a).toEqual([...a].sort());
    expect(new Set(a).size).toBe(a.length);
    expect(a).toContain('booking:quote:comp_a:dq_1');
    expect(a).toContain(`booking:idem:comp_a:${'h'.repeat(64)}`);
    expect(a).toContain('booking:slot:comp_a:slot_9');
    expect(a).toContain('booking:comp_a:zone:z1');
    expect(a.filter((key) => key.includes('zone:z1'))).toHaveLength(1);
    const phoneKey = a.find((key) => key.startsWith('booking:customer:comp_a:'))!;
    expect(phoneKey).toMatch(/^booking:customer:comp_a:[a-f0-9]{32}$/);
    expect(phoneKey).not.toContain('9876543210');

    // Tenant isolation: same quote id in another company yields different keys.
    const otherCompany = buildDeliveryBookingLockKeys({ companyId: 'comp_b', quoteId: 'dq_1' });
    expect(otherCompany).toEqual(['booking:quote:comp_b:dq_1']);
    expect(otherCompany[0]).not.toBe(buildDeliveryBookingLockKeys({ companyId: 'comp_a', quoteId: 'dq_1' })[0]);
  });

  it('rejects missing companyId or empty lock key components and clamps env defaults', () => {
    expect(() => buildDeliveryBookingLockKeys({ companyId: '', quoteId: 'dq_1' } as any)).toThrow(BadRequestException);
    expect(() => buildDeliveryBookingLockKeys({ companyId: 'comp_a' })).toThrow(BadRequestException);
    expect(() => buildDeliveryBookingLockKeys({ companyId: 'comp_a', extraKeys: ['  '] })).toThrow(BadRequestException);

    expect(resolveBookingLockTtlMs({})).toBe(DELIVERY_BOOKING_LOCK_DEFAULT_TTL_MS);
    expect(resolveBookingLockTtlMs({ DELIVERY_BOOKING_LOCK_TTL_MS: '1' })).toBe(DELIVERY_BOOKING_LOCK_MIN_TTL_MS);
    expect(resolveBookingLockTtlMs({ DELIVERY_BOOKING_LOCK_TTL_MS: '999999' })).toBe(DELIVERY_BOOKING_LOCK_MAX_TTL_MS);
    expect(resolveBookingLockTtlMs({ DELIVERY_BOOKING_LOCK_TTL_MS: 'abc' })).toBe(DELIVERY_BOOKING_LOCK_DEFAULT_TTL_MS);
    expect(resolveBookingLockTtlMs({ DELIVERY_BOOKING_LOCK_TTL_MS: '20000' })).toBe(20000);

    expect(resolveBookingLockWaitMs({})).toBe(DELIVERY_BOOKING_LOCK_DEFAULT_WAIT_MS);
    expect(resolveBookingLockWaitMs({ DELIVERY_BOOKING_LOCK_WAIT_MS: '-5' })).toBe(0);
    expect(resolveBookingLockWaitMs({ DELIVERY_BOOKING_LOCK_WAIT_MS: '999999' })).toBe(30000);
    expect(resolveBookingLockWaitMs({ DELIVERY_BOOKING_LOCK_WAIT_MS: '250' })).toBe(250);
  });
});

describe('DeliveryBookingLockService lease acquire/release/timeout (Chunk 2.6)', () => {
  it('acquires a booking lock, holds it during the callback, and releases it afterwards', async () => {
    const { model, service } = makeService();
    const key = 'booking:quote:comp_a:dq_1';
    let tokenInside: string | undefined;
    const result = await service.withBookingLock(
      { companyId: 'comp_a', quoteId: 'dq_1' },
      async () => {
        const held = model.docs.get(key);
        expect(held).toBeTruthy();
        expect(held.token).toBeTruthy();
        expect(held.leaseExpiresAt).toBeInstanceOf(Date);
        expect(held.leaseExpiresAt.getTime()).toBeGreaterThan(Date.now());
        tokenInside = held.token;
        return 'booked';
      },
      { owner: 'booking-engine', ttlMs: 5000 },
    );
    expect(result).toBe('booked');
    expect(tokenInside).toBeTruthy();
    const released = model.docs.get(key);
    expect(released.lockKey).toBe(key);
    expect(released.token).toBeUndefined();
    expect(released.owner).toBeUndefined();
    expect(released.leaseExpiresAt.getTime()).toBe(0);
    expect(released.releasedAt).toBeInstanceOf(Date);
    expect(model.acquireOrder).toEqual([key]);
    expect(model.releaseOrder).toEqual([key]);
  });

  it('releases acquired locks when the callback throws', async () => {
    const { model, service } = makeService();
    const key = 'booking:quote:comp_a:dq_throw';
    await expect(
      service.withBookingLock({ companyId: 'comp_a', quoteId: 'dq_throw' }, async () => {
        expect(model.docs.get(key).token).toBeTruthy();
        throw new Error('payment failed');
      }),
    ).rejects.toThrow('payment failed');
    const released = model.docs.get(key);
    expect(released.token).toBeUndefined();
    expect(released.leaseExpiresAt.getTime()).toBe(0);
  });

  it('acquires multiple locks in sorted order and releases them in reverse order', async () => {
    const { model, service } = makeService();
    const keys = buildDeliveryBookingLockKeys({
      companyId: 'comp_a',
      quoteId: 'dq_1',
      idempotencyKeyHash: 'a'.repeat(64),
      customerPhone: '9876543210',
      slotId: 'slot_1',
      extraKeys: ['zone:z1'],
    });
    await service.withBookingLock(
      {
        companyId: 'comp_a',
        quoteId: 'dq_1',
        idempotencyKeyHash: 'a'.repeat(64),
        customerPhone: '9876543210',
        slotId: 'slot_1',
        extraKeys: ['zone:z1'],
      },
      async () => {
        for (const key of keys) {
          expect(model.docs.get(key)?.token).toBeTruthy();
        }
        return true;
      },
      { pollMs: 5 },
    );
    expect(model.acquireOrder).toEqual(keys);
    expect(model.releaseOrder).toEqual([...keys].reverse());
    for (const key of keys) expect(model.docs.get(key)?.token).toBeUndefined();
  });

  it('times out with 409 BOOKING_LOCK_BUSY when another owner holds an unexpired lease', async () => {
    const { model, service } = makeService();
    const key = 'booking:slot:comp_a:slot_1';
    model.docs.set(key, {
      _id: 'lock_existing',
      lockKey: key,
      token: 'other-owner-token',
      owner: 'other-pod',
      leaseExpiresAt: new Date(Date.now() + 60_000),
    });
    const fn = jest.fn(async () => 'never');
    const err = await service
      .withBookingLock({ companyId: 'comp_a', slotId: 'slot_1' }, fn, { waitMs: 0 })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toEqual(expect.objectContaining({ code: 'BOOKING_LOCK_BUSY', statusCode: 409 }));
    expect(fn).not.toHaveBeenCalled();
    // The existing owner's lease is untouched.
    expect(model.docs.get(key)).toMatchObject({ token: 'other-owner-token', owner: 'other-pod' });
    expect(model.releaseOrder).toEqual([]);
  });

  it('waits for a busy lock and succeeds once it is released (or the lease expires)', async () => {
    const { model, service } = makeService();
    const key = 'booking:quote:comp_a:dq_wait';
    model.docs.set(key, {
      _id: 'lock_wait',
      lockKey: key,
      token: 'other-token',
      leaseExpiresAt: new Date(Date.now() + 60_000),
    });
    const timer = setTimeout(() => {
      const doc = model.docs.get(key)!;
      doc.token = undefined;
      doc.leaseExpiresAt = new Date(0);
    }, 30);
    try {
      const result = await service.withBookingLock({ companyId: 'comp_a', quoteId: 'dq_wait' }, async () => {
        expect(model.docs.get(key)?.token).toBeTruthy();
        expect(model.docs.get(key)?.token).not.toBe('other-token');
        return 'booked-after-wait';
      }, { waitMs: 1000, pollMs: 5 });
      expect(result).toBe('booked-after-wait');
    } finally {
      clearTimeout(timer);
    }
    expect(model.docs.get(key)?.token).toBeUndefined();
  });

  it('takes over an expired lease immediately and releases only the locks it acquired on partial failure', async () => {
    const expiredModel = new FakeLockModel();
    const expiredService = new DeliveryBookingLockService(expiredModel as any);
    const quoteKey = 'booking:quote:comp_a:dq_expired';
    expiredModel.docs.set(quoteKey, {
      _id: 'lock_expired',
      lockKey: quoteKey,
      token: 'dead-pod-token',
      leaseExpiresAt: new Date(Date.now() - 1000),
    });
    const booked = await expiredService.withBookingLock({ companyId: 'comp_a', quoteId: 'dq_expired' }, async () => {
      expect(expiredModel.docs.get(quoteKey)?.token).toBeTruthy();
      expect(expiredModel.docs.get(quoteKey)?.token).not.toBe('dead-pod-token');
      return 'taken-over';
    });
    expect(booked).toBe('taken-over');
    expect(expiredModel.docs.get(quoteKey)?.token).toBeUndefined();

    // Partial acquisition failure: quote sorted before slot; slot busy -> quote must be released.
    const model = new FakeLockModel();
    const service = new DeliveryBookingLockService(model as any);
    const slotKey = 'booking:slot:comp_a:slot_busy';
    model.docs.set(slotKey, {
      _id: 'lock_slot',
      lockKey: slotKey,
      token: 'other-token',
      leaseExpiresAt: new Date(Date.now() + 60_000),
    });
    const result = await service
      .withBookingLock({ companyId: 'comp_a', quoteId: 'dq_partial', slotId: 'slot_busy' }, async () => 'never', {
        waitMs: 0,
      })
      .catch((e) => e);
    expect(result).toBeInstanceOf(ConflictException);
    const quoteDoc = model.docs.get('booking:quote:comp_a:dq_partial');
    expect(quoteDoc).toBeTruthy();
    expect(quoteDoc.token).toBeUndefined();
    expect(quoteDoc.leaseExpiresAt.getTime()).toBe(0);
    expect(model.releaseOrder).toEqual(['booking:quote:comp_a:dq_partial']);
    expect(model.docs.get(slotKey)).toMatchObject({ token: 'other-token' });
  });

  it('serialises concurrent booking attempts for the same lock key', async () => {
    const { service } = makeService();
    let active = 0;
    let maxActive = 0;
    const work = async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 35));
      active -= 1;
      return 'done';
    };
    const results = await Promise.all([
      service.withBookingLock({ companyId: 'comp_a', quoteId: 'dq_concurrent' }, work, { waitMs: 1000, pollMs: 5 }),
      service.withBookingLock({ companyId: 'comp_a', quoteId: 'dq_concurrent' }, work, { waitMs: 1000, pollMs: 5 }),
    ]);
    expect(results).toEqual(['done', 'done']);
    expect(maxActive).toBe(1);
  });

  it('withLockedTransaction runs the callback under the lock and calls without a session when no DB connection exists', async () => {
    const { model, service } = makeService();
    const fn = jest.fn(async (session?: any) => {
      expect(model.docs.get('booking:quote:comp_a:dq_tx')?.token).toBeTruthy();
      expect(session).toBeUndefined();
      return 'tx-result';
    });
    await expect(
      service.withLockedTransaction({ companyId: 'comp_a', quoteId: 'dq_tx' }, fn),
    ).resolves.toBe('tx-result');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(model.docs.get('booking:quote:comp_a:dq_tx')?.token).toBeUndefined();

    const failing = jest.fn(async () => {
      throw new Error('transaction failed');
    });
    await expect(
      service.withLockedTransaction({ companyId: 'comp_a', quoteId: 'dq_tx2' }, failing),
    ).rejects.toThrow('transaction failed');
    expect(model.docs.get('booking:quote:comp_a:dq_tx2')?.token).toBeUndefined();
  });
});

describe('booking lock schema/index parity + unique booking constraints (Chunk 2.6)', () => {
  it('keeps deliverybookinglocks schema indexes in sync with the manifest', () => {
    const specs = buildDeliveryCollectionSpecs({});
    const expected = specs.find((spec) => spec.name === 'deliverybookinglocks')!;
    expect(expected).toBeTruthy();
    expect(DeliveryBookingLockSchema.get('collection')).toBe('deliverybookinglocks');
    const actual = new Map<string, any>();
    for (const [key, opts] of DeliveryBookingLockSchema.indexes()) {
      if (opts?.name) actual.set(opts.name, { key, unique: Boolean(opts.unique) });
    }
    for (const index of expected.indexes) {
      expect(actual.get(index.name)).toEqual({ key: index.key, unique: Boolean(index.unique) });
    }
  });

  it('declares the unique constraints relied on by atomic booking/idempotency', () => {
    const specs = buildDeliveryCollectionSpecs({});
    const byName = (name: string) => specs.find((spec) => spec.name === name)!;
    const uniqueIndex = (collection: string, name: string) => {
      const index = byName(collection).indexes.find((candidate) => candidate.name === name);
      expect(index).toBeTruthy();
      expect(index?.unique).toBe(true);
      return index;
    };
    expect(uniqueIndex('deliveryidempotencykeys', 'ux_deliveryidempotencykeys_key_hash')).toMatchObject({
      key: { keyHash: 1 },
      unique: true,
    });
    expect(uniqueIndex('deliverybookinglocks', 'ux_deliverybookinglocks_lock_key')).toMatchObject({
      key: { lockKey: 1 },
      unique: true,
    });
    expect(uniqueIndex('deliveryjobs', 'ux_deliveryjobs_company_number')).toMatchObject({
      key: { companyId: 1, jobNumber: 1 },
    });
    expect(uniqueIndex('deliverystops', 'ux_deliverystops_job_sequence')).toMatchObject({
      key: { jobId: 1, sequence: 1 },
    });
    expect(uniqueIndex('deliverystops', 'ux_deliverystops_job_type')).toMatchObject({ key: { jobId: 1, type: 1 } });
    expect(uniqueIndex('deliveryparcels', 'ux_deliveryparcels_job')).toMatchObject({ key: { jobId: 1 } });
    expect(uniqueIndex('deliveryquotes', 'ux_deliveryquotes_quote_id')).toMatchObject({ key: { quoteId: 1 } });
  });
});
