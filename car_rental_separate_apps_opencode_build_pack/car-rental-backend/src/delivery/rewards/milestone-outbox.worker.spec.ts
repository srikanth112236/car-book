import { MilestoneOutboxWorkerService } from './milestone-outbox.worker';
import { RewardFakeModel } from './rewards-test.models';

function buildHarness() {
  const outbox = new RewardFakeModel([], {
    uniqueIndexes: [{ name: 'ux_milestone_outbox_event', fields: ['eventId'] }],
  });
  const engine = { processEvent: jest.fn(async () => ({ status: 'processed' })) };
  const metrics = { inc: jest.fn(() => 0), setGauge: jest.fn(() => 0) };
  const worker = new MilestoneOutboxWorkerService(
    outbox as any,
    engine as any,
    metrics as any,
  );
  return { worker, outbox, engine, metrics };
}

describe('MilestoneOutboxWorkerService (Phase 3)', () => {
  it('claims a due event, processes it and marks it processed', async () => {
    const h = buildHarness();
    const now = new Date();
    await h.outbox.create({
      eventId: 'evt_1',
      companyId: 'comp_a',
      type: 'trip.completed',
      payload: { riderId: 'rider_1' },
      status: 'pending',
      attempts: 0,
      nextAttemptAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const result = await h.worker.processBatch(10, now);
    expect(result).toEqual({ claimed: 1, processed: 1, failed: 0, deadLettered: 0 });
    expect(h.engine.processEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: 'evt_1',
        companyId: 'comp_a',
        type: 'trip.completed',
        payload: { riderId: 'rider_1' },
        attempts: 1,
      }),
      { now },
    );
    const row = h.outbox.rows[0];
    expect(row.status).toBe('processed');
    expect(row.processedAt).toEqual(now);
    expect(row.attempts).toBe(1);
    expect(row.lastError).toBeUndefined();
    expect(h.metrics.inc).toHaveBeenCalledWith('rewards_outbox_events_total', {
      result: 'processed',
      type: 'trip.completed',
    });

    // Nothing left to claim.
    const second = await h.worker.processBatch(10, now);
    expect(second).toEqual({ claimed: 0, processed: 0, failed: 0, deadLettered: 0 });
  });

  it('retries failures with exponential backoff and dead-letters after max attempts', async () => {
    const h = buildHarness();
    const now = new Date();
    h.engine.processEvent.mockRejectedValue(new Error('engine down'));
    await h.outbox.create({
      eventId: 'evt_fail',
      companyId: 'comp_a',
      type: 'trip.completed',
      payload: {},
      status: 'pending',
      attempts: 0,
      nextAttemptAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const first = await h.worker.processBatch(10, now);
    expect(first).toEqual({ claimed: 1, processed: 0, failed: 1, deadLettered: 0 });
    let row = h.outbox.rows[0];
    expect(row.status).toBe('failed');
    expect(row.attempts).toBe(1);
    expect(row.lastError).toBe('engine down');
    expect(row.nextAttemptAt.getTime()).toBe(now.getTime() + 5_000);
    expect(h.metrics.inc).toHaveBeenCalledWith('rewards_grant_failures_total', {
      type: 'trip.completed',
    });
    expect(h.metrics.setGauge).toHaveBeenCalledWith('rewards_outbox_lag_ms', expect.any(Number));

    // Not due yet -> not claimed.
    const early = await h.worker.processBatch(10, new Date(now.getTime() + 1_000));
    expect(early.claimed).toBe(0);

    // Due again -> attempts 2 with 10s backoff.
    const secondAt = new Date(now.getTime() + 6_000);
    const second = await h.worker.processBatch(10, secondAt);
    expect(second).toEqual({ claimed: 1, processed: 0, failed: 1, deadLettered: 0 });
    row = h.outbox.rows[0];
    expect(row.attempts).toBe(2);
    expect(row.nextAttemptAt.getTime()).toBe(secondAt.getTime() + 10_000);

    // Simulate reaching the max attempt ceiling.
    row.attempts = 4;
    row.status = 'failed';
    row.nextAttemptAt = new Date(secondAt.getTime() + 11_000);
    const finalAt = new Date(secondAt.getTime() + 12_000);
    const third = await h.worker.processBatch(10, finalAt);
    expect(third).toEqual({ claimed: 1, processed: 0, failed: 0, deadLettered: 1 });
    row = h.outbox.rows[0];
    expect(row.status).toBe('dead_letter');
    expect(row.attempts).toBe(5);
    expect(row.lastError).toBe('engine down');
    expect(h.metrics.inc).toHaveBeenCalledWith('rewards_outbox_events_total', {
      result: 'dead_letter',
      type: 'trip.completed',
    });
  });

  it('recovers stale processing rows and requeues them', async () => {
    const h = buildHarness();
    const now = new Date();
    await h.outbox.create({
      eventId: 'evt_stale',
      companyId: 'comp_a',
      type: 'trip.completed',
      payload: {},
      status: 'processing',
      attempts: 1,
      nextAttemptAt: now,
      createdAt: new Date(now.getTime() - 10 * 60_000),
      updatedAt: new Date(now.getTime() - 10 * 60_000),
    });
    const result = await h.worker.processBatch(10, now);
    expect(result).toEqual({ claimed: 1, processed: 1, failed: 0, deadLettered: 0 });
    expect(h.outbox.rows[0].status).toBe('processed');
    expect(h.outbox.rows[0].attempts).toBe(2);
  });
});
