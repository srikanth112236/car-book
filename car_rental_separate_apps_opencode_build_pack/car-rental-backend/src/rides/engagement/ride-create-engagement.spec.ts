import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createInMemoryModel } from '../rides/ride-test.models';
import { RideCreateService } from '../rides/ride-create.service';

const NOW = new Date('2026-12-23T04:15:00.000Z'); // Wed 09:45 IST
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_ENABLED: 'true',
  RIDES_SCHEDULED_ENABLED: 'true',
};
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_a' } as any;

function setup(options: { withRecurring?: boolean } = {}) {
  const rides = createInMemoryModel({
    name: 'rides',
    unique: [{ name: 'ux_rides_ride_id', fields: ['rideId'] }],
  });
  const recurring = createInMemoryModel({
    name: 'ride_recurring_schedules',
    unique: [{ name: 'ux_ride_recurring_schedules_schedule_id', fields: ['scheduleId'] }],
  });
  const quotes = { createQuote: jest.fn() };
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const service = new RideCreateService(
    rides.model as any,
    quotes as any,
    {} as any,
    undefined,
    audit as any,
    undefined,
    undefined,
    undefined,
    undefined,
    options.withRecurring === false ? undefined : (recurring.model as any),
  );
  return { rides, recurring, quotes, audit, service };
}

describe('RideCreateService engagement APIs (Phase 2 last-route + schedule)', () => {
  it('returns the latest completed route with reverseRoute and estimated fare', async () => {
    const h = setup();
    await h.rides.model.create({
      rideId: 'rd_old',
      companyId: 'comp_a',
      customerId: 'cust_a',
      status: 'completed',
      vehicleClass: 'AUTO',
      pickup: { lat: 14.01, lng: 77.6, addressLabel: 'Home' },
      drop: { lat: 14.03, lng: 77.61, addressLabel: 'Office' },
      fareSnapshot: { totalChargePaise: 8500 },
      completedAt: new Date('2026-12-20T04:00:00.000Z'),
    });
    await h.rides.model.create({
      rideId: 'rd_new',
      companyId: 'comp_a',
      customerId: 'cust_a',
      status: 'completed',
      vehicleClass: 'CAB_ECONOMY',
      pickup: { lat: 14.05, lng: 77.62, label: 'Home', pincode: '515001' },
      drop: { lat: 14.07, lng: 77.63, label: 'Tech Park' },
      amountPaidPaise: 12300,
      completedAt: new Date('2026-12-22T04:00:00.000Z'),
    });
    await h.rides.model.create({
      rideId: 'rd_cancelled',
      companyId: 'comp_a',
      customerId: 'cust_a',
      status: 'cancelled_by_customer',
      vehicleClass: 'BIKE',
      pickup: { lat: 14.05, lng: 77.62 },
      drop: { lat: 14.07, lng: 77.63 },
      completedAt: new Date('2026-12-23T03:00:00.000Z'),
    });
    await h.rides.model.create({
      rideId: 'rd_other',
      companyId: 'comp_a',
      customerId: 'cust_b',
      status: 'completed',
      vehicleClass: 'BIKE',
      pickup: { lat: 14.05, lng: 77.62, label: 'B Home' },
      drop: { lat: 14.07, lng: 77.63, label: 'B Drop' },
      completedAt: new Date('2026-12-23T03:00:00.000Z'),
    });

    const last = await h.service.getLastRoute(CUSTOMER);
    expect(last).toMatchObject({
      pickup: { lat: 14.05, lng: 77.62, label: 'Home', pincode: '515001' },
      drop: { lat: 14.07, lng: 77.63, label: 'Tech Park' },
      vehicleType: 'CAB_ECONOMY',
      estimatedFarePaise: 12300,
      reverseRoute: {
        pickup: { lat: 14.07, lng: 77.63, label: 'Tech Park' },
        drop: { lat: 14.05, lng: 77.62, label: 'Home' },
      },
    });

    const other = await h.service.getLastRoute({ companyId: 'comp_a', customerId: 'cust_empty' } as any).catch(
      (error) => error,
    );
    expect(other).toBeInstanceOf(NotFoundException);
    expect(other.getResponse()).toMatchObject({ code: 'RIDE_LAST_ROUTE_NOT_FOUND' });
  });

  it('schedules a ride through quote + create and persists a normalized repeat schedule', async () => {
    const h = setup();
    const anchor = '2026-12-24T03:30:00.000Z'; // Thu 09:00 IST
    h.quotes.createQuote.mockResolvedValue({
      quoteToken: `qt_${'x'.repeat(40)}`,
      cancellationDisclosure: 'Free cancellation up to 15 minutes before scheduled pickup.',
      scheduledAt: anchor,
    });
    const createRide = jest.fn(async () => ({
      rideId: 'rd_sched_1',
      status: 'scheduled',
      vehicleClass: 'AUTO',
      scheduledAt: anchor,
    }));
    (h.service as any).createRide = createRide;

    const result = await h.service.scheduleRide(
      CUSTOMER,
      {
        pickup: { lat: 14.01, lng: 77.6, label: 'Home' },
        drop: { lat: 14.03, lng: 77.61, label: 'Office' },
        vehicleType: 'auto',
        scheduledAt: anchor,
        repeatDays: ['fri', 'mon', 'wed', 'mon'],
      },
      { now: NOW, env: ENV },
    );

    expect(h.quotes.createQuote).toHaveBeenCalledWith(
      {
        pickup: { lat: 14.01, lng: 77.6, addressLabel: 'Home' },
        drop: { lat: 14.03, lng: 77.61, addressLabel: 'Office' },
        vehicleClass: 'AUTO',
        scheduledAt: anchor,
      },
      {
        companyId: 'comp_a',
        customer: { companyId: 'comp_a', customerId: 'cust_a' },
        createdBy: 'cust_a',
        now: NOW,
        env: ENV,
      },
    );
    expect(createRide).toHaveBeenCalledWith(
      CUSTOMER,
      {
        quoteToken: `qt_${'x'.repeat(40)}`,
        scheduledAt: anchor,
      },
      expect.objectContaining({ now: NOW, env: ENV }),
    );
    expect(result).toMatchObject({
      rideId: 'rd_sched_1',
      status: 'scheduled',
      scheduledAt: anchor,
      vehicleType: 'AUTO',
      recurring: true,
      repeatDays: ['mon', 'wed', 'fri'],
      nextOccurrenceAt: '2026-12-25T03:30:00.000Z',
      cancellationDisclosure: 'Free cancellation up to 15 minutes before scheduled pickup.',
    });
    expect(String(result.scheduleId)).toMatch(/^rs_/);
    expect(h.recurring.rows).toHaveLength(1);
    expect(h.recurring.rows[0]).toMatchObject({
      companyId: 'comp_a',
      customerId: 'cust_a',
      vehicleType: 'AUTO',
      repeatDays: ['mon', 'wed', 'fri'],
      active: true,
      pickup: { lat: 14.01, lng: 77.6, addressLabel: 'Home' },
      drop: { lat: 14.03, lng: 77.61, addressLabel: 'Office' },
    });
    expect(new Date(h.recurring.rows[0].scheduledAt).toISOString()).toBe(anchor);
    expect(new Date(h.recurring.rows[0].nextOccurrenceAt).toISOString()).toBe(
      '2026-12-25T03:30:00.000Z',
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.schedule.created' }),
    );
  });

  it('schedules one-off rides without creating a recurring schedule row', async () => {
    const h = setup();
    const anchor = '2026-12-24T03:30:00.000Z';
    h.quotes.createQuote.mockResolvedValue({
      quoteToken: `qt_${'y'.repeat(40)}`,
      scheduledAt: anchor,
    });
    (h.service as any).createRide = jest.fn(async () => ({
      rideId: 'rd_oneoff',
      status: 'scheduled',
      vehicleClass: 'CAB_ECONOMY',
    }));
    const result = await h.service.scheduleRide(
      CUSTOMER,
      {
        pickup: { lat: 14.01, lng: 77.6 },
        drop: { lat: 14.03, lng: 77.61 },
        vehicleType: 'CAB_ECONOMY',
        scheduledAt: anchor,
      },
      { now: NOW, env: ENV },
    );
    expect(result).toMatchObject({
      rideId: 'rd_oneoff',
      vehicleType: 'CAB_ECONOMY',
      recurring: false,
      repeatDays: [],
    });
    expect(result.scheduleId).toBeUndefined();
    expect(h.recurring.rows).toHaveLength(0);
  });

  it('fails closed for disabled scheduling, invalid inputs and missing recurring store', async () => {
    const h = setup();
    const base = {
      pickup: { lat: 14.01, lng: 77.6 },
      drop: { lat: 14.03, lng: 77.61 },
      vehicleType: 'AUTO',
      scheduledAt: '2026-12-24T03:30:00.000Z',
    };
    await expect(
      h.service.scheduleRide(CUSTOMER, base, {
        now: NOW,
        env: { ...ENV, RIDES_SCHEDULED_ENABLED: 'false' },
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(
      h.service.scheduleRide(CUSTOMER, { ...base, scheduledAt: 'not-a-date' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.scheduleRide(CUSTOMER, { ...base, vehicleType: 'TRUCK' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.scheduleRide(CUSTOMER, { ...base, repeatDays: ['mon', 'funday'] }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.quotes.createQuote).not.toHaveBeenCalled();

    const noStore = setup({ withRecurring: false });
    await expect(
      noStore.service.scheduleRide(CUSTOMER, { ...base, repeatDays: ['mon'] }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(noStore.quotes.createQuote).not.toHaveBeenCalled();
  });
});
