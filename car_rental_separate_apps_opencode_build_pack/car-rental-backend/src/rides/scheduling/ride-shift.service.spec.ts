import { RideShiftService, normalizeRideShiftWindows } from './ride-shift.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-23T07:00:00.000Z'); // Wed Dec 23, 12:30 IST
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;

function buildHarness() {
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const financials = createInMemoryModel({
    name: 'ride_financials',
    unique: [{ fields: ['rideId'] }],
  });
  const plans = createInMemoryModel({
    name: 'rider_shift_plans',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const service = new RideShiftService(rides.model, financials.model, plans.model, audit as any);
  return { service, rides, financials, plans, audit };
}

describe('RideShiftService (P1.3)', () => {
  it('ranks IST demand windows by expected earnings from 28-day history', async () => {
    const h = buildHarness();
    // Wednesdays 08:00-11:00 IST block (02:30-05:30Z): 6 demands, 4 completed @ Rs 600 net.
    for (let i = 0; i < 6; i += 1) {
      const at = new Date('2026-12-23T03:00:00.000Z'); // Wed 08:30 IST
      await h.rides.model.create({
        rideId: `rd_wed_${i}`,
        companyId: 'comp_a',
        status: 'completed',
        createdAt: at,
      });
    }
    for (let i = 0; i < 4; i += 1) {
      await h.financials.model.create({
        rideId: `fin_wed_${i}`,
        companyId: 'comp_a',
        riderId: 'rider_x',
        completedAt: new Date('2026-12-23T01:00:00.000Z'), // Wed 06:30 IST, same 06-09 block
        riderFareNetPaise: 60_000,
      });
    }
    // Mondays 20:00-23:00 IST block: 2 demands, no completions.
    for (let i = 0; i < 2; i += 1) {
      await h.rides.model.create({
        rideId: `rd_mon_${i}`,
        companyId: 'comp_a',
        status: 'completed',
        createdAt: new Date('2026-12-21T15:00:00.000Z'), // Mon 20:30 IST
      });
    }
    // Cancelled rides must not count as demand.
    await h.rides.model.create({
      rideId: 'rd_cancelled',
      companyId: 'comp_a',
      status: 'cancelled_by_customer',
      createdAt: new Date('2026-12-23T03:00:00.000Z'),
    });

    const result = await h.service.getSuggestions(RIDER, { now: NOW });
    expect(result.windowDays).toBe(28);
    expect(result.suggestions[0]).toMatchObject({
      dayOfWeek: 3,
      hourIst: 6,
      windowLabel: '06:00–09:00',
      demandCount: 6,
      completedCount: 4,
      avgNetEarningsPaise: 60_000,
      expectedEarningsPaise: 360_000,
    });
    expect(result.suggestions[1]).toMatchObject({ dayOfWeek: 1, hourIst: 18, demandCount: 2 });
  });

  it('upserts, reads back and validates shift plans', async () => {
    const h = buildHarness();
    expect(await h.service.getPlan(RIDER)).toMatchObject({ windows: [], remindersEnabled: false });

    const saved = await h.service.upsertPlan(
      RIDER,
      {
        windows: [
          { dayOfWeek: 1, startHour: 8, endHour: 12 },
          { dayOfWeek: 1, startHour: 8, endHour: 12 },
          { dayOfWeek: 3, startHour: 18, endHour: 22, zoneId: 'zone_a' },
        ],
        remindersEnabled: true,
      },
      { now: NOW },
    );
    expect(saved.windows).toHaveLength(2); // duplicate deduped
    expect(saved.remindersEnabled).toBe(true);
    expect(await h.service.getPlan(RIDER)).toMatchObject({ remindersEnabled: true });
    expect(
      h.audit.write.mock.calls.some((call: any[]) => call[0]?.action === 'rider.shift.plan_changed'),
    ).toBe(true);

    expect(() => normalizeRideShiftWindows([{ dayOfWeek: 7, startHour: 8, endHour: 12 }])).toThrow();
    expect(() => normalizeRideShiftWindows([{ dayOfWeek: 1, startHour: 12, endHour: 8 }])).toThrow();
    expect(() =>
      normalizeRideShiftWindows(
        Array.from({ length: 15 }, (_, i) => ({ dayOfWeek: i % 7, startHour: 8, endHour: 12 })),
      ),
    ).toThrow();
  });
});
