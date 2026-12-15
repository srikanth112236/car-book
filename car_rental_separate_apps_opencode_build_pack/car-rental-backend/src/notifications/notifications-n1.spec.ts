import { BadRequestException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';

function chain(value: any) {
  return { select: () => ({ lean: async () => value }) };
}

function makeService() {
  const model: any = {
    findOne: jest.fn(() => ({ lean: async () => null })),
    create: jest.fn(async (doc: any) => ({ _id: 'notif1', ...doc })),
    findById: jest.fn(async () => null),
  };
  const events: any = { subscribe: jest.fn(() => () => undefined) };
  const providers: any = {};
  for (const channel of ['in-app', 'email', 'sms', 'whatsapp', 'push']) {
    providers[channel] = { channel, send: jest.fn(async () => ({ delivered: true })) };
  }
  const realtime: any = {
    emitToCompany: jest.fn(),
    emitToUser: jest.fn(),
    emitToCustomerId: jest.fn(),
    disconnectUser: jest.fn(),
  };
  const queue: any = { enabled: true, enqueueNotification: jest.fn(async () => undefined) };
  const drivers: any = { findById: jest.fn(() => chain(null)) };
  const customers: any = { findOne: jest.fn(() => chain(null)) };
  const users: any = {
    find: jest.fn(() => chain([])),
    findOne: jest.fn(() => chain(null)),
  };
  const templateService: any = {
    renderForEvent: jest.fn(async () => null),
  };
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
  return { svc, model, providers, realtime, queue, drivers, customers, users, templateService };
}

describe('NotificationsService N1 foundation', () => {
  it('rejects unknown event templates but accepts every catalogued missing event', async () => {
    const { svc, model } = makeService();
    await expect(
      svc.notify('comp1', { event: 'not.a.real.event', title: 'Nope', internal: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(model.create).not.toHaveBeenCalled();

    const previouslyDropped = [
      'driver.accepted',
      'driver.arrived',
      'ride.started',
      'subscription.created',
      'subscription.assigned',
      'subscription.handover_completed',
      'subscription.return_requested',
      'subscription.return_processed',
      'review.requested',
      'quote.sent',
      'quote.accepted',
      'refund.requested',
      'refund.approved',
      'payment.refunded',
      'inspection.submitted',
      'inspection.approved',
      'inspection.rejected',
      'contract.signed',
      'support.new_ticket',
    ];
    for (const key of previouslyDropped) {
      await expect(
        svc.notify('comp1', { event: key, title: 'Test', body: 'Body', internal: true }),
      ).resolves.toBeTruthy();
    }
    expect(model.create).toHaveBeenCalledTimes(previouslyDropped.length);
  });

  it('rejects unknown channels', async () => {
    const { svc } = makeService();
    await expect(
      svc.notify('comp1', {
        event: 'manual',
        channel: 'carrier-pigeon',
        title: 'Test',
        internal: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('normalizes deep links, template metadata and summary into notification data', async () => {
    const { svc, model } = makeService();
    await svc.notify('comp1', {
      event: 'booking.confirmed',
      title: 'Booking confirmed',
      body: 'Booking BK-1 confirmed',
      htmlBody: '<p>Booking BK-1 confirmed</p>',
      data: { bookingId: 'b1', bookingNumber: 'BK-1' },
      internal: true,
    });
    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'booking.confirmed',
        htmlBody: '<p>Booking BK-1 confirmed</p>',
        data: expect.objectContaining({
          deepLink: '/admin/bookings/b1',
          templateKey: 'booking.confirmed',
          category: 'booking',
          summary: 'Booking BK-1 confirmed',
          bookingId: 'b1',
        }),
      }),
    );
  });

  it('stays idempotent when two writers race on the unique idempotency index', async () => {
    const { svc, model } = makeService();
    const existing = { _id: 'existing', companyId: 'comp1', idempotencyKey: 'k1' };
    model.findOne
      .mockReturnValueOnce({ lean: async () => null })
      .mockReturnValueOnce({ lean: async () => existing });
    model.create.mockRejectedValueOnce({ code: 11000 });
    const result = await svc.notify('comp1', {
      event: 'manual',
      title: 'Duplicate',
      idempotencyKey: 'k1',
      internal: true,
    });
    expect(result).toBe(existing);
    expect(model.create).toHaveBeenCalledTimes(1);
  });

  it('targets realtime delivery to user or customer rooms without leaking to the company room', async () => {
    const { svc, model, providers, realtime } = makeService();
    const notification = (patch: Record<string, any>) => ({
      _id: 'n1',
      companyId: 'comp1',
      status: 'pending',
      attempts: 0,
      channel: 'in-app',
      title: 'Title',
      body: 'Body',
      data: {},
      save: jest.fn(async () => undefined),
      ...patch,
    });

    model.findById.mockResolvedValueOnce(notification({ userId: 'u1' }));
    await (svc as any).deliver('n1');
    expect(providers['in-app'].send).toHaveBeenCalledTimes(1);
    expect(realtime.emitToUser).toHaveBeenCalledWith('u1', 'notification', expect.objectContaining({ event: undefined, title: 'Title' }));
    expect(realtime.emitToCompany).not.toHaveBeenCalled();

    realtime.emitToUser.mockClear();
    model.findById.mockResolvedValueOnce(notification({ customerId: 'c1' }));
    await (svc as any).deliver('n1');
    expect(realtime.emitToCustomerId).toHaveBeenCalledWith('c1', 'notification', expect.any(Object));
    expect(realtime.emitToCompany).not.toHaveBeenCalled();

    realtime.emitToCustomerId.mockClear();
    model.findById.mockResolvedValueOnce(notification({}));
    await (svc as any).deliver('n1');
    expect(realtime.emitToCompany).toHaveBeenCalledWith('comp1', 'notification', expect.any(Object));
  });

  it('fans out mapped events by audience with distinct idempotency keys', async () => {
    const { svc, drivers, users } = makeService();
    const notifySpy = jest.spyOn(svc, 'notify').mockResolvedValue({ _id: 'x' } as any);
    const event = (type: string, payload: Record<string, any>, id = `evt-${type}`) => ({
      id,
      type,
      companyId: 'comp1',
      at: new Date().toISOString(),
      payload,
    });

    await (svc as any).fromEvent(
      event('driver.accepted', {
        bookingId: 'b1',
        customerId: 'c1',
        driverId: '507f1f77bcf86cd799439011',
        summary: 'Driver accepted the trip',
      }),
    );
    expect(notifySpy).toHaveBeenCalledTimes(2);
    const keys = notifySpy.mock.calls.map((call: any[]) => call[1].idempotencyKey);
    expect(keys).toEqual(
      expect.arrayContaining(['evt:evt-driver.accepted:company', 'evt:evt-driver.accepted:customer:c1']),
    );
    expect(
      notifySpy.mock.calls.every((call: any[]) => call[1].title === 'Driver accepted the trip'),
    ).toBe(true);

    notifySpy.mockClear();
    drivers.findById.mockReturnValue(chain({ userId: 'u-driver' }));
    await (svc as any).fromEvent(
      event('driver.assigned', {
        bookingId: 'b1',
        customerId: 'c1',
        driverId: '507f1f77bcf86cd799439011',
        summary: 'Driver assigned to BK-1',
      }),
    );
    expect(notifySpy).toHaveBeenCalledTimes(3);
    expect(notifySpy).toHaveBeenCalledWith(
      'comp1',
      expect.objectContaining({
        event: 'driver.assigned',
        userId: 'u-driver',
        idempotencyKey: 'evt:evt-driver.assigned:user:u-driver',
      }),
    );
    expect(notifySpy).toHaveBeenCalledWith(
      'comp1',
      expect.objectContaining({ customerId: 'c1', idempotencyKey: 'evt:evt-driver.assigned:customer:c1' }),
    );
    expect(notifySpy).toHaveBeenCalledWith(
      'comp1',
      expect.objectContaining({ userId: undefined, customerId: undefined, idempotencyKey: 'evt:evt-driver.assigned:company' }),
    );

    notifySpy.mockClear();
    users.find.mockReturnValue(chain([{ _id: 'ops1' }, { _id: 'ops2' }]));
    await (svc as any).fromEvent(
      event('driver.sos', { bookingId: 'b1', branchId: 'br1', summary: 'SOS' }),
    );
    expect(notifySpy).toHaveBeenCalledTimes(2);
    expect(notifySpy).toHaveBeenCalledWith(
      'comp1',
      expect.objectContaining({
        event: 'driver.sos',
        userId: 'ops1',
        idempotencyKey: 'evt:evt-driver.sos:user:ops1',
      }),
    );
  });

  it('skips ignored and direct-only events in the event subscriber', async () => {
    const { svc } = makeService();
    const notifySpy = jest.spyOn(svc, 'notify').mockResolvedValue({ _id: 'x' } as any);
    for (const type of ['booking.handover_updated', 'booking.message', 'subscription.created', 'support.new_ticket']) {
      await (svc as any).fromEvent({
        id: `evt-${type}`,
        type,
        companyId: 'comp1',
        at: new Date().toISOString(),
        payload: { bookingId: 'b1', customerId: 'c1', subscriptionId: 's1' },
      });
    }
    expect(notifySpy).not.toHaveBeenCalled();
  });

  it('uses the rendered tenant/platform template when available for event notifications', async () => {
    const { svc, templateService } = makeService();
    templateService.renderForEvent.mockResolvedValue({
      title: 'Custom lead title',
      body: 'Rendered body for Asha',
      deepLink: '/admin/leads/l1',
    });
    const notifySpy = jest.spyOn(svc, 'notify').mockResolvedValue({ _id: 'x' } as any);
    await (svc as any).fromEvent({
      id: 'evt-template',
      type: 'lead.created',
      companyId: 'comp1',
      at: new Date().toISOString(),
      payload: { leadId: 'l1', leadNumber: 'LD-1', name: 'Asha', summary: 'Raw summary' },
    });
    expect(templateService.renderForEvent).toHaveBeenCalledWith(
      'comp1',
      'lead.created',
      'in-app',
      expect.objectContaining({ leadId: 'l1' }),
      'en-IN',
    );
    expect(notifySpy).toHaveBeenCalledWith(
      'comp1',
      expect.objectContaining({
        title: 'Custom lead title',
        body: 'Rendered body for Asha',
        data: expect.objectContaining({ deepLink: '/admin/leads/l1' }),
      }),
    );
  });
});
