import { createInMemoryModel } from '../rides/ride-test.models';
import { RideCommunicationService } from '../safety/ride-communication.service';
import { RideSafetyService } from '../safety/ride-safety.service';
import { RideDisputeService } from '../disputes/ride-dispute.service';
import { RideFinanceSummaryService } from '../finance/ride-finance-summary.service';

const NOW = new Date('2026-12-22T07:00:00.000Z');
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1' } as any;

function dispatchMock() {
  return { dispatch: jest.fn(async () => ({ ok: true })) };
}

function seedActiveRide(rides: ReturnType<typeof createInMemoryModel>) {
  return rides.model.create({
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    status: 'in_progress',
    pickup: { lat: 17.44, lng: 78.44 },
    drop: { lat: 17.45, lng: 78.46 },
    assignment: { assignmentId: 'asg_1', riderId: 'rider_1', isActive: true },
    chatMessages: [],
    callSessions: [],
    safety: {},
    version: 2,
  });
}

describe('Phase 3 domain notification coverage', () => {
  it('dispatches a unified chat.message push to the other participant', async () => {
    const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
    const notifications = dispatchMock();
    const service = new RideCommunicationService(rides.model, undefined, notifications as any);
    await seedActiveRide(rides);
    const message = await service.sendCustomerMessage(
      CUSTOMER,
      'rd_1',
      { text: 'I am at the gate' },
      { now: NOW, env: { NODE_ENV: 'test' } },
    );
    expect(notifications.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'captain',
        principalId: 'rider_1',
        event: 'chat.message',
        data: { rideId: 'rd_1', messageId: message.messageId },
        dedupeKey: `chat:rd_1:${message.messageId}`,
        now: NOW,
      }),
    );
  });

  it('dispatches customer SOS acknowledgement + captain critical safety alert', async () => {
    const events = createInMemoryModel({ name: 'ride_safety_events', unique: [{ fields: ['eventId'] }] });
    const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
    const availabilities = createInMemoryModel({ name: 'rideravailability' });
    const notifications = dispatchMock();
    const service = new RideSafetyService(
      events.model,
      rides.model,
      availabilities.model,
      undefined,
      undefined,
      notifications as any,
    );
    await seedActiveRide(rides);
    await service.raiseCustomerSos(
      CUSTOMER,
      'rd_1',
      { lat: 17.441, lng: 78.441, accuracyM: 12, note: 'Wrong route' },
      { now: NOW, env: { NODE_ENV: 'test' } },
    );
    expect(notifications.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'customer',
        principalId: 'cust_1',
        event: 'safety.sos_acknowledged',
        data: expect.objectContaining({ rideId: 'rd_1' }),
        dedupeKey: 'safety:rd_1:sos_acknowledged',
        now: NOW,
      }),
    );
    expect(notifications.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'captain',
        principalId: 'rider_1',
        event: 'safety.sos_triggered',
        data: expect.objectContaining({ rideId: 'rd_1', actorRole: 'customer' }),
        dedupeKey: 'safety:rd_1:sos_triggered',
        now: NOW,
      }),
    );
  });

  it('notifies the assigned captain when a customer opens a dispute', async () => {
    const disputes = createInMemoryModel({ name: 'ride_disputes', unique: [{ fields: ['disputeId'] }] });
    const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
    const notifications = dispatchMock();
    const service = new RideDisputeService(
      disputes.model,
      rides.model,
      {} as any,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      notifications as any,
    );
    await rides.model.create({
      rideId: 'rd_1',
      companyId: 'comp_a',
      customerId: 'cust_1',
      status: 'completed',
      assignment: { assignmentId: 'asg_1', riderId: 'rider_1', isActive: false },
      fareSnapshot: { totalChargePaise: 10000 },
      timeline: [{ status: 'completed', at: NOW.toISOString() }],
      events: [{ seq: 1, type: 'ride.created', data: {}, sentAt: NOW.toISOString() }],
      version: 3,
      eventSequence: 1,
    });
    const opened = await service.openDispute(
      CUSTOMER,
      'rd_1',
      { reasonCode: 'fare_dispute', description: 'Extra waiting charge applied' },
      { now: NOW, env: { NODE_ENV: 'test' } },
    );
    expect(opened.ok).toBe(true);
    expect(notifications.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'captain',
        principalId: 'rider_1',
        event: 'dispute.opened',
        data: expect.objectContaining({ disputeId: opened.disputeId, rideId: 'rd_1' }),
        dedupeKey: `dispute:${opened.disputeId}:opened`,
        now: NOW,
      }),
    );
  });

  it('notifies the captain when an admin adjusts or penalises their earnings ledger', async () => {
    const financials = createInMemoryModel({ name: 'ride_financials' });
    const counters = createInMemoryModel({ name: 'ride_daily_counters' });
    const riders = createInMemoryModel({ name: 'riders' });
    const notifications = dispatchMock();
    const postedEntry = {
      entryId: 'mle_entry_1',
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'adjustment',
      amountPaise: 1000,
      direction: 'credit',
      balanceAfter: 1000,
      referenceType: 'adjustment',
      referenceId: 'adj_1',
      occurredAt: NOW,
      createdAt: NOW,
    };
    const ledger = {
      postEntry: jest.fn(async () => ({
        replayed: false,
        entry: postedEntry,
        balance: { payablePaise: 1000, duesPaise: 0, signedBalancePaise: 1000 },
      })),
    };
    const service = new RideFinanceSummaryService(
      financials.model,
      counters.model,
      ledger as any,
      {} as any,
      riders.model,
      undefined,
      undefined,
      undefined,
      notifications as any,
    );
    await riders.model.create({ companyId: 'comp_a', riderId: 'rider_1' });
    await service.adjustRiderLedger(
      { companyId: 'comp_a', sub: 'admin_1' } as any,
      'rider_1',
      { type: 'adjustment', amountPaise: 1000, reason: 'Goodwill correction' },
      { now: NOW },
    );
    expect(notifications.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'captain',
        principalId: 'rider_1',
        event: 'earnings.adjustment',
        data: expect.objectContaining({ entryId: 'mle_entry_1' }),
        dedupeKey: 'earnings:adjustment:mle_entry_1',
        now: NOW,
      }),
    );

    // Penalty type maps to earnings.penalty using the effective penalty reference id.
    ledger.postEntry.mockResolvedValueOnce({
      replayed: false,
      entry: { ...postedEntry, entryId: 'mle_entry_2', type: 'penalty', amountPaise: -500 },
      balance: { payablePaise: 500, duesPaise: 0, signedBalancePaise: 500 },
    });
    await service.adjustRiderLedger(
      { companyId: 'comp_a', sub: 'admin_1' } as any,
      'rider_1',
      { type: 'penalty', amountPaise: -500, reason: 'Policy penalty', referenceId: 'pen_9' },
      { now: NOW },
    );
    expect(notifications.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: 'captain',
        principalId: 'rider_1',
        event: 'earnings.penalty',
        data: expect.objectContaining({ penaltyId: 'pen_9', entryId: 'mle_entry_2' }),
        dedupeKey: 'earnings:penalty:pen_9',
      }),
    );
  });
});
