import { NotificationsService } from '../notifications/notifications.service';
import { MARKETPLACE_EVENTS } from './marketplace-events';

/**
 * Phase 0: proves the single notification subscriber wired to the domain event
 * bus writes an in-app notification for a marketplace booking event.
 */
function makeNotifications() {
  const handlers: Record<string, Array<(event: any) => Promise<void> | void>> = {};
  const events: any = {
    subscribe: jest.fn((type: string, handler: (event: any) => Promise<void> | void) => {
      (handlers[type] ||= []).push(handler);
      return () => undefined;
    }),
  };
  const chain = (value: any) => ({ select: () => ({ lean: async () => value }) });
  const model: any = {
    findOne: jest.fn(() => ({ lean: async () => null })),
    create: jest.fn(async (doc: any) => ({ _id: 'notif1', ...doc })),
    findById: jest.fn(async () => null),
  };
  const providers: Record<string, any> = {};
  for (const channel of ['in-app', 'email', 'sms', 'whatsapp', 'push']) {
    providers[channel] = { channel, send: jest.fn(async () => ({ delivered: true })) };
  }
  const realtime: any = {
    emitToCompany: jest.fn(),
    emitToUser: jest.fn(),
    emitToCustomerId: jest.fn(),
    disconnectUser: jest.fn(),
  };
  const queue: any = { enabled: false, enqueueNotification: jest.fn(async () => undefined) };
  const drivers: any = { findById: jest.fn(() => chain(null)) };
  const customers: any = { findOne: jest.fn(() => chain(null)) };
  const users: any = {
    find: jest.fn(() => chain([])),
    findOne: jest.fn(() => chain(null)),
    db: {
      collection: jest.fn(() => ({
        findOne: jest.fn(async () => ({ vendorUserIds: ['user-vendor-1'] })),
      })),
    },
  };
  const templateService: any = { renderForEvent: jest.fn(async () => null) };

  const svc = new NotificationsService(
    model,
    events,
    providers['in-app'],
    providers.email,
    providers.sms,
    providers.whatsapp,
    providers.push,
    realtime,
    queue,
    drivers,
    customers,
    users,
    templateService,
  );
  svc.onModuleInit();
  return { svc, events, handlers, model, realtime };
}

describe('marketplace events → notifications subscriber (Phase 0)', () => {
  it('subscribes once to the event bus wildcard', () => {
    const { events } = makeNotifications();
    const wildcardCalls = events.subscribe.mock.calls.filter(([type]: [string]) => type === '*');
    expect(wildcardCalls).toHaveLength(1);
  });

  it('writes in-app notifications for a marketplace booking request', async () => {
    const { handlers, model } = makeNotifications();
    const handler = handlers['*'][0];
    await handler({
      id: 'evt-1',
      type: MARKETPLACE_EVENTS.bookingRequested,
      companyId: 'comp_1',
      at: new Date().toISOString(),
      payload: {
        sellerId: 'SEL-1',
        bookingId: 'booking-1',
        bookingNumber: 'BK-1001',
        customerId: 'cust-1',
        message: 'New marketplace booking request',
      },
    });
    expect(model.create).toHaveBeenCalled();
    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_1',
        event: MARKETPLACE_EVENTS.bookingRequested,
      }),
    );
    // One notification for the tenant company target and one for the vendor user.
    expect(model.create).toHaveBeenCalledTimes(2);
  });

  it('does not write notifications for bus-only marketplace events', async () => {
    const { handlers, model } = makeNotifications();
    const handler = handlers['*'][0];
    await handler({
      id: 'evt-2',
      type: MARKETPLACE_EVENTS.listingCreated,
      companyId: 'comp_1',
      at: new Date().toISOString(),
      payload: { listingId: 'l1', sellerId: 'SEL-1' },
    });
    await handler({
      id: 'evt-3',
      type: MARKETPLACE_EVENTS.listingUpdated,
      companyId: 'comp_1',
      at: new Date().toISOString(),
      payload: { listingId: 'l1', sellerId: 'SEL-1' },
    });
    await handler({
      id: 'evt-4',
      type: MARKETPLACE_EVENTS.rideCreated,
      companyId: 'comp_1',
      at: new Date().toISOString(),
      payload: { rideId: 'r1', sellerId: 'SEL-1' },
    });
    expect(model.create).not.toHaveBeenCalled();
  });

  it('notifies only the other party when a marketplace booking message is sent', async () => {
    const { handlers, model } = makeNotifications();
    const handler = handlers['*'][0];
    await handler({
      id: 'evt-5',
      type: MARKETPLACE_EVENTS.messageSent,
      companyId: 'comp_1',
      at: new Date().toISOString(),
      payload: {
        bookingId: 'b1',
        bookingNumber: 'BK-1001',
        sellerId: 'SEL-1',
        customerId: 'cust-1',
        senderRole: 'customer',
        senderName: 'Asha Rao',
        summary: 'New message from Asha Rao about booking BK-1001: Hi',
        excludeAudience: ['customer'],
        customerDeepLink: '/customer/marketplace/b1',
        vendorDeepLink: '/vendor/bookings/b1',
      },
    });
    expect(model.create).toHaveBeenCalledTimes(1);
    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_1',
        event: MARKETPLACE_EVENTS.messageSent,
        userId: 'user-vendor-1',
        customerId: undefined,
        body: 'New message from Asha Rao about booking BK-1001: Hi',
      }),
    );
    expect(model.create.mock.calls[0][0].data.deepLink).toBe('/vendor/bookings/b1');
  });

  it('writes a customer in-app alert with the saved-searches deep link for a saved search match', async () => {
    const { handlers, model } = makeNotifications();
    const handler = handlers['*'][0];
    await handler({
      id: 'evt-7',
      type: MARKETPLACE_EVENTS.searchMatched,
      companyId: 'comp_1',
      at: new Date().toISOString(),
      payload: {
        customerId: 'cust-1',
        searchId: 's1',
        searchName: 'Bikes in Hyderabad',
        listingTitle: 'E2E Alert Bike',
        summary: 'New match for "Bikes in Hyderabad": E2E Alert Bike is now available in Hyderabad.',
        customerDeepLink: '/customer/marketplace/saved-searches',
      },
    });
    expect(model.create).toHaveBeenCalledTimes(1);
    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_1',
        event: MARKETPLACE_EVENTS.searchMatched,
        customerId: 'cust-1',
        body: 'New match for "Bikes in Hyderabad": E2E Alert Bike is now available in Hyderabad.',
      }),
    );
    expect(model.create.mock.calls[0][0].data.deepLink).toBe('/customer/marketplace/saved-searches');
  });
});
