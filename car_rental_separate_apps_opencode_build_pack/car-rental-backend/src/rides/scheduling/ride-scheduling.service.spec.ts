import { RideSchedulingService } from './ride-scheduling.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-23T04:15:00.000Z'); // Wed Dec 23, 09:45 IST
const ENV_ON = {
  RIDES_ENABLED: 'true',
  RIDES_SCHEDULED_ENABLED: 'true',
} as NodeJS.ProcessEnv;

function buildHarness() {
  const rides = createInMemoryModel({
    name: 'rides',
    unique: [{ fields: ['rideId'] }],
  });
  const plans = createInMemoryModel({
    name: 'rider_shift_plans',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const dispatch: any = {
    startDispatch: jest.fn(async () => ({ status: 'dispatched' })),
  };
  const rewardsPush: any = {
    sendToCustomer: jest.fn(async () => ({ sent: 1, failed: 0, devices: 1 })),
    sendToCaptain: jest.fn(async () => ({ sent: 1, failed: 0, devices: 1 })),
  };
  const service = new RideSchedulingService(
    rides.model,
    plans.model,
    dispatch,
    rewardsPush,
    audit as any,
  );
  return { service, rides, plans, dispatch, rewardsPush, audit };
}

async function seedScheduledRide(h: ReturnType<typeof buildHarness>, overrides: Record<string, any> = {}) {
  const scheduledAt = overrides.scheduledAt ?? new Date(NOW.getTime() + 20 * 60_000);
  await h.rides.model.create({
    rideId: 'rd_sched_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    status: 'scheduled',
    scheduledAt,
    scheduling: {},
    version: 0,
    eventSequence: 1,
    timeline: [],
    events: [],
    pickupOtpExpiresAt: new Date(NOW.getTime() - 3600_000),
    createdAt: new Date(NOW.getTime() - 3600_000),
    ...overrides,
  });
}

function auditActions(h: ReturnType<typeof buildHarness>) {
  return h.audit.write.mock.calls.map((call: any[]) => String(call[0]?.action ?? ''));
}

describe('RideSchedulingService promotion + reminders (P1.3)', () => {
  it('no-ops entirely when RIDES_SCHEDULED_ENABLED is off', async () => {
    const h = buildHarness();
    await seedScheduledRide(h);
    const result = await h.service.runTick(NOW, { RIDES_ENABLED: 'true' } as NodeJS.ProcessEnv);
    expect(result).toEqual({ promoted: 0, reminded30: 0, reminded10: 0, shiftReminders: 0 });
    expect(h.rides.rows[0].status).toBe('scheduled');
    expect(h.dispatch.startDispatch).not.toHaveBeenCalled();
  });

  it('promotes due scheduled rides into dispatch and refreshes OTP expiry', async () => {
    const h = buildHarness();
    await seedScheduledRide(h, { scheduledAt: new Date(NOW.getTime() + 10 * 60_000) });
    const result = await h.service.runTick(NOW, ENV_ON);
    expect(result.promoted).toBe(1);
    expect(h.rides.rows[0].status).toBe('searching_driver');
    expect(h.rides.rows[0].scheduling.promotedAt).toBeDefined();
    expect(new Date(h.rides.rows[0].pickupOtpExpiresAt).getTime()).toBeGreaterThan(NOW.getTime());
    expect(h.dispatch.startDispatch).toHaveBeenCalledTimes(1);
    expect(auditActions(h)).toContain('rides.scheduled.promoted');

    // Second tick: already promoted, no double dispatch.
    const again = await h.service.runTick(NOW, ENV_ON);
    expect(again.promoted).toBe(0);
    expect(h.dispatch.startDispatch).toHaveBeenCalledTimes(1);
  });

  it('does not promote rides outside the lead window', async () => {
    const h = buildHarness();
    await seedScheduledRide(h, { scheduledAt: new Date(NOW.getTime() + 3 * 3600_000) });
    const result = await h.service.runTick(NOW, ENV_ON);
    expect(result.promoted).toBe(0);
    expect(h.rides.rows[0].status).toBe('scheduled');
  });

  it('sends T-30 and T-10 customer reminders exactly once each', async () => {
    const h = buildHarness();
    // 20 minutes out: outside promotion? No — inside 30min lead, so promotion
    // would happen first. Use lead override via env to isolate reminders:
    // promote lead 5 min keeps the ride scheduled at +20min.
    await seedScheduledRide(h, { scheduledAt: new Date(NOW.getTime() + 20 * 60_000) });
    const env = { ...ENV_ON, RIDE_SCHEDULED_PROMOTE_LEAD_MINUTES: '5' } as NodeJS.ProcessEnv;
    const first = await h.service.runTick(NOW, env);
    expect(first).toMatchObject({ promoted: 0, reminded30: 1, reminded10: 0 });
    expect(h.rewardsPush.sendToCustomer).toHaveBeenCalledTimes(1);
    expect(h.rides.rows[0].scheduling.reminder30SentAt).toBeDefined();

    const second = await h.service.runTick(NOW, env);
    expect(second.reminded30).toBe(0);
    expect(h.rewardsPush.sendToCustomer).toHaveBeenCalledTimes(1);

    // T-10: move "now" to 8 minutes before pickup.
    const later = new Date(NOW.getTime() + 12 * 60_000);
    const third = await h.service.runTick(later, env);
    expect(third.reminded10).toBe(1);
    expect(h.rides.rows[0].scheduling.reminder10SentAt).toBeDefined();
    expect(h.rewardsPush.sendToCustomer).toHaveBeenCalledTimes(2);
    expect(auditActions(h).filter((a) => a === 'rides.scheduled.reminder_sent')).toHaveLength(2);
  });

  it('sends a shift-window reminder once per window per day', async () => {
    const h = buildHarness();
    await h.plans.model.create({
      companyId: 'comp_a',
      riderId: 'rider_1',
      windows: [{ dayOfWeek: 3, startHour: 10, endHour: 14 }],
      remindersEnabled: true,
      version: 0,
    });
    // NOW = Wed 09:45 IST; window starts 10:00 IST (within 30 min).
    const first = await h.service.runTick(NOW, ENV_ON);
    expect(first.shiftReminders).toBe(1);
    expect(h.rewardsPush.sendToCaptain).toHaveBeenCalledTimes(1);
    expect(h.plans.rows[0].lastReminderKey).toBe('2026-12-23:3:10');

    const second = await h.service.runTick(NOW, ENV_ON);
    expect(second.shiftReminders).toBe(0);
    expect(h.rewardsPush.sendToCaptain).toHaveBeenCalledTimes(1);
  });
});
