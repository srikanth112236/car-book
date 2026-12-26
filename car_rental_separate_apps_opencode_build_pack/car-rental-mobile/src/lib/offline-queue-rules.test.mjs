import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countOfflineQueue,
  discardFailedOfflineQueueActions,
  enqueueOfflineQueueAction,
  isOfflineLikeError,
  markOfflineQueueActionFailed,
  retryFailedOfflineQueueActions,
  sanitizeOfflineQueue,
} from './offline-queue-rules.ts';

test('offline queue enqueues, coalesces pending actions and keeps idempotency key', () => {
  const first = enqueueOfflineQueueAction(
    [],
    {
      kind: 'arrived-pickup',
      rideId: 'ride_1',
      body: { lat: 17.44, lng: 78.44 },
      idempotencyKey: 'idem-key-0001',
    },
    { id: 'oq_1', now: '2026-12-23T10:00:00.000Z' },
  );
  assert.equal(first.queue.length, 1);
  assert.equal(first.action.status, 'pending');
  assert.equal(first.action.id, 'oq_1');

  const retry = enqueueOfflineQueueAction(
    first.queue,
    {
      kind: 'arrived-pickup',
      rideId: 'ride_1',
      body: { lat: 17.45, lng: 78.45 },
      idempotencyKey: 'idem-key-0001',
    },
    { now: '2026-12-23T10:00:05.000Z' },
  );
  assert.equal(retry.queue.length, 1);
  assert.equal(retry.action.idempotencyKey, 'idem-key-0001');
  assert.deepEqual(retry.action.body, { lat: 17.45, lng: 78.45 });

  const failed = markOfflineQueueActionFailed(
    retry.queue,
    'oq_1',
    new Error('Offer expired'),
    '2026-12-23T10:00:10.000Z',
  );
  assert.deepEqual(countOfflineQueue(failed), { pending: 0, failed: 1, total: 1 });
  assert.equal(failed[0].status, 'failed');
  assert.equal(failed[0].lastError, 'Offer expired');

  const retried = retryFailedOfflineQueueActions(failed);
  assert.equal(retried[0].status, 'pending');
  assert.equal(retried[0].lastError, undefined);

  const discarded = discardFailedOfflineQueueActions(failed);
  assert.deepEqual(discarded, []);
});

test('offline queue sanitizes stored rows and detects network failures', () => {
  assert.deepEqual(sanitizeOfflineQueue('not-json'), []);
  assert.equal(sanitizeOfflineQueue(JSON.stringify([{ id: 'x' }])).length, 0);
  const rows = sanitizeOfflineQueue(
    JSON.stringify([
      {
        id: 'oq_2',
        kind: 'customer-cancel',
        rideId: 'ride_2',
        body: { reasonCode: 'changed_plan' },
        idempotencyKey: 'idem-key-0002',
        status: 'failed',
        attempts: 2,
        createdAt: '2026-12-23T10:00:00.000Z',
        updatedAt: '2026-12-23T10:00:00.000Z',
        lastError: 'Network request failed',
      },
    ]),
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'failed');
  assert.equal(isOfflineLikeError(new Error('Network request failed')), true);
  assert.equal(isOfflineLikeError({ status: 503, message: 'unavailable' }), true);
  assert.equal(isOfflineLikeError({ status: 409, message: 'Offer expired' }), false);
});
