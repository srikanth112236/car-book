import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { MarketplaceMessagingService } from './marketplace-messaging.service';

function chain(result: any) {
  const q: any = { sort: () => q, limit: () => q, select: () => q, lean: async () => result };
  return q;
}

const booking = {
  _id: 'bk1',
  bookingNumber: 'BK-MSG-1',
  companyId: 'comp_tenant',
  sellerId: 'SEL-1',
  customerId: 'cust1',
  marketplace: true,
  status: 'Pending',
};
const customer = { _id: 'cust1', name: 'Asha Rao', phone: '+91 98765 43210' };
const seller = {
  sellerId: 'SEL-1',
  displayName: 'Demo Fleet Co',
  ownerCompanyId: 'comp_tenant',
  vendorUserIds: ['user-vendor-1'],
};
const vendorUser = { sub: 'user-vendor-1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN' } as any;
const platformUser = { sub: 'user-super-1', companyId: 'platform_global', role: 'SUPERADMIN', isPlatformSuperAdmin: true } as any;

function makeService(overrides: Record<string, any> = {}) {
  const messageRows = overrides.messages ?? [
    {
      _id: 'm1',
      senderRole: 'customer',
      senderName: 'Asha Rao',
      body: 'Is early pickup possible?',
      createdAt: new Date('2026-12-18T10:00:00.000Z'),
      readByCustomerAt: new Date('2026-12-18T10:00:00.000Z'),
    },
    {
      _id: 'm2',
      senderRole: 'seller',
      senderName: 'Demo Fleet Co',
      body: 'Yes, 8 AM works.',
      createdAt: new Date('2026-12-18T10:05:00.000Z'),
      readBySellerAt: new Date('2026-12-18T10:05:00.000Z'),
    },
  ];
  const bookings = {
    findOne: jest.fn(() => chain(overrides.booking === null ? null : overrides.booking ?? booking)),
  };
  const customers = {
    findOne: jest.fn(() => chain(overrides.customer === null ? null : overrides.customer ?? customer)),
  };
  const sellers = {
    find: jest.fn(() => chain(overrides.sellerRows ?? [seller])),
    findOne: jest.fn(() => chain(overrides.seller === null ? null : overrides.seller ?? seller)),
  };
  const rows = messageRows.map((row: any) => ({ ...row }));
  const messages = {
    find: jest.fn(() => chain(rows)),
    updateMany: jest.fn(async (filter: any, update: any) => {
      let modified = 0;
      for (const row of rows) {
        if (filter.senderRole?.$ne && row.senderRole === filter.senderRole.$ne) continue;
        const readField = filter.readByCustomerAt?.$exists === false
          ? 'readByCustomerAt'
          : filter.readBySellerAt?.$exists === false
            ? 'readBySellerAt'
            : null;
        if (!readField) continue;
        if (filter.readByCustomerAt?.$exists === false && row.readByCustomerAt) continue;
        if (filter.readBySellerAt?.$exists === false && row.readBySellerAt) continue;
        row[readField] = update.$set[readField];
        modified += 1;
      }
      return { modifiedCount: modified };
    }),
    create: jest.fn(async (doc: any) => ({ _id: 'm-new', ...doc })),
    aggregate: jest.fn(async () => overrides.aggregate ?? [{ _id: 'bk1', count: 2 }]),
  };
  const events = { publish: jest.fn() };
  const svc = new MarketplaceMessagingService(
    bookings as any,
    customers as any,
    sellers as any,
    messages as any,
    events as any,
  );
  return { svc, bookings, customers, sellers, messages, events };
}

describe('marketplace booking messaging (Phase 6)', () => {
  it('verifies booking number + phone for the public thread and marks seller messages read', async () => {
    const { svc, messages, bookings } = makeService();
    const thread = await svc.publicThread({ bookingNumber: 'BK-MSG-1', phone: '9876543210' });
    expect(bookings.findOne).toHaveBeenCalledWith({ bookingNumber: 'BK-MSG-1', marketplace: true });
    expect(messages.updateMany).toHaveBeenCalledWith(
      { bookingId: 'bk1', senderRole: { $ne: 'customer' }, readByCustomerAt: { $exists: false } },
      { $set: { readByCustomerAt: expect.any(Date) } },
    );
    expect(thread).toEqual(
      expect.objectContaining({
        bookingId: 'bk1',
        bookingNumber: 'BK-MSG-1',
        viewerRole: 'customer',
        canSend: true,
        otherPartyName: 'Demo Fleet Co',
        unreadCount: 0,
      }),
    );
    expect(thread.messages).toEqual([
      expect.objectContaining({
        id: 'm1',
        senderRole: 'customer',
        mine: true,
        readByOtherParty: false,
        body: 'Is early pickup possible?',
      }),
      expect.objectContaining({
        id: 'm2',
        senderRole: 'seller',
        mine: false,
        read: true,
        body: 'Yes, 8 AM works.',
      }),
    ]);
  });

  it('rejects public lookups with a wrong phone or unknown booking', async () => {
    const wrong = makeService({ customer: { ...customer, phone: '+91 90000 00000' } });
    await expect(
      wrong.svc.publicThread({ bookingNumber: 'BK-MSG-1', phone: '9876543210' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(wrong.messages.updateMany).not.toHaveBeenCalled();

    const missing = makeService({ booking: null });
    await expect(
      missing.svc.publicThread({ bookingNumber: 'BK-NOPE', phone: '9876543210' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('creates a customer message and publishes marketplace.message.sent only for the seller side', async () => {
    const { svc, messages, events } = makeService();
    const thread = await svc.publicSend({
      bookingNumber: 'BK-MSG-1',
      phone: '+91 98765 43210',
      message: '  Can we get a child seat?  ',
    });
    expect(messages.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_tenant',
        bookingId: 'bk1',
        bookingNumber: 'BK-MSG-1',
        sellerId: 'SEL-1',
        customerId: 'cust1',
        senderRole: 'customer',
        senderId: 'cust1',
        senderName: 'Asha Rao',
        body: 'Can we get a child seat?',
        readByCustomerAt: expect.any(Date),
      }),
    );
    expect(events.publish).toHaveBeenCalledWith(
      'marketplace.message.sent',
      'comp_tenant',
      expect.objectContaining({
        bookingId: 'bk1',
        bookingNumber: 'BK-MSG-1',
        sellerId: 'SEL-1',
        customerId: 'cust1',
        messageId: 'm-new',
        senderRole: 'customer',
        senderName: 'Asha Rao',
        message: 'Can we get a child seat?',
        excludeAudience: ['customer'],
        customerDeepLink: '/customer/marketplace/bk1',
        vendorDeepLink: '/vendor/bookings/bk1',
        summary: expect.stringContaining('New message from Asha Rao about booking BK-MSG-1'),
      }),
    );
    expect(thread.bookingNumber).toBe('BK-MSG-1');
  });

  it('scopes the portal thread to the owning customer', async () => {
    const { svc, bookings, customers } = makeService();
    const payload = { companyId: 'comp_tenant', sub: 'user-customer-1', email: 'asha@example.com' };
    const thread = await svc.customerThread(payload, 'BK-MSG-1');
    expect(thread.viewerRole).toBe('customer');
    expect(bookings.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        $or: expect.arrayContaining([{ bookingNumber: 'BK-MSG-1' }]),
        customerId: 'cust1',
        marketplace: true,
      }),
    );
    expect(customers.findOne).toHaveBeenCalled();

    const notMine = makeService({ booking: null });
    await expect(notMine.svc.customerThread(payload, 'BK-MSG-1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lets the seller reply, publishes for the customer side, and keeps platform admins read-only', async () => {
    const { svc, sellers, messages, events } = makeService();
    const thread = await svc.sellerSend(vendorUser, 'bk1', 'Sure, we will add one.');
    expect(sellers.find).toHaveBeenCalledWith({ vendorUserIds: 'user-vendor-1' });
    expect(messages.create).toHaveBeenCalledWith(
      expect.objectContaining({
        senderRole: 'seller',
        senderId: 'SEL-1',
        senderName: 'Demo Fleet Co',
        body: 'Sure, we will add one.',
        readBySellerAt: expect.any(Date),
      }),
    );
    expect(events.publish).toHaveBeenCalledWith(
      'marketplace.message.sent',
      'comp_tenant',
      expect.objectContaining({
        senderRole: 'seller',
        excludeAudience: ['seller'],
        customerDeepLink: '/customer/marketplace/bk1',
        summary: expect.stringContaining('New message from Demo Fleet Co about booking BK-MSG-1'),
      }),
    );
    expect(thread.viewerRole).toBe('seller');
    expect(thread.otherPartyName).toBe('Asha Rao');

    const admin = makeService();
    const adminThread = await admin.svc.sellerThread(platformUser, 'bk1');
    expect(adminThread.viewerRole).toBe('admin');
    expect(adminThread.canSend).toBe(false);
    expect(adminThread.messages.every((m: any) => m.mine === false)).toBe(true);
    expect(admin.messages.updateMany).not.toHaveBeenCalled();
    await expect(admin.svc.sellerSend(platformUser, 'bk1', 'admin note')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(admin.messages.create).not.toHaveBeenCalled();
  });

  it('validates message length and trims empty messages', async () => {
    const { svc, messages, events } = makeService();
    await expect(svc.sellerSend(vendorUser, 'bk1', '   ')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.sellerSend(vendorUser, 'bk1', 'x'.repeat(2001))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(messages.create).not.toHaveBeenCalled();
    expect(events.publish).not.toHaveBeenCalled();
  });

  it('returns unread message counts per booking for inbox badges', async () => {
    const { svc, messages } = makeService({ aggregate: [{ _id: 'bk1', count: 3 }] });
    const counts = await svc.unreadCounts(['bk1', 'bk2'], 'seller');
    expect(messages.aggregate).toHaveBeenCalledWith([
      {
        $match: {
          bookingId: { $in: ['bk1', 'bk2'] },
          senderRole: { $ne: 'seller' },
          readBySellerAt: { $exists: false },
        },
      },
      { $group: { _id: '$bookingId', count: { $sum: 1 } } },
    ]);
    expect(counts).toEqual({ bk1: 3 });
    expect(await svc.unreadCounts([], 'customer')).toEqual({});
    expect(messages.aggregate).toHaveBeenCalledTimes(1);
  });
});
