import { ConflictException } from '@nestjs/common';
import { RideIdempotencyService } from './ride-idempotency.service';

function matches(doc: Record<string, any>, filter: Record<string, any>): boolean {
  return Object.entries(filter).every(([key, value]) => {
    if (value === null) return doc[key] === null || doc[key] === undefined;
    if (value && typeof value === 'object' && Array.isArray((value as any).$in)) {
      return (value as any).$in.includes(doc[key]);
    }
    return doc[key] === value;
  });
}

function buildHarness() {
  const store: any[] = [];
  let seq = 0;
  const model: any = {
    create: jest.fn(async (payload: any) => {
      if (store.some((row) => row.scope === payload.scope && row.keyHash === payload.keyHash)) {
        const error: any = new Error('duplicate key');
        error.code = 11000;
        throw error;
      }
      const doc = { _id: `id_${++seq}`, ...payload };
      store.push(doc);
      return doc;
    }),
    findOne: jest.fn((filter: any) => ({
      lean: async () => {
        const found = store.find((row) => matches(row, filter));
        return found ? { ...found } : null;
      },
    })),
    findOneAndUpdate: jest.fn((filter: any, update: any) => ({
      lean: async () => {
        const found = store.find((row) => matches(row, filter));
        if (!found) return null;
        Object.assign(found, update.$set);
        return { ...found };
      },
    })),
    deleteOne: jest.fn(async (filter: any) => {
      const index = store.findIndex((row) => matches(row, filter));
      if (index < 0) return { deletedCount: 0 };
      store.splice(index, 1);
      return { deletedCount: 1 };
    }),
  };
  return { service: new RideIdempotencyService(model), model, store };
}

const input = {
  method: 'POST',
  path: '/api/v1/admin/rides/zones',
  key: 'zone-create-key-1',
  companyId: 'comp_a',
  actorId: 'user_a',
  body: { name: 'Hyderabad Central' },
  env: {},
  now: new Date('2026-12-20T10:00:00Z'),
};

describe('RideIdempotencyService (Phase 1.1)', () => {
  it('claims a fresh key, completes and replays identical responses', async () => {
    const { service, store } = buildHarness();
    const first = await service.begin(input);
    expect(first.owner).toBe(true);
    expect(first.replayed).toBe(false);
    expect(first.leaseToken).toBeTruthy();
    expect(store).toHaveLength(1);
    expect(store[0]).toMatchObject({ scope: 'POST /api/v1/admin/rides/zones|company:comp_a|actor:user_a', status: 'in_progress' });

    const completed = await service.complete({
      keyHash: first.keyHash,
      leaseToken: first.leaseToken as string,
      statusCode: 201,
      body: { zoneId: 'zone_1' },
      env: input.env,
      now: input.now,
    });
    expect(completed).toBe(true);

    const replay = await service.begin(input);
    expect(replay).toMatchObject({ owner: false, replayed: true, statusCode: 201, body: { zoneId: 'zone_1' }, isError: false });
    expect(store).toHaveLength(1);
  });

  it('rejects the same key with a different payload and replays error responses', async () => {
    const { service } = buildHarness();
    const first = await service.begin(input);
    await service.complete({
      keyHash: first.keyHash,
      leaseToken: first.leaseToken as string,
      statusCode: 400,
      body: { code: 'RIDE_QUOTE_INVALID' },
      isError: true,
      env: input.env,
      now: input.now,
    });
    const errorReplay = await service.begin(input);
    expect(errorReplay).toMatchObject({ owner: false, replayed: true, statusCode: 400, isError: true });

    try {
      await service.begin({ ...input, body: { name: 'Different' } });
      throw new Error('expected conflict');
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    }
  });

  it('returns 409 IDEMPOTENCY_IN_PROGRESS for concurrent duplicate and takes over stale leases', async () => {
    const { service, store } = buildHarness();
    const envNoWait = { RIDE_IDEMPOTENCY_WAIT_MS: '0' };
    const first = await service.begin({ ...input, env: envNoWait });
    await expect(service.begin({ ...input, env: envNoWait })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'IDEMPOTENCY_IN_PROGRESS' }),
    });

    const later = new Date(input.now.getTime() + 120_000);
    const takeover = await service.begin({ ...input, now: later, env: envNoWait });
    expect(takeover.owner).toBe(true);
    expect(takeover.leaseToken).not.toBe(first.leaseToken);
    expect(store).toHaveLength(1);
  });

  it('releases reservations on failure and rejects completion with a wrong lease', async () => {
    const { service, store } = buildHarness();
    const first = await service.begin(input);
    expect(await service.complete({ keyHash: first.keyHash, leaseToken: 'wrong', statusCode: 201, body: {} })).toBe(false);
    expect(await service.release({ keyHash: first.keyHash, leaseToken: first.leaseToken as string })).toBe(true);
    expect(store).toHaveLength(0);
    const retry = await service.begin(input);
    expect(retry.owner).toBe(true);
  });

  it('allows a new payload after a completed record expires', async () => {
    const { service } = buildHarness();
    const first = await service.begin(input);
    await service.complete({
      keyHash: first.keyHash,
      leaseToken: first.leaseToken as string,
      statusCode: 201,
      body: { zoneId: 'zone_1' },
      env: input.env,
      now: input.now,
    });
    const afterExpiry = new Date(input.now.getTime() + 25 * 3600 * 1000);
    const fresh = await service.begin({
      ...input,
      body: { name: 'Different after expiry' },
      now: afterExpiry,
      env: { RIDE_IDEMPOTENCY_WAIT_MS: '0' },
    });
    expect(fresh.owner).toBe(true);
    expect(fresh.replayed).toBe(false);
  });
});
