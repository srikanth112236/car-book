import { BadRequestException } from '@nestjs/common';
import {
  DELIVERY_REALTIME_BUFFER_DEFAULT_SIZE,
  DeliveryRealtimeBufferService,
  resolveDeliveryRealtimeBufferSize,
  resolveDeliveryRealtimeBufferTtlSeconds,
} from './delivery-realtime-buffer.service';
import type { DeliveryRealtimeEnvelope, DeliveryStreamType } from './delivery-realtime.types';

function env(seq: number, streamType: DeliveryStreamType = 'job', streamId = 'job_1'): DeliveryRealtimeEnvelope {
  return {
    v: 1,
    id: `drt_${streamType}_${streamId}_${seq}`,
    type: 'job:state_changed',
    room: `${streamType}:${streamId}`,
    stream: { type: streamType, id: streamId },
    seq,
    ts: new Date(Date.UTC(2026, 11, 19, 10, 0, seq)).toISOString(),
    data: { jobId: streamId, nextState: `state_${seq}` },
  };
}

function fakeSortedSetRedis() {
  const sets = new Map<string, Map<string, number>>();
  const ttl = new Map<string, number>();
  const calls: Array<{ op: string; key: string; args: any[] }> = [];
  const client = {
    zadd: jest.fn(async (key: string, score: number, member: string) => {
      calls.push({ op: 'zadd', key, args: [score, member] });
      const set = sets.get(key) ?? new Map<string, number>();
      set.set(member, Number(score));
      sets.set(key, set);
      return 1;
    }),
    zremrangebyrank: jest.fn(async (key: string, start: number, stop: number) => {
      calls.push({ op: 'zremrangebyrank', key, args: [start, stop] });
      const set = sets.get(key);
      if (!set) return 0;
      const sorted = [...set.entries()].sort((a, b) => a[1] - b[1]);
      const end = stop < 0 ? sorted.length + stop + 1 : stop + 1;
      const remove = sorted.slice(Math.max(0, start), Math.max(0, end));
      for (const [member] of remove) set.delete(member);
      return remove.length;
    }),
    expire: jest.fn(async (key: string, seconds: number) => {
      calls.push({ op: 'expire', key, args: [seconds] });
      ttl.set(key, seconds);
      return 1;
    }),
    zrange: jest.fn(async (key: string, start: number, stop: number) => {
      calls.push({ op: 'zrange', key, args: [start, stop] });
      const set = sets.get(key);
      if (!set) return [];
      const sorted = [...set.entries()].sort((a, b) => a[1] - b[1]).map(([member]) => member);
      const end = stop < 0 ? sorted.length + stop : stop;
      return sorted.slice(Math.max(0, start), end + 1);
    }),
  };
  const redis = { getClient: () => client };
  return { redis, client, sets, ttl, calls };
}

describe('delivery realtime replay buffer (Chunk 4.2)', () => {
  const originalEnv = {
    size: process.env.DELIVERY_REALTIME_BUFFER_SIZE,
    ttl: process.env.DELIVERY_REALTIME_BUFFER_TTL_SECONDS,
  };

  afterEach(() => {
    if (originalEnv.size === undefined) delete process.env.DELIVERY_REALTIME_BUFFER_SIZE;
    else process.env.DELIVERY_REALTIME_BUFFER_SIZE = originalEnv.size;
    if (originalEnv.ttl === undefined) delete process.env.DELIVERY_REALTIME_BUFFER_TTL_SECONDS;
    else process.env.DELIVERY_REALTIME_BUFFER_TTL_SECONDS = originalEnv.ttl;
  });

  it('resolves buffer capacity/TTL defaults, env overrides and clamps', () => {
    expect(resolveDeliveryRealtimeBufferSize({})).toBe(DELIVERY_REALTIME_BUFFER_DEFAULT_SIZE);
    expect(resolveDeliveryRealtimeBufferSize({ DELIVERY_REALTIME_BUFFER_SIZE: '1' })).toBe(10);
    expect(resolveDeliveryRealtimeBufferSize({ DELIVERY_REALTIME_BUFFER_SIZE: '500' })).toBe(500);
    expect(resolveDeliveryRealtimeBufferSize({ DELIVERY_REALTIME_BUFFER_SIZE: '999999' })).toBe(1000);
    expect(resolveDeliveryRealtimeBufferSize({ DELIVERY_REALTIME_BUFFER_SIZE: 'nope' })).toBe(200);
    expect(resolveDeliveryRealtimeBufferTtlSeconds({})).toBe(3600);
    expect(resolveDeliveryRealtimeBufferTtlSeconds({ DELIVERY_REALTIME_BUFFER_TTL_SECONDS: '5' })).toBe(60);
    expect(resolveDeliveryRealtimeBufferTtlSeconds({ DELIVERY_REALTIME_BUFFER_TTL_SECONDS: '999999' })).toBe(86_400);
  });

  it('appends envelopes per stream and resumes strictly after lastSeq in ascending order', async () => {
    const buffer = new DeliveryRealtimeBufferService(undefined);
    await buffer.append(env(1));
    await buffer.append(env(2));
    await buffer.append(env(3));

    const fromZero = await buffer.resume('job', 'job_1', 0);
    expect(fromZero.stream).toEqual({ type: 'job', id: 'job_1' });
    expect(fromZero.events.map((entry) => entry.seq)).toEqual([1, 2, 3]);
    expect(fromZero).toMatchObject({ fromSeq: 0, latestSeq: 3, earliestSeq: 1, truncated: false });

    const fromTwo = await buffer.resume('job', 'job_1', 2);
    expect(fromTwo.events.map((entry) => entry.seq)).toEqual([3]);
    expect(fromTwo).toMatchObject({ fromSeq: 2, latestSeq: 3, earliestSeq: 1, truncated: false });

    // Up-to-date cursor and cursor beyond head both return no events.
    expect((await buffer.resume('job', 'job_1', 3)).events).toEqual([]);
    expect((await buffer.resume('job', 'job_1', 10)).events).toEqual([]);

    // Buffers are isolated per stream type/id.
    expect((await buffer.resume('job', 'job_2', 0)).events).toEqual([]);
    await buffer.append({ ...env(1, 'rider', 'rider_1'), type: 'rider:presence' });
    expect((await buffer.resume('rider', 'rider_1', 0)).events).toHaveLength(1);
    expect((await buffer.resume('job', 'job_1', 0)).events).toHaveLength(3);

    await expect(buffer.resume('job', 'job_1', -1)).rejects.toBeInstanceOf(BadRequestException);
    await expect(buffer.resume('job', 'job_1', 1.5)).rejects.toBeInstanceOf(BadRequestException);
    await expect(buffer.resume('bad' as any, 'job_1', 0)).rejects.toBeInstanceOf(BadRequestException);
    await expect(buffer.append({ ...env(1), seq: 0 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(buffer.append({ ...env(1), stream: undefined as any })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('bounds capacity, trims oldest events and flags truncated gaps on resume', async () => {
    process.env.DELIVERY_REALTIME_BUFFER_SIZE = '10';
    const buffer = new DeliveryRealtimeBufferService(undefined);
    for (let seq = 1; seq <= 12; seq += 1) await buffer.append(env(seq));

    const all = await buffer.resume('job', 'job_1', 0);
    expect(all.events.map((entry) => entry.seq)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(all.earliestSeq).toBe(3);
    expect(all.truncated).toBe(true);

    const caughtUp = await buffer.resume('job', 'job_1', 2);
    expect(caughtUp.events.map((entry) => entry.seq)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(caughtUp.truncated).toBe(false);

    const behind = await buffer.resume('job', 'job_1', 1);
    expect(behind.events[0].seq).toBe(3);
    expect(behind.truncated).toBe(true);

    buffer.clearMemory('job', 'job_1');
    expect((await buffer.resume('job', 'job_1', 0)).events).toEqual([]);
  });

  it('uses Redis sorted-set storage when available (zadd/trim/expire/zrange)', async () => {
    const fake = fakeSortedSetRedis();
    const buffer = new DeliveryRealtimeBufferService(fake.redis as any);
    await buffer.append(env(1));
    await buffer.append(env(2));
    await buffer.append(env(3));

    expect(fake.client.zadd).toHaveBeenCalledTimes(3);
    const zaddCall = fake.client.zadd.mock.calls[0];
    expect(zaddCall[0]).toBe('delivery:rt:buf:job:job_1');
    expect(zaddCall[1]).toBe(1);
    expect(JSON.parse(zaddCall[2])).toMatchObject({ seq: 1, room: 'job:job_1' });
    expect(fake.client.zremrangebyrank).toHaveBeenCalledWith('delivery:rt:buf:job:job_1', 0, -201);
    expect(fake.client.expire).toHaveBeenCalledWith('delivery:rt:buf:job:job_1', 3600);

    // A second service instance (another cluster node) reads the same Redis buffer.
    const otherNode = new DeliveryRealtimeBufferService(fake.redis as any);
    const resumed = await otherNode.resume('job', 'job_1', 1);
    expect(resumed.events.map((entry) => entry.seq)).toEqual([2, 3]);
    expect(resumed.latestSeq).toBe(3);
    expect(resumed.truncated).toBe(false);
  });

  it('falls back to in-process storage when Redis commands fail', async () => {
    const failingClient = {
      zadd: jest.fn(async () => {
        throw new Error('redis down');
      }),
      zremrangebyrank: jest.fn(),
      expire: jest.fn(),
      zrange: jest.fn(async () => {
        throw new Error('redis down');
      }),
    };
    const buffer = new DeliveryRealtimeBufferService({ getClient: () => failingClient } as any);
    await buffer.append(env(1));
    await buffer.append(env(2));
    const resumed = await buffer.resume('job', 'job_1', 0);
    expect(resumed.events.map((entry) => entry.seq)).toEqual([1, 2]);
  });
});
