import { TasksService } from './tasks.service';
import { notificationEventFor, NOTIFICATION_EVENTS } from './notification-events';

function model(rows: any[] = [], distinct: any[] = []) {
  const chain: any = {
    find: jest.fn(() => chain),
    limit: jest.fn(() => chain),
    lean: jest.fn(async () => rows),
    distinct: jest.fn(async () => distinct),
  };
  return chain;
}

function makeTasks(overrides: Record<string, any> = {}) {
  const followups = model(overrides.followups || []);
  const vehicles = model(overrides.vehicles || []);
  const drivers = model(overrides.drivers || []);
  const rides = model(overrides.rides || []);
  const bookings = model(overrides.bookings || []);
  bookings.db = { collection: () => ({ distinct: jest.fn(async () => ['comp1']) }) };
  const invoices = model(overrides.invoices || []);
  const subscriptions = model(overrides.subscriptions || []);
  const rewardTxns = model(overrides.rewardTxns || []);
  const events = { publish: jest.fn() };
  const rewards = { expirePoints: jest.fn() };
  const svc = new TasksService(
    followups as any,
    vehicles as any,
    drivers as any,
    rides as any,
    bookings as any,
    invoices as any,
    subscriptions as any,
    rewardTxns as any,
    events as any,
    rewards as any,
  );
  return { svc, events, bookings, invoices, subscriptions, rewardTxns, followups };
}

describe('Notification N5 scheduled tasks', () => {
  it('catalogues the N5 scheduled and domain events', () => {
    for (const key of [
      'booking.reminder',
      'invoice.overdue',
      'subscription.renewal_due',
      'contract.renewal_due',
      'maintenance.due',
      'incident.sla_breached',
      'reward.expiring',
    ]) {
      const def = notificationEventFor(key);
      expect(def).toBeTruthy();
      expect(def?.notifyOnPublish).toBe(true);
      expect(def?.domainEvent).toBe(true);
    }
    // no duplicate keys introduced
    const keys = NOTIFICATION_EVENTS.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('publishes deterministic booking reminders inside the horizon', async () => {
    const scheduledAt = new Date(Date.now() + 4 * 3600_000);
    const { svc, events, bookings } = makeTasks({
      bookings: [
        {
          _id: 'b1',
          companyId: 'comp1',
          bookingNumber: 'BK-9',
          scheduledAt,
          status: 'Confirmed',
          customerId: 'c1',
          branchId: 'br1',
          trip: { pickup: 'Hyderabad', drop: 'Bengaluru' },
        },
      ],
    });
    const result = await svc.bookingReminders('comp1');
    expect(result.notified).toBe(1);
    const [type, companyId, payload, id] = events.publish.mock.calls[0];
    expect(type).toBe('booking.reminder');
    expect(companyId).toBe('comp1');
    expect(payload).toMatchObject({
      bookingId: 'b1',
      bookingNumber: 'BK-9',
      customerId: 'c1',
      summary: expect.stringContaining('BK-9'),
    });
    expect(id).toBe(`booking-reminder:b1:${scheduledAt.toISOString()}`);
    expect(bookings.find).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp1',
        status: { $nin: ['Draft', 'Cancelled', 'Completed', 'No Show', 'Closed'] },
      }),
    );
  });

  it('publishes overdue invoice reminders with daily idempotency', async () => {
    const { svc, events } = makeTasks({
      invoices: [
        {
          _id: 'inv1',
          companyId: 'comp1',
          invoiceNumber: 'INV-1',
          balance: 1500,
          total: 2000,
          customerId: 'c1',
          bookingId: 'b1',
          branchId: 'br1',
        },
      ],
    });
    const result = await svc.invoicesOverdue('comp1');
    expect(result.notified).toBe(1);
    const [type, companyId, payload, id] = events.publish.mock.calls[0];
    expect(type).toBe('invoice.overdue');
    expect(companyId).toBe('comp1');
    expect(payload).toMatchObject({
      invoiceId: 'inv1',
      invoiceNumber: 'INV-1',
      customerId: 'c1',
      balance: 1500,
    });
    expect(id).toContain('invoice-overdue:inv1:');
  });

  it('publishes subscription renewal due reminders near period end', async () => {
    const currentPeriodEnd = new Date(Date.now() + 3 * 86400_000);
    const { svc, events, subscriptions } = makeTasks({
      subscriptions: [
        {
          _id: 'sub1',
          companyId: 'comp1',
          customerId: 'c1',
          planName: 'Executive Plan',
          status: 'Active',
          monthlyFee: 25000,
          currentPeriodEnd,
          branchId: 'br1',
        },
      ],
    });
    const result = await svc.subscriptionRenewals('comp1');
    expect(result.notified).toBe(1);
    const [type, companyId, payload, id] = events.publish.mock.calls[0];
    expect(type).toBe('subscription.renewal_due');
    expect(companyId).toBe('comp1');
    expect(payload).toMatchObject({
      subscriptionId: 'sub1',
      customerId: 'c1',
      planName: 'Executive Plan',
      summary: expect.stringContaining('renews in'),
    });
    expect(id).toBe(`subscription-renewal:sub1:${currentPeriodEnd.toISOString().slice(0, 10)}`);
    expect(subscriptions.find).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'comp1', status: 'Active' }),
    );
  });

  it('groups expiring reward points by customer before publishing reminders', async () => {
    const expiresAt = new Date(Date.now() + 5 * 86400_000);
    const { svc, events } = makeTasks({
      rewardTxns: [
        { companyId: 'comp1', customerId: 'c1', points: 100, expiresAt },
        { companyId: 'comp1', customerId: 'c1', points: 50, expiresAt },
        { companyId: 'comp1', customerId: 'c2', points: 20, expiresAt },
      ],
    });
    const result = await svc.rewardsExpiring('comp1');
    expect(result.notified).toBe(2);
    expect(events.publish).toHaveBeenCalledTimes(2);
    const first = events.publish.mock.calls[0];
    expect(first[0]).toBe('reward.expiring');
    expect(first[2]).toMatchObject({ customerId: 'c1', points: 150 });
  });

  it('global wrappers scan tenant company ids through the tasks event bus', async () => {
    const { svc, events } = makeTasks({
      bookings: [
        {
          _id: 'b2',
          companyId: 'comp1',
          bookingNumber: 'BK-10',
          scheduledAt: new Date(Date.now() + 3600_000),
          status: 'Confirmed',
        },
      ],
    });
    const result = await svc.runGlobalBookingReminders();
    expect(result).toMatchObject({ notified: 1, companies: 1 });
    expect(events.publish).toHaveBeenCalledWith(
      'booking.reminder',
      'comp1',
      expect.objectContaining({ bookingId: 'b2' }),
      expect.stringContaining('booking-reminder:b2:'),
    );
  });
});
