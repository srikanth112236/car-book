import { describe, expect, it } from 'vitest';
import {
  DeliveryNotificationGate,
  DeliveryPushClient,
  normalizeDeliveryPushPayload,
  type DeliveryPushDropReason,
  type DeliveryPushEventTargetLike,
} from './delivery-notifications';

const NOW = Date.parse('2026-12-19T10:00:00.000Z');

function payload(overrides: Record<string, any> = {}) {
  return {
    notificationId: 'ntf_1',
    event: 'delivery.job.en_route_pickup',
    eventSeq: 1,
    title: 'Rider on the way',
    body: 'Your rider is heading to pickup.',
    deepLink: '/delivery/track/trk_1',
    priority: 'high',
    ...overrides,
  };
}

describe('delivery push payload normalization', () => {
  it('reads top-level or nested data fields and rejects payloads without notificationId/eventSeq', () => {
    expect(normalizeDeliveryPushPayload(payload())).toMatchObject({
      notificationId: 'ntf_1',
      event: 'delivery.job.en_route_pickup',
      eventSeq: 1,
      title: 'Rider on the way',
      priority: 'high',
      pushDataOnly: false,
      sound: false,
    });
    expect(
      normalizeDeliveryPushPayload({
        payload: {
          title: 'Parcel picked up',
          data: {
            notificationId: 'ntf_nested',
            event: 'delivery.job.picked_up',
            eventSeq: '4',
            sound: 'true',
            deepLink: '/delivery/track/trk_nested',
          },
        },
      }),
    ).toMatchObject({
      notificationId: 'ntf_nested',
      event: 'delivery.job.picked_up',
      eventSeq: 4,
      sound: true,
      deepLink: '/delivery/track/trk_nested',
      title: 'Parcel picked up',
    });
    expect(normalizeDeliveryPushPayload({ notificationId: 'x', event: 'e' })).toBeNull();
    expect(normalizeDeliveryPushPayload({ notificationId: 'x', eventSeq: 1 })).toBeNull();
    expect(normalizeDeliveryPushPayload({ event: 'e', eventSeq: 1 })).toBeNull();
    expect(normalizeDeliveryPushPayload({ notificationId: 'x', event: 'e', eventSeq: -1 })).toBeNull();
    expect(normalizeDeliveryPushPayload(null)).toBeNull();
  });
});

describe('delivery notification gate (Chunk 4.5)', () => {
  it('accepts increasing event sequences and drops duplicate notificationIds and stale sequences', () => {
    const gate = new DeliveryNotificationGate({ now: () => NOW });
    expect(gate.accept(payload({ notificationId: 'n1', eventSeq: 1 }))).toMatchObject({
      accepted: true,
    });
    // Same notificationId redelivered -> duplicate, even with a higher seq.
    expect(gate.accept(payload({ notificationId: 'n1', eventSeq: 2 }))).toEqual({
      accepted: false,
      reason: 'duplicate',
      notificationId: 'n1',
    });
    // New notificationId but an older sequence ("Rider on the way" after "Completed").
    expect(
      gate.accept(
        payload({
          notificationId: 'n0',
          event: 'delivery.job.in_transit',
          eventSeq: 1,
        }),
      ),
    ).toEqual({ accepted: false, reason: 'stale_seq', notificationId: 'n0' });
    expect(gate.accept(payload({ notificationId: 'n2', eventSeq: 2 }))).toMatchObject({
      accepted: true,
    });
    expect(gate.accept(payload({ notificationId: 'n3', eventSeq: 3 }))).toMatchObject({
      accepted: true,
    });
    expect(gate.lastSequence()).toBe(3);
    expect(gate.snapshot()).toEqual({
      accepted: 3,
      dropped: 2,
      byReason: { duplicate: 1, stale_seq: 1, expired: 0, invalid: 0 },
    });

    // Invalid payloads are counted without advancing the sequence.
    expect(gate.accept({ notificationId: 'bad' })).toEqual({ accepted: false, reason: 'invalid' });
    expect(gate.lastSequence()).toBe(3);
  });

  it('isolates sequence tracking per scope and drops expired offers without advancing the cursor', () => {
    const gate = new DeliveryNotificationGate({ now: () => NOW });
    expect(
      gate.accept(
        payload({
          notificationId: 'offer_1',
          event: 'delivery.offer.received',
          eventSeq: 5,
          expiresAt: new Date(NOW + 60_000).toISOString(),
        }),
        'rider_1',
      ),
    ).toMatchObject({ accepted: true });
    // Expired offer is dropped; cursor remains 5 so the next valid event can pass.
    expect(
      gate.accept(
        payload({
          notificationId: 'offer_2',
          event: 'delivery.offer.received',
          eventSeq: 6,
          expiresAt: new Date(NOW - 1).toISOString(),
        }),
        'rider_1',
      ),
    ).toEqual({ accepted: false, reason: 'expired', notificationId: 'offer_2' });
    expect(gate.lastSequence('rider_1')).toBe(5);
    expect(gate.accept(payload({ notificationId: 'job_event', eventSeq: 1 }), 'job_1')).toMatchObject({
      accepted: true,
    });
    expect(gate.accept(payload({ notificationId: 'offer_3', eventSeq: 6 }), 'rider_1')).toMatchObject({
      accepted: true,
    });
    expect(gate.snapshot().byReason.expired).toBe(1);
  });

  it('evicts the oldest seen notificationId once the window is full', () => {
    const gate = new DeliveryNotificationGate({ now: () => NOW, maxSeenIds: 10 });
    for (let i = 1; i <= 11; i += 1) {
      expect(gate.accept(payload({ notificationId: `n_${i}`, eventSeq: i })).accepted).toBe(true);
    }
    // Oldest id evicted from dedupe memory (still would be stale by seq).
    expect(gate.accept(payload({ notificationId: 'n_1', eventSeq: 12 }))).toMatchObject({
      accepted: true,
    });
  });
});

class FakeTarget implements DeliveryPushEventTargetLike {
  listeners = new Map<string, Set<(event: any) => void>>();
  addEventListener(type: string, listener: (event: any) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: any) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string, event: any): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

describe('delivery push client bridge', () => {
  it('bridges service worker + window push messages and reports dropped reasons', () => {
    const windowTarget = new FakeTarget();
    const serviceWorker = new FakeTarget();
    const accepted: string[] = [];
    const dropped: Array<{ reason: DeliveryPushDropReason; raw: any }> = [];
    const client = new DeliveryPushClient({
      scope: 'tracking',
      now: () => NOW,
      windowTarget,
      serviceWorker,
      onNotification: (item) => accepted.push(`${item.notificationId}:${item.eventSeq}`),
      onDropped: (reason, raw) => dropped.push({ reason, raw }),
    });
    client.start();
    serviceWorker.emit('message', {
      data: { type: 'WH_PUSH_RECEIVED', payload: payload({ notificationId: 'n1', eventSeq: 1 }) },
    });
    serviceWorker.emit('message', {
      data: { type: 'WH_PUSH_RECEIVED', payload: payload({ notificationId: 'n1', eventSeq: 1 }) },
    });
    windowTarget.emit('wh:push-received', {
      detail: payload({ notificationId: 'n0', eventSeq: 0 }),
    });
    windowTarget.emit('wh:push-received', {
      detail: payload({
        notificationId: 'offer_expired',
        event: 'delivery.offer.received',
        eventSeq: 5,
        expiresAt: new Date(NOW - 1).toISOString(),
      }),
    });
    windowTarget.emit('wh:push-received', {
      detail: payload({ notificationId: 'n2', event: 'delivery.job.picked_up', eventSeq: 2 }),
    });
    // Unrelated window messages are ignored.
    windowTarget.emit('message', { data: { type: 'OTHER', payload: {} } });

    expect(accepted).toEqual(['n1:1', 'n2:2']);
    expect(dropped.map((entry) => entry.reason)).toEqual(['duplicate', 'stale_seq', 'expired']);
    expect(client.stats()).toEqual({
      accepted: 2,
      dropped: 3,
      byReason: { duplicate: 1, stale_seq: 1, expired: 1, invalid: 0 },
    });

    client.stop();
    serviceWorker.emit('message', {
      data: { type: 'WH_PUSH_RECEIVED', payload: payload({ notificationId: 'n3', eventSeq: 3 }) },
    });
    expect(accepted).toEqual(['n1:1', 'n2:2']);
  });
});
