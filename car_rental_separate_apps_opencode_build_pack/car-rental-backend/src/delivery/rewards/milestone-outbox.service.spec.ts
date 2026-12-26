import { MilestoneOutboxService } from './milestone-outbox.service';
import { RewardFakeModel } from './rewards-test.models';

describe('MilestoneOutboxService (Phase 3)', () => {
  it('appends deterministic events idempotently and returns existing on duplicate', async () => {
    const outbox = new RewardFakeModel([], {
      uniqueIndexes: [{ name: 'ux_milestone_outbox_event', fields: ['eventId'] }],
    });
    const service = new MilestoneOutboxService(outbox as any);
    const now = new Date('2026-12-22T06:00:00.000Z');

    const first = await service.appendEvent({
      eventId: 'evt_ride_1',
      companyId: 'comp_a',
      type: 'trip.completed',
      payload: { rideId: 'ride_1', riderId: 'rider_1' },
      now,
    });
    expect(first).toMatchObject({ duplicate: false, created: true });
    expect(first.event).toMatchObject({
      eventId: 'evt_ride_1',
      companyId: 'comp_a',
      type: 'trip.completed',
      status: 'pending',
      attempts: 0,
      nextAttemptAt: now,
      createdAt: now,
    });

    const second = await service.appendEvent({
      eventId: 'evt_ride_1',
      companyId: 'comp_a',
      type: 'trip.completed',
      payload: { rideId: 'ride_1', riderId: 'rider_1' },
      now: new Date(now.getTime() + 5_000),
    });
    expect(second).toMatchObject({ duplicate: true, created: false });
    expect(second.event.eventId).toBe('evt_ride_1');
    expect(outbox.rows).toHaveLength(1);

    const other = await service.appendEvent({
      companyId: 'comp_a',
      type: 'rating.submitted',
      payload: { rideId: 'ride_1', rating: 5 },
      now,
    });
    expect(other).toMatchObject({ duplicate: false, created: true });
    expect(other.event.eventId).toMatch(/^mev_/);
    expect(outbox.rows).toHaveLength(2);
  });

  it('requires companyId and event type', async () => {
    const outbox = new RewardFakeModel();
    const service = new MilestoneOutboxService(outbox as any);
    await expect(service.appendEvent({ companyId: '', type: 'trip.completed', payload: {} })).rejects.toThrow(
      'companyId is required',
    );
    await expect(service.appendEvent({ companyId: 'comp_a', type: '', payload: {} })).rejects.toThrow(
      'event type is required',
    );
  });
});
