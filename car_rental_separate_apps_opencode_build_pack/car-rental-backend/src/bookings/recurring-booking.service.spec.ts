import { BadRequestException, NotFoundException } from '@nestjs/common';
import { RecurringBookingService } from './recurring-booking.service';

function listQuery(rows: any[]) {
  const q: any = {
    sort: () => q,
    limit: () => q,
    lean: async () => rows,
  };
  return q;
}

const actor: any = {
  sub: 'u-owner',
  companyId: 'comp-1',
  permissions: ['*'],
  allBranches: true,
  branchIds: [],
  roleIds: [],
};

const staffSeries = (overrides: Record<string, any> = {}) => ({
  _id: 's1',
  companyId: 'comp-1',
  branchId: 'br-1',
  name: 'Morning Shift Staff Bus',
  status: 'active',
  frequency: 'weekly',
  interval: 1,
  count: 3,
  startAt: new Date('2026-12-21T02:30:00.000Z'),
  generatedCount: 2,
  generatedBookingIds: ['b2', 'b1'],
  template: {
    bookingType: 'one-way',
    assetClass: 'bus',
    rentalModel: 'busStaff',
    tripType: 'staff-route',
    manifest: [{ name: 'Asha', phone: '999' }, { name: 'Ravi' }],
    stops: [{ name: 'Kukatpally' }, { name: 'Madhapur' }],
    trip: { pickup: 'Miyapur', drop: 'Hitech City', routeName: 'Morning shift · Miyapur → Hitech City' },
  },
  ...overrides,
});

function buildService(data: { series?: any[]; bookings?: Record<string, any> } = {}) {
  const docs = (data.series ?? []).map((row) => ({
    ...row,
    save: jest.fn(async function (this: any) {
      return this;
    }),
  }));
  const find = jest.fn((filter: any) => {
    const rows = docs.filter((row) => {
      if (filter.companyId && row.companyId !== filter.companyId) return false;
      if (filter.branchId && row.branchId !== filter.branchId) return false;
      if (filter.status && row.status !== filter.status) return false;
      return true;
    });
    return listQuery(rows.map((row) => ({ ...row })));
  });
  const findOne = jest.fn(async (filter: any) => {
    return docs.find((row) => row._id === filter._id && row.companyId === filter.companyId) ?? null;
  });
  const seriesModel: any = {
    find: jest.fn((filter: any) => {
      const result = find(filter);
      const originalLean = result.lean;
      result.lean = async () => (await originalLean()).map((row: any) => row);
      return result;
    }),
    findOne,
    create: jest.fn(async (doc: any) => ({ ...doc, _id: 'new-series' })),
  };
  const bookings: any = {
    getBooking: jest.fn(async (_user: any, id: string) => data.bookings?.[id] ?? null),
    createBooking: jest.fn(async (_user: any, dto: any) => ({
      _id: `created-${new Date(dto.scheduledAt).toISOString()}`,
      bookingNumber: `BK-${dto.scheduledAt}`,
    })),
  };
  const svc = new RecurringBookingService(seriesModel, bookings);
  return { svc, docs, seriesModel, bookings };
}

describe('RecurringBookingService staff route roster (Phase 10)', () => {
  it('returns only staff-route series with enriched generated trips and totals', async () => {
    const { svc } = buildService({
      series: [
        staffSeries(),
        staffSeries({ _id: 's2', name: 'Self-drive weekly', generatedBookingIds: [], template: { rentalModel: 'selfDrive', tripType: 'daily' } }),
        staffSeries({ _id: 's3', name: 'Paused shuttle', status: 'paused', generatedBookingIds: [], template: { rentalModel: 'corporate', tripType: 'employee-shuttle' } }),
      ],
      bookings: {
        b1: {
          _id: 'b1',
          bookingNumber: 'BK-001001',
          status: 'Confirmed',
          scheduledAt: new Date('2026-12-21T02:30:00.000Z'),
          trip: { pickup: 'Miyapur', drop: 'Hitech City', routeName: 'Morning shift · Miyapur → Hitech City', passengers: 2 },
          manifest: [{ name: 'Asha' }, { name: 'Ravi' }],
          stops: [{ name: 'Kukatpally' }, { name: 'Madhapur' }],
          vehicleId: 'v1',
          vehicle: { registrationNumber: 'TS09BUS1' },
          driverId: null,
          driver: null,
          customerId: 'c1',
          customer: { name: 'Acme' },
        },
        b2: {
          _id: 'b2',
          bookingNumber: 'BK-001002',
          status: 'Confirmed',
          scheduledAt: new Date('2026-12-28T02:30:00.000Z'),
          trip: { pickup: 'Miyapur', drop: 'Hitech City', routeName: 'Morning shift · Miyapur → Hitech City' },
          manifest: [],
          stops: [],
          vehicleId: null,
          driverId: null,
        },
      },
    });
    const roster: any = await svc.roster(actor);
    expect(roster.series).toHaveLength(2);
    const active = roster.series.find((s: any) => s._id === 's1');
    expect(active).toEqual(
      expect.objectContaining({
        name: 'Morning Shift Staff Bus',
        status: 'active',
        frequency: 'weekly',
        count: 3,
        generatedCount: 2,
        routeName: 'Morning shift · Miyapur → Hitech City',
        pickup: 'Miyapur',
        drop: 'Hitech City',
        stops: ['Kukatpally', 'Madhapur'],
        manifestCount: 2,
        assetClass: 'bus',
        rentalModel: 'busStaff',
        tripType: 'staff-route',
        nextRunAt: '2027-01-04T02:30:00.000Z',
      }),
    );
    expect(active.bookings.map((b: any) => b.bookingNumber)).toEqual(['BK-001001', 'BK-001002']);
    expect(active.bookings[0]).toEqual(
      expect.objectContaining({
        vehiclePlate: 'TS09BUS1',
        assignmentState: 'partial',
        passengers: 2,
        manifestCount: 2,
        stopsCount: 2,
        customerName: 'Acme',
      }),
    );
    expect(active.bookings[1]).toEqual(
      expect.objectContaining({ assignmentState: 'unassigned', passengers: 0, manifestCount: 0 }),
    );
    expect(roster.totals).toEqual({
      series: 2,
      active: 1,
      paused: 1,
      cancelled: 0,
      bookings: 2,
      unassignedBookings: 1,
    });
    const pausedOnly: any = await svc.roster(actor, { status: 'paused' });
    expect(pausedOnly.series.map((s: any) => s._id)).toEqual(['s3']);
    const future: any = await svc.roster(actor, { from: '2026-12-25T00:00:00.000Z' });
    const futureActive = future.series.find((s: any) => s._id === 's1');
    expect(futureActive.bookings.map((b: any) => b._id)).toEqual(['b2']);
  });

  it('edits series metadata and pauses/resumes while blocking invalid updates', async () => {
    const { svc, docs, seriesModel } = buildService({ series: [staffSeries()] });
    const paused: any = await svc.update(actor, 's1', { status: 'paused', name: '  Morning Shift A  ' });
    expect(paused.status).toBe('paused');
    expect(paused.name).toBe('Morning Shift A');
    expect(docs[0].save).toHaveBeenCalledTimes(1);

    const edited: any = await svc.update(actor, 's1', {
      frequency: 'monthly',
      interval: 2,
      count: 10,
      startAt: '2027-01-05T03:00:00.000Z',
      template: { ...docs[0].template, trip: { pickup: 'A', drop: 'B', routeName: 'New route' } },
    });
    expect(edited).toEqual(
      expect.objectContaining({ frequency: 'monthly', interval: 2, count: 10 }),
    );
    expect(edited.template.trip.routeName).toBe('New route');
    // Resume
    const resumed: any = await svc.update(actor, 's1', { status: 'active' });
    expect(resumed.status).toBe('active');

    await expect(svc.update(actor, 's1', { name: '   ' })).rejects.toThrow(/Series name is required/);
    await expect(svc.update(actor, 's1', { frequency: 'daily' })).rejects.toThrow(/weekly or monthly/);
    await expect(svc.update(actor, 's1', { interval: 0 })).rejects.toThrow(/interval/);
    await expect(svc.update(actor, 's1', { count: 1 })).rejects.toThrow(/already generated/);
    await expect(svc.update(actor, 's1', { startAt: 'nope' })).rejects.toThrow(/valid startAt/);
    await expect(svc.update(actor, 's1', { status: 'cancelled' })).rejects.toThrow(/active or paused/);
    await expect(svc.update(actor, 'missing', { name: 'X' })).rejects.toBeInstanceOf(NotFoundException);
    expect(seriesModel.findOne).toHaveBeenCalled();

    const cancelled = buildService({
      series: [staffSeries({ status: 'cancelled' })],
    });
    await expect(cancelled.svc.update(actor, 's1', { status: 'active' })).rejects.toThrow(
      /cannot be reopened/,
    );
  });

  it('generates occurrences from the series schedule and rejects paused series', async () => {
    const { svc, docs, bookings } = buildService({
      series: [staffSeries({ generatedCount: 1, generatedBookingIds: ['old'] })],
    });
    const result: any = await svc.generate(actor, 's1');
    expect(bookings.createBooking).toHaveBeenCalledTimes(2);
    const dates = bookings.createBooking.mock.calls.map((call: any[]) =>
      new Date(call[1].scheduledAt).toISOString(),
    );
    expect(dates).toEqual(['2026-12-28T02:30:00.000Z', '2027-01-04T02:30:00.000Z']);
    expect(result.generated).toHaveLength(2);
    expect(docs[0].generatedCount).toBe(3);
    expect(docs[0].generatedBookingIds).toEqual(['old', ...result.generated]);
    expect(docs[0].lastError).toBeUndefined();
    expect(result.conflicts).toEqual([]);

    const paused = buildService({ series: [staffSeries({ status: 'paused' })] });
    await expect(paused.svc.generate(actor, 's1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(paused.svc.generate(actor, 's1')).rejects.toThrow(/Series is paused/);
    const cancelled = buildService({ series: [staffSeries({ status: 'cancelled' })] });
    await expect(cancelled.svc.generate(actor, 's1')).rejects.toThrow(/Series is cancelled/);
  });
});
