import { RideFeedbackService } from './ride-feedback.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-22T07:00:00.000Z');
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1' } as any;

describe('RideFeedbackService milestone outbox wiring (Phase 3)', () => {
  it('appends a rating.submitted event when a customer rates a completed ride', async () => {
    const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
    const riders = createInMemoryModel({
      name: 'riders',
      unique: [{ fields: ['companyId', 'riderId'] }],
    });
    const audit = { write: jest.fn(async () => undefined) };
    const outbox = {
      appendEvent: jest.fn(async (input: any) => ({
        event: { ...input },
        duplicate: false,
        created: true,
      })),
    };
    const service = new RideFeedbackService(
      rides.model as any,
      riders.model as any,
      audit as any,
      outbox as any,
    );
    await rides.model.create({
      rideId: 'rd_rate_1',
      companyId: 'comp_a',
      customerId: 'cust_1',
      status: 'completed',
      paymentStatus: 'paid',
      completedAt: NOW,
      fareSnapshot: { totalChargePaise: 7400, currency: 'INR' },
      assignment: { assignmentId: 'asg_1', riderId: 'rider_1', isActive: false },
      version: 4,
    });
    await riders.model.create({
      companyId: 'comp_a',
      riderId: 'rider_1',
      rating: 4.5,
      ratingCount: 2,
    });

    const ack = await service.rateRide(CUSTOMER, 'rd_rate_1', { rating: 5 }, { now: NOW });
    expect(ack).toMatchObject({ ok: true, rideId: 'rd_rate_1', status: 'rated' });
    expect(outbox.appendEvent).toHaveBeenCalledTimes(1);
    const input = outbox.appendEvent.mock.calls[0][0];
    expect(input).toMatchObject({
      companyId: 'comp_a',
      type: 'rating.submitted',
      payload: {
        rideId: 'rd_rate_1',
        riderId: 'rider_1',
        customerId: 'cust_1',
        service: 'ride',
        rating: 5,
        ratedAt: NOW.toISOString(),
        completedAt: NOW.toISOString(),
      },
    });
    expect(input.eventId).toMatch(/^mev_[a-f0-9]{24}$/);
  });
});
