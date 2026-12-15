import { NotificationsService } from './notifications.service';

function chain(value: any) {
  return { select: () => ({ lean: async () => value }) };
}

function makeService() {
  const findChain: any = {
    sort: () => findChain,
    skip: () => findChain,
    limit: () => findChain,
    lean: async () => [{ _id: 'n1', channel: 'in-app', title: 'Hello' }],
  };
  const model: any = {
    find: jest.fn(() => findChain),
    findOne: jest.fn(() => ({ lean: async () => null })),
    findOneAndUpdate: jest.fn(async () => ({ _id: 'n1', readAt: new Date() })),
    updateMany: jest.fn(async () => ({ modifiedCount: 1 })),
    deleteMany: jest.fn(async () => ({ deletedCount: 2 })),
    countDocuments: jest.fn(async () => 4),
    create: jest.fn(async (doc: any) => ({ _id: 'notif1', ...doc })),
    findById: jest.fn(async () => null),
  };
  const events: any = { subscribe: jest.fn(() => () => undefined) };
  const providers: any = {};
  for (const channel of ['in-app', 'email', 'sms', 'whatsapp', 'push']) {
    providers[channel] = {
      channel,
      isConfigured: jest.fn(() => channel !== 'push'),
      send: jest.fn(async () => ({ delivered: true })),
    };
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
  const users: any = { find: jest.fn(() => chain([])), findOne: jest.fn(() => chain(null)) };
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
  return { svc, model, providers, realtime };
}

const user: any = {
  sub: '507f1f77bcf86cd799439013',
  companyId: 'comp1',
  allBranches: true,
  branchIds: [],
  permissions: ['notifications.view'],
};

describe('Notification N4 realtime layer', () => {
  it('emits notification:new with unread count to the targeted room only', async () => {
    const { svc, model, realtime } = makeService();
    const notification = (patch: Record<string, any> = {}) => ({
      _id: 'n1',
      companyId: 'comp1',
      status: 'pending',
      attempts: 0,
      channel: 'in-app',
      event: 'booking.confirmed',
      title: 'Booking confirmed',
      body: 'Body',
      data: { category: 'booking', templateKey: 'booking.confirmed' },
      createdAt: new Date(),
      save: jest.fn(async () => undefined),
      ...patch,
    });

    model.findById.mockResolvedValueOnce(notification({ userId: 'u1' }));
    await (svc as any).deliver('n1');
    expect(realtime.emitToUser).toHaveBeenCalledWith(
      'u1',
      'notification:new',
      expect.objectContaining({
        id: 'n1',
        event: 'booking.confirmed',
        channel: 'in-app',
        category: 'booking',
        templateKey: 'booking.confirmed',
        unreadCount: 4,
      }),
    );
    expect(realtime.emitToUser).toHaveBeenCalledWith(
      'u1',
      'notification',
      expect.objectContaining({ id: 'n1' }),
    );
    expect(realtime.emitToCompany).not.toHaveBeenCalled();
    expect(realtime.emitToCustomerId).not.toHaveBeenCalled();

    realtime.emitToUser.mockClear();
    model.findById.mockResolvedValueOnce(notification({ customerId: 'c1' }));
    await (svc as any).deliver('n1');
    expect(realtime.emitToCustomerId).toHaveBeenCalledWith(
      'c1',
      'notification:new',
      expect.objectContaining({ id: 'n1', unreadCount: 4 }),
    );
    expect(realtime.emitToCompany).not.toHaveBeenCalled();

    realtime.emitToCustomerId.mockClear();
    model.findById.mockResolvedValueOnce(notification());
    await (svc as any).deliver('n1');
    expect(realtime.emitToCompany).toHaveBeenCalledWith(
      'comp1',
      'notification:new',
      expect.objectContaining({ id: 'n1', unreadCount: 4 }),
    );
  });

  it('emits read, read-all and cleared events to the acting user room', async () => {
    const { svc, model, realtime } = makeService();
    await svc.markRead(user, 'n1');
    expect(realtime.emitToUser).toHaveBeenCalledWith(
      user.sub,
      'notification:read',
      expect.objectContaining({ id: 'n1', status: 'read', unreadCount: 4 }),
    );

    const listed = await svc.list(user, { status: 'read', limit: '10' });
    expect(listed.unreadCount).toBe(4);
    const filter = model.find.mock.calls[0][0];
    expect(filter.channel).toBe('in-app');
    expect(filter.status).toBe('read');
    // unread badge query must not inherit status=read.
    const countFilters = model.countDocuments.mock.calls.map((call: any[]) => call[0]);
    expect(countFilters.some((f: any) => f.status && f.status.$ne === 'read')).toBe(true);

    realtime.emitToUser.mockClear();
    await svc.markAllRead(user);
    expect(model.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'in-app', status: { $ne: 'read' } }),
      expect.any(Object),
    );
    expect(realtime.emitToUser).toHaveBeenCalledWith(
      user.sub,
      'notification:read_all',
      expect.objectContaining({ success: true, unreadCount: 0 }),
    );

    realtime.emitToUser.mockClear();
    await svc.clearRead(user);
    expect(realtime.emitToUser).toHaveBeenCalledWith(
      user.sub,
      'notification:cleared',
      expect.objectContaining({ success: true, cleared: 2 }),
    );
  });

  it('filters notification centre lists by channel, category and search', async () => {
    const { svc, model } = makeService();
    await svc.list(user, { category: 'booking', search: 'BK-9', channel: 'all' });
    const filter = model.find.mock.calls[0][0];
    expect(filter.channel).toBeUndefined();
    const and = JSON.stringify(filter.$and);
    expect(and).toContain('booking.confirmed');
    expect(and).toContain('BK-9');
    expect(filter.$and.some((clause: any) => clause.$or?.some((row: any) => row.title?.$regex))).toBe(
      true,
    );
  });
});
