import { describe, expect, it, vi } from 'vitest';
import {
  buildDeliveryOfflineIdempotencyKey,
  createMemoryDeliveryOfflineQueueStore,
  DeliveryOfflineQueue,
  DeliveryOfflineQueueController,
  isValidDeliveryOfflinePath,
  type DeliveryOfflineEventTargetLike,
} from './delivery-offline-queue';

function jsonResponse(status: number, body: any, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

class ManualClock {
  private current = Date.parse('2026-12-19T10:00:00.000Z');
  now = () => new Date(this.current++);
}

class FakeOnlineTarget implements DeliveryOfflineEventTargetLike {
  private listeners = new Map<string, Set<(event: any) => void>>();
  addEventListener(type: string, listener: (event: any) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: any) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ type });
  }
}

async function waitFor(check: () => boolean, timeoutMs = 1000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

describe('delivery offline queue enqueue/coalesce/persistence (Chunk 4.7)', () => {
  it('validates paths and keys, persists actions in order and coalesces repeated taps without changing the key', async () => {
    const store = createMemoryDeliveryOfflineQueueStore();
    const clock = new ManualClock();
    const queue = new DeliveryOfflineQueue({ store, now: clock.now, random: () => 0.25 });

    expect(isValidDeliveryOfflinePath('/rider/jobs/job_1/arrived-pickup')).toBe(true);
    expect(isValidDeliveryOfflinePath('https://evil.example/x')).toBe(false);
    expect(isValidDeliveryOfflinePath('//evil.example/x')).toBe(false);
    expect(isValidDeliveryOfflinePath('/rider/../admin')).toBe(false);
    expect(buildDeliveryOfflineIdempotencyKey().length).toBeGreaterThan(8);
    expect(buildDeliveryOfflineIdempotencyKey()).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);

    const first = await queue.enqueue({
      scope: 'rider_1',
      kind: 'status',
      path: '/rider/jobs/job_1/arrived-pickup',
      body: { lat: 12.9716, lng: 77.5946, accuracyM: 8 },
    });
    expect(first).toMatchObject({
      scope: 'rider_1',
      kind: 'status',
      path: '/rider/jobs/job_1/arrived-pickup',
      status: 'pending',
      attempts: 0,
      coalesceKey: 'status:/rider/jobs/job_1/arrived-pickup',
    });
    expect(first.idempotencyKey).toMatch(/^delivery-offline-/);

    // Repeated offline tap before any attempt updates payload in place with same id/key.
    const repeated = await queue.enqueue({
      scope: 'rider_1',
      kind: 'status',
      path: '/rider/jobs/job_1/arrived-pickup',
      body: { lat: 12.9716, lng: 77.5946, accuracyM: 6 },
    });
    expect(repeated.id).toBe(first.id);
    expect(repeated.idempotencyKey).toBe(first.idempotencyKey);
    expect(repeated.body).toEqual({ lat: 12.9716, lng: 77.5946, accuracyM: 6 });
    expect(await queue.list('rider_1')).toHaveLength(1);

    // Once an attempt may have reached the server, a repeat tap is ignored rather than duplicated.
    await store.put({ ...repeated, attempts: 1, lastError: 'Failed to fetch' });
    const afterAttempt = await queue.enqueue({
      scope: 'rider_1',
      kind: 'status',
      path: '/rider/jobs/job_1/arrived-pickup',
      body: { lat: 12.99, lng: 77.61, accuracyM: 5 },
    });
    expect(afterAttempt.id).toBe(first.id);
    expect(afterAttempt.body).toEqual({ lat: 12.9716, lng: 77.5946, accuracyM: 6 });
    expect(await queue.list('rider_1')).toHaveLength(1);

    const otp = await queue.enqueue({
      scope: 'rider_1',
      kind: 'otp',
      path: '/rider/jobs/job_1/pickup-verify',
      body: { otp: '4821', photoRefs: ['p1', 'p2'] },
    });
    const photo = await queue.enqueue({
      scope: 'rider_1',
      kind: 'photo',
      path: '/rider/jobs/job_1/proof-photo',
      body: { stage: 'pickup' },
      attachments: [
        { name: 'pickup-1.jpg', type: 'image/jpeg', blob: new Blob(['photo-1'], { type: 'image/jpeg' }) },
      ],
    });
    const secondPhoto = await queue.enqueue({
      scope: 'rider_1',
      kind: 'photo',
      path: '/rider/jobs/job_1/proof-photo',
      body: { stage: 'pickup' },
      attachments: [
        { name: 'pickup-2.jpg', type: 'image/jpeg', blob: new Blob(['photo-2'], { type: 'image/jpeg' }) },
      ],
    });
    expect(otp.idempotencyKey).not.toBe(first.idempotencyKey);
    expect(photo.idempotencyKey).not.toBe(secondPhoto.idempotencyKey);
    expect(await queue.list('rider_1')).toHaveLength(4);
    expect(await queue.list('another_rider')).toEqual([]);

    await queue.remove(otp.id);
    expect((await queue.list('rider_1')).map((row) => row.id)).toEqual([
      first.id,
      photo.id,
      secondPhoto.id,
    ]);
    await queue.clear('rider_1');
    expect(await queue.list('rider_1')).toEqual([]);

    await expect(
      queue.enqueue({ scope: 'rider_1', kind: 'status', path: 'https://evil.example/x' }),
    ).rejects.toThrow(/API-relative path/);
    await expect(
      queue.enqueue({ scope: '', kind: 'status', path: '/rider/jobs/job_1/arrived-drop' }),
    ).rejects.toThrow(/scope/);
    await expect(
      queue.enqueue({ scope: 'rider_1', kind: 'bogus' as any, path: '/rider/jobs/job_1/x' }),
    ).rejects.toThrow(/Unsupported/);
    await expect(
      queue.enqueue({
        scope: 'rider_1',
        kind: 'photo',
        path: '/rider/jobs/job_1/proof-photo',
        attachments: [{ name: 'bad.jpg', type: 'image/jpeg', blob: null as any }],
      }),
    ).rejects.toThrow(/blob/);
  });
});

describe('delivery offline queue replay with idempotency (Chunk 4.7)', () => {
  it('replays status/OTP/photo actions after a network drop without duplicating server mutations', async () => {
    const store = createMemoryDeliveryOfflineQueueStore();
    const clock = new ManualClock();
    const queue = new DeliveryOfflineQueue({ store, now: clock.now, random: () => 0.5 });

    const status = await queue.enqueue({
      scope: 'rider_1',
      kind: 'status',
      path: '/rider/jobs/job_1/arrived-pickup',
      body: { lat: 12.9716, lng: 77.5946, accuracyM: 8 },
    });
    const otp = await queue.enqueue({
      scope: 'rider_1',
      kind: 'otp',
      path: '/rider/jobs/job_1/pickup-verify',
      body: { otp: '4821', photoRefs: ['p1', 'p2'] },
    });
    const photo = await queue.enqueue({
      scope: 'rider_1',
      kind: 'photo',
      path: '/rider/jobs/job_1/proof-photo',
      body: { stage: 'pickup' },
      attachments: [
        {
          name: 'pickup.jpg',
          type: 'image/jpeg',
          blob: new Blob(['jpeg-bytes'], { type: 'image/jpeg' }),
        },
      ],
    });

    const serverCache = new Map<string, { status: number; body: any }>();
    let mutations = 0;
    let dropFirstResponse = true;
    const calls: Array<{ url: string; key: string; path: string; headers: Record<string, string>; body: any }> = [];

    const fetchImpl = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      const path = new URL(url, 'http://local').pathname;
      const headers = init.headers as Record<string, string>;
      const key = headers['Idempotency-Key'];
      calls.push({ url, key, path, headers, body: init.body });
      const cacheKey = `${key}:${path}`;
      const cached = serverCache.get(cacheKey);
      if (cached) {
        return jsonResponse(cached.status, cached.body, { 'Idempotency-Replayed': 'true' });
      }
      mutations += 1;
      serverCache.set(cacheKey, { status: 200, body: { ok: true, mutation: mutations } });
      if (dropFirstResponse && path.endsWith('/arrived-pickup')) {
        dropFirstResponse = false;
        // The server committed, but the response never reached the phone.
        throw new TypeError('Failed to fetch');
      }
      return jsonResponse(200, { ok: true, mutation: mutations }, { 'Idempotency-Replayed': 'false' });
    };

    const flushOptions = {
      scope: 'rider_1',
      baseUrl: 'https://api.example.test/api/v1',
      headers: async () => ({ Authorization: 'Bearer rider-token' }),
      fetchImpl,
      isOnline: () => true,
    };

    const first = await queue.flush(flushOptions);
    expect(first).toMatchObject({ synced: 0, failed: 0, pending: 3, firstError: 'Failed to fetch' });
    expect(mutations).toBe(1);
    const afterDrop = await queue.list('rider_1');
    expect(afterDrop).toHaveLength(3);
    expect(afterDrop[0]).toMatchObject({
      id: status.id,
      idempotencyKey: status.idempotencyKey,
      status: 'pending',
      attempts: 1,
      lastError: 'Failed to fetch',
    });

    const second = await queue.flush(flushOptions);
    expect(second).toMatchObject({ synced: 3, failed: 0, pending: 0, failedQueued: 0 });
    expect(second.firstError).toBeUndefined();
    // 3 logical actions produced exactly 3 server mutations (the dropped arrival was replayed, not re-applied).
    expect(mutations).toBe(3);
    expect(await queue.list('rider_1')).toEqual([]);
    expect(second.responses.map((row) => row.idempotencyKey)).toEqual([
      status.idempotencyKey,
      otp.idempotencyKey,
      photo.idempotencyKey,
    ]);
    expect(second.responses[0]).toMatchObject({ statusCode: 200, replayed: true });
    expect(second.responses[1].replayed).toBe(false);

    const statusCalls = calls.filter((call) => call.path.endsWith('/arrived-pickup'));
    expect(statusCalls).toHaveLength(2);
    expect(statusCalls.map((call) => call.key)).toEqual([
      status.idempotencyKey,
      status.idempotencyKey,
    ]);
    expect(calls.every((call) => call.headers.Authorization === 'Bearer rider-token')).toBe(true);
    expect(calls.every((call) => call.url.startsWith('https://api.example.test/api/v1/rider/'))).toBe(true);

    const photoCall = calls.find((call) => call.path.endsWith('/proof-photo'))!;
    expect(photoCall.body).toBeInstanceOf(FormData);
    expect(photoCall.headers['Content-Type']).toBeUndefined();
    const form = photoCall.body as FormData;
    expect(form.get('payload')).toContain('"stage":"pickup"');
    const files = form.getAll('files');
    expect(files).toHaveLength(1);
    expect((files[0] as File).name).toBe('pickup.jpg');
  });

  it('keeps transient failures pending, marks permanent 4xx failures for review and retries them with the same key', async () => {
    const store = createMemoryDeliveryOfflineQueueStore();
    const queue = new DeliveryOfflineQueue({ store, now: new ManualClock().now, random: () => 0.5 });
    const action = await queue.enqueue({
      scope: 'rider_1',
      kind: 'status',
      path: '/rider/jobs/job_1/arrived-drop',
      body: { lat: 12.935, lng: 77.624, accuracyM: 7 },
    });
    let mode: '503' | '409' | 'ok' = '503';
    const keys: string[] = [];
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init: RequestInit = {}) => {
      keys.push((init.headers as Record<string, string>)['Idempotency-Key']);
      if (mode === '503') return jsonResponse(503, { message: 'Service warming up' });
      if (mode === '409') {
        return jsonResponse(409, { message: 'Job changed while offline', code: 'JOB_STATUS_CONFLICT' });
      }
      return jsonResponse(200, { ok: true });
    });
    const options = {
      scope: 'rider_1',
      baseUrl: 'https://api.example.test/api/v1',
      fetchImpl,
      isOnline: () => true,
    };

    const transient = await queue.flush(options);
    expect(transient).toMatchObject({
      synced: 0,
      failed: 0,
      pending: 1,
      firstError: 'Service warming up',
    });
    let rows = await queue.list('rider_1');
    expect(rows[0]).toMatchObject({ status: 'pending', attempts: 1, lastStatusCode: 503 });

    mode = '409';
    const permanent = await queue.flush(options);
    expect(permanent).toMatchObject({
      synced: 0,
      failed: 1,
      pending: 0,
      failedQueued: 1,
      firstError: 'Job changed while offline',
    });
    rows = await queue.list('rider_1');
    expect(rows[0]).toMatchObject({ status: 'failed', attempts: 2, lastStatusCode: 409 });

    // Failed rows are not auto-replayed.
    mode = 'ok';
    const skipped = await queue.flush(options);
    expect(skipped).toMatchObject({ synced: 0, pending: 0, failedQueued: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    // Explicit review/retry reuses the same idempotency key.
    const retried = await queue.retryFailed(action.id);
    expect(retried).toMatchObject({
      id: action.id,
      status: 'pending',
      idempotencyKey: action.idempotencyKey,
    });
    const done = await queue.flush(options);
    expect(done).toMatchObject({ synced: 1, pending: 0, failedQueued: 0 });
    expect(keys).toEqual([action.idempotencyKey, action.idempotencyKey, action.idempotencyKey]);
    expect(await queue.list('rider_1')).toEqual([]);
    expect(await queue.retryFailed('missing')).toBeNull();
  });

  it('skips replay while offline and guards against concurrent flushes for the same queue scope', async () => {
    const store = createMemoryDeliveryOfflineQueueStore();
    const queue = new DeliveryOfflineQueue({ store, now: new ManualClock().now, random: () => 0.5 });
    await queue.enqueue({
      scope: 'rider_1',
      kind: 'status',
      path: '/rider/jobs/job_1/arrived-pickup',
      body: { lat: 12.97, lng: 77.59 },
    });
    const never = vi.fn(async () => jsonResponse(200, { ok: true }));
    const offline = await queue.flush({ scope: 'rider_1', fetchImpl: never, isOnline: () => false });
    expect(offline).toMatchObject({ online: false, skippedOffline: true, pending: 1, synced: 0 });
    expect(never).not.toHaveBeenCalled();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slowFetch = vi.fn(async () => {
      await gate;
      return jsonResponse(200, { ok: true });
    });
    const options = { scope: 'rider_1', fetchImpl: slowFetch, isOnline: () => true };
    const first = queue.flush(options);
    const concurrent = await queue.flush(options);
    expect(concurrent).toMatchObject({ inProgress: true, synced: 0, pending: 1 });
    release();
    const finished = await first;
    expect(finished).toMatchObject({ synced: 1, pending: 0 });
    expect(slowFetch).toHaveBeenCalledTimes(1);
  });
});

describe('delivery offline reconnect controller (Chunk 4.7)', () => {
  it('queues while offline, auto-replays on the online event and exposes reconnect state', async () => {
    const store = createMemoryDeliveryOfflineQueueStore();
    const queue = new DeliveryOfflineQueue({ store, now: new ManualClock().now, random: () => 0.5 });
    const target = new FakeOnlineTarget();
    let online = false;
    const onSynced = vi.fn();
    const fetchImpl = vi.fn(async () => jsonResponse(200, { ok: true }));
    const controller = new DeliveryOfflineQueueController({
      queue,
      scope: 'rider_1',
      isOnline: () => online,
      target,
      onSynced,
      flushOptions: {
        baseUrl: 'https://api.example.test/api/v1',
        fetchImpl,
        isOnline: () => online,
      },
    });

    controller.start();
    await waitFor(() => controller.getSnapshot().online === false);
    const queued = await controller.enqueue({
      kind: 'otp',
      path: '/rider/jobs/job_1/pickup-verify',
      body: { otp: '4821' },
    });
    expect(queued.idempotencyKey).toMatch(/^delivery-offline-/);
    expect(controller.getSnapshot()).toMatchObject({
      online: false,
      pending: 1,
      failed: 0,
      syncing: false,
      lastSynced: 0,
    });
    expect(fetchImpl).not.toHaveBeenCalled();

    online = true;
    target.emit('online');
    await waitFor(
      () => controller.getSnapshot().pending === 0 && controller.getSnapshot().lastSynced === 1,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({
      online: true,
      pending: 0,
      failed: 0,
      syncing: false,
      lastSynced: 1,
    });
    expect(controller.getSnapshot().lastError).toBeUndefined();
    expect(onSynced).toHaveBeenCalledWith(expect.objectContaining({ synced: 1 }));

    online = false;
    target.emit('offline');
    expect(controller.getSnapshot().online).toBe(false);

    controller.stop();
    online = true;
    target.emit('online');
    expect(controller.getSnapshot().online).toBe(false);

    // Failed queue rows are counted for the banner/review surface.
    const failedStore = createMemoryDeliveryOfflineQueueStore();
    const failedQueue = new DeliveryOfflineQueue({ store: failedStore, now: new ManualClock().now });
    const failedAction = await failedQueue.enqueue({
      scope: 'rider_1',
      kind: 'status',
      path: '/rider/jobs/job_1/arrived-drop',
      body: { lat: 12.93, lng: 77.62 },
    });
    await failedQueue.flush({
      scope: 'rider_1',
      isOnline: () => true,
      fetchImpl: async () => jsonResponse(422, { message: 'Outside arrival geofence' }),
    });
    const failedController = new DeliveryOfflineQueueController({
      queue: failedQueue,
      scope: 'rider_1',
      isOnline: () => true,
      target: new FakeOnlineTarget(),
    });
    failedController.start();
    await waitFor(() => failedController.getSnapshot().failed === 1);
    expect(failedController.getSnapshot()).toMatchObject({ pending: 0, failed: 1 });
    await failedController.discard(failedAction.id);
    await waitFor(() => failedController.getSnapshot().failed === 0);
    failedController.stop();
  });
});
