import { BadRequestException } from '@nestjs/common';
import {
  DEFAULT_BOOKING_BUFFER_MINUTES,
  MAX_BOOKING_BUFFER_MINUTES,
  bookingBufferMinutes,
  isRangeAvailable,
} from './listing-availability';
import { MarketplaceCatalogService } from '../catalog/marketplace-catalog.service';

describe('booking turnaround buffer (Chunk 1.6)', () => {
  it('reads configurable buffer minutes with safe defaults/clamp', () => {
    expect(bookingBufferMinutes({})).toBe(DEFAULT_BOOKING_BUFFER_MINUTES);
    expect(bookingBufferMinutes({ MARKETPLACE_BOOKING_BUFFER_MINUTES: '30' })).toBe(30);
    expect(bookingBufferMinutes({ MARKETPLACE_BOOKING_BUFFER_MINUTES: '0' })).toBe(0);
    expect(bookingBufferMinutes({ MARKETPLACE_BOOKING_BUFFER_MINUTES: '-15' })).toBe(DEFAULT_BOOKING_BUFFER_MINUTES);
    expect(bookingBufferMinutes({ MARKETPLACE_BOOKING_BUFFER_MINUTES: 'abc' })).toBe(DEFAULT_BOOKING_BUFFER_MINUTES);
    expect(bookingBufferMinutes({ MARKETPLACE_BOOKING_BUFFER_MINUTES: '999' })).toBe(MAX_BOOKING_BUFFER_MINUTES);
  });

  const booking = { from: new Date('2027-02-10T04:30:00Z'), to: new Date('2027-02-10T08:30:00Z'), ref: 'BK-1' };

  it('blocks a slot inside the buffer after an existing booking returns', () => {
    // 15-minute gap after return: blocked with 60-min buffer, allowed with 0/15-min buffer.
    const from = new Date('2027-02-10T08:45:00Z');
    const to = new Date('2027-02-10T10:15:00Z');
    expect(isRangeAvailable({ blockedDates: [], busy: [booking], from, to, bufferMinutes: 60 }).available).toBe(false);
    expect(isRangeAvailable({ blockedDates: [], busy: [booking], from, to, bufferMinutes: 15 }).available).toBe(true);
    expect(isRangeAvailable({ blockedDates: [], busy: [booking], from, to }).available).toBe(true);
  });

  it('blocks a slot inside the buffer before the next pickup and allows exact boundary/outside', () => {
    const before = { from: new Date('2027-02-10T08:00:00Z'), to: new Date('2027-02-10T09:30:00Z') };
    expect(isRangeAvailable({ blockedDates: [], busy: [booking], ...before, bufferMinutes: 60 }).available).toBe(false);
    // Exactly 60 minutes before earlier pickup (09:30Z vs 10:30Z pickup) is allowed.
    const exact = { from: new Date('2027-02-10T08:00:00Z'), to: new Date('2027-02-10T09:30:00Z') };
    const shifted = { ...booking, from: new Date('2027-02-10T10:30:00Z'), to: new Date('2027-02-10T12:30:00Z') };
    expect(isRangeAvailable({ blockedDates: [], busy: [shifted], ...exact, bufferMinutes: 60 }).available).toBe(true);
    // One minute later ends inside the buffer -> blocked.
    const inside = { from: new Date('2027-02-10T08:00:00Z'), to: new Date('2027-02-10T09:31:00Z') };
    expect(isRangeAvailable({ blockedDates: [], busy: [shifted], ...inside, bufferMinutes: 60 }).available).toBe(false);
    // Exact boundary after return + buffer is allowed (half-open intervals).
    const boundaryAfter = { from: new Date('2027-02-10T09:30:00Z'), to: new Date('2027-02-10T11:00:00Z') };
    expect(isRangeAvailable({ blockedDates: [], busy: [booking], ...boundaryAfter, bufferMinutes: 60 }).available).toBe(true);
  });

  it('reports the conflicting buffered booking in busy and keeps blocked-date behavior', () => {
    const result = isRangeAvailable({
      blockedDates: ['2027-02-10'],
      busy: [booking],
      from: new Date('2027-02-10T08:45:00Z'),
      to: new Date('2027-02-10T10:15:00Z'),
      bufferMinutes: 60,
    });
    expect(result.available).toBe(false);
    expect(result.blocked).toEqual(['2027-02-10']);
    expect(result.busy).toEqual([expect.objectContaining({ ref: 'BK-1' })]);
    expect(Object.keys(result).sort()).toEqual(['available', 'blocked', 'busy']);
  });
});

function chain(result: any) {
  const q: any = {
    sort: () => q,
    skip: () => q,
    limit: () => q,
    select: () => q,
    lean: async () => result,
  };
  return q;
}

function catalogWithBooking(bookingRows: any[]) {
  const svc: any = Object.create(MarketplaceCatalogService.prototype);
  svc.tenants = { findOne: jest.fn(() => chain(null)) };
  svc.sellers = {
    find: jest.fn(() => chain([{ sellerId: 'SEL-1' }])),
    findOne: jest.fn(() => chain({ sellerId: 'SEL-1' })),
  };
  svc.listings = {
    find: jest.fn(() => chain([
      {
        _id: 'l1', listingId: 'LST-1', title: 'Innova', assetClass: 'car', sellerId: 'SEL-1',
        status: 'live', location: { city: 'Hyderabad' }, blockedDates: [], ratePlan: { dailyRate: 2500 },
        effectiveDailyRate: 2500,
      },
    ])),
    countDocuments: jest.fn(async () => 1),
    aggregate: jest.fn(async () => []),
    distinct: jest.fn(async () => []),
  };
  svc.bookings = { find: jest.fn(() => chain(bookingRows)) };
  return svc;
}

describe('catalog timestamp window + buffer integration (Chunk 1.6)', () => {
  const previous = process.env.MARKETPLACE_BOOKING_BUFFER_MINUTES;
  afterEach(() => {
    if (previous === undefined) delete process.env.MARKETPLACE_BOOKING_BUFFER_MINUTES;
    else process.env.MARKETPLACE_BOOKING_BUFFER_MINUTES = previous;
  });

  it('filters out listings whose requested window falls inside the turnaround buffer', async () => {
    process.env.MARKETPLACE_BOOKING_BUFFER_MINUTES = '60';
    const busyRows = [
      {
        marketplaceListingId: 'LST-1',
        scheduledAt: new Date('2027-02-10T04:30:00Z'),
        estimatedHours: 4,
        bookingNumber: 'BK-1',
      },
    ];
    const svc = catalogWithBooking(busyRows);
    // 15-minute gap after the existing booking returns at 08:30Z -> blocked by 60-min buffer.
    const blocked = await svc.list({
      companyId: 'comp_tenant',
      from: '2027-02-10T08:45:00+00:00',
      to: '2027-02-10T10:15:00+00:00',
    });
    expect(blocked.rows).toEqual([]);
    expect(blocked.total).toBe(1); // total matches legacy semantics; availability hides the row

    // 90-minute gap -> allowed with the same buffer.
    const allowed = await svc.list({
      companyId: 'comp_tenant',
      from: '2027-02-10T10:00:00+00:00',
      to: '2027-02-10T11:30:00+00:00',
    });
    expect(allowed.rows).toHaveLength(1);
    expect(allowed.rows[0].listingId).toBe('LST-1');
  });

  it('honors an overridden buffer of 0 (adjacent slots allowed)', async () => {
    process.env.MARKETPLACE_BOOKING_BUFFER_MINUTES = '0';
    const svc = catalogWithBooking([
      {
        marketplaceListingId: 'LST-1',
        scheduledAt: new Date('2027-02-10T04:30:00Z'),
        estimatedHours: 4,
        bookingNumber: 'BK-1',
      },
    ]);
    const result = await svc.list({
      companyId: 'comp_tenant',
      from: '2027-02-10T08:45:00+00:00',
      to: '2027-02-10T10:15:00+00:00',
    });
    expect(result.rows).toHaveLength(1);
  });

  it('rejects malformed or non-increasing timestamp windows with 400 and exposes buffer in facets', async () => {
    process.env.MARKETPLACE_BOOKING_BUFFER_MINUTES = '45';
    const svc = catalogWithBooking([]);
    await expect(
      svc.list({ companyId: 'comp_tenant', from: '2027-02-10T10:00:00+00:00', to: '2027-02-10T10:00:00+00:00' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.list({ companyId: 'comp_tenant', from: '2027-02-10T10:00:00+00:00', to: '2027-02-10T09:00:00+00:00' }),
    ).rejects.toThrow(/to must be after from/);
    await expect(
      svc.list({ companyId: 'comp_tenant', from: 'not-a-date', to: 'also-bad' }),
    ).rejects.toThrow(/valid dates/);
    await expect(
      svc.facets({ companyId: 'comp_tenant', from: '2027-02-10T10:00:00+00:00', to: '2027-02-10T09:00:00+00:00' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const facets = await svc.facets({ companyId: 'comp_tenant' });
    expect(facets.bookingBufferMinutes).toBe(45);
  });

  it('legacy date-only ranges keep working (same-day date-only not rejected by timestamp rule)', async () => {
    const svc = catalogWithBooking([]);
    const result = await svc.list({ companyId: 'comp_tenant', from: '2027-02-10', to: '2027-02-10' });
    expect(result.rows).toHaveLength(1);
  });
});
