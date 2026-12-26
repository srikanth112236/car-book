import {
  buildRideStatement,
  buildRideStatementCsv,
  computeNextPayoutScheduleRun,
  deterministicRidePayoutId,
  payoutSchedulePeriodKey,
  resolveRideInstantPayoutConfig,
} from './ride-payout-request.rules';

describe('ride payout request rules (P1.1)', () => {
  it('resolves instant payout config defaults and clamps env overrides', () => {
    expect(resolveRideInstantPayoutConfig({})).toEqual({
      minAmountPaise: 10_000,
      maxAmountPaise: 10_000_000,
      maxPerDay: 1,
      staleMinutes: 30,
      reconcilerIntervalMs: 300_000,
    });
    expect(
      resolveRideInstantPayoutConfig({
        RIDE_PAYOUT_MIN_AMOUNT_PAISE: '5000',
        RIDE_PAYOUT_MAX_AMOUNT_PAISE: '1000', // below min -> raised to min
        RIDE_PAYOUT_MAX_PER_DAY: '99',
        RIDE_PAYOUT_STALE_MINUTES: '1',
        RIDE_PAYOUT_RECONCILER_INTERVAL_MS: '1000',
      }),
    ).toEqual({
      minAmountPaise: 5000,
      maxAmountPaise: 5000,
      maxPerDay: 20,
      staleMinutes: 5,
      reconcilerIntervalMs: 60_000,
    });
  });

  it('derives deterministic payout ids from company+rider+key', () => {
    const a = deterministicRidePayoutId({ companyId: 'c1', riderId: 'r1', idempotencyKey: 'k-1' });
    const b = deterministicRidePayoutId({ companyId: 'c1', riderId: 'r1', idempotencyKey: 'k-1' });
    const c = deterministicRidePayoutId({ companyId: 'c1', riderId: 'r1', idempotencyKey: 'k-2' });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^rpo_[0-9a-f]{24}$/);
  });

  it('computes next daily/weekly IST schedule runs strictly after from', () => {
    // 2026-12-23 is a Wednesday. 10:00 UTC == 15:30 IST.
    const from = new Date('2026-12-23T10:00:00.000Z');
    const daily = computeNextPayoutScheduleRun({ schedule: 'daily', enabled: true, from });
    expect(daily?.toISOString()).toBe('2026-12-23T18:35:00.000Z'); // next IST 00:05
    const weeklyMon = computeNextPayoutScheduleRun({
      schedule: 'weekly',
      enabled: true,
      weeklyDay: 1,
      from,
    });
    expect(weeklyMon?.toISOString()).toBe('2026-12-27T18:35:00.000Z'); // Monday Dec 28 IST 00:05
    const weeklyWedBeforeRun = computeNextPayoutScheduleRun({
      schedule: 'weekly',
      enabled: true,
      weeklyDay: 3,
      from: new Date('2026-12-22T18:00:00.000Z'), // Dec 22 23:30 IST, before Dec 23 00:05 IST
    });
    expect(weeklyWedBeforeRun?.toISOString()).toBe('2026-12-22T18:35:00.000Z'); // Wed Dec 23 IST 00:05
    expect(computeNextPayoutScheduleRun({ schedule: 'manual', enabled: true, from })).toBeNull();
    expect(computeNextPayoutScheduleRun({ schedule: 'daily', enabled: false, from })).toBeNull();
    expect(payoutSchedulePeriodKey({ schedule: 'daily', runAt: from })).toBe('d-2026-12-23');
    expect(payoutSchedulePeriodKey({ schedule: 'weekly', runAt: from })).toBe('w-2026-12-23');
  });

  it('builds a statement that reconciles to the ledger with full breakdown', () => {
    const statement = buildRideStatement({
      openingBalancePaise: 1000,
      entries: [
        { entryId: 'e1', type: 'ride_fare', amountPaise: 7100, occurredAt: '2026-12-20T05:00:00.000Z' },
        { entryId: 'e2', type: 'commission', amountPaise: -1065, occurredAt: '2026-12-20T05:00:01.000Z' },
        { entryId: 'e3', type: 'incentive', amountPaise: 500, occurredAt: '2026-12-20T06:00:00.000Z' },
        { entryId: 'e4', type: 'penalty', amountPaise: -200, occurredAt: '2026-12-20T07:00:00.000Z' },
        { entryId: 'e5', type: 'payout', amountPaise: -3000, occurredAt: '2026-12-20T08:00:00.000Z' },
        { entryId: 'e6', type: 'payout_fee', amountPaise: -500, occurredAt: '2026-12-20T08:00:01.000Z' },
        { entryId: 'e7', type: 'adjustment', amountPaise: 100, occurredAt: '2026-12-20T09:00:00.000Z' },
      ],
      financials: [
        {
          commissionBasePaise: 7100,
          commissionPaise: 1065,
          riderFareNetPaise: 6035,
          rateBps: 1500,
          commissionSlab: { rateBps: 1500, baseRateBps: 1500 },
        },
        {
          // Free-day ride: 12% slab waived -> expected 852 saved.
          commissionBasePaise: 7100,
          commissionPaise: 0,
          riderFareNetPaise: 7100,
          rateBps: 0,
          commissionFreeDayApplied: true,
          commissionSlab: { rateBps: 0, baseRateBps: 1200, freeDayActive: true },
        },
      ],
    });
    expect(statement.openingBalancePaise).toBe(1000);
    expect(statement.ledgerNetChangePaise).toBe(7100 - 1065 + 500 - 200 - 3000 - 500 + 100);
    expect(statement.closingBalancePaise).toBe(1000 + statement.ledgerNetChangePaise);
    expect(statement.entries[0].balanceAfterPaise).toBe(8100);
    expect(statement.entries[6].balanceAfterPaise).toBe(statement.closingBalancePaise);
    expect(statement.totals).toMatchObject({
      grossFarePaise: 14200,
      commissionPaise: 1065,
      netRideEarningsPaise: 13135,
      bonusesPaise: 500,
      penaltiesPaise: 200,
      adjustmentsPaise: 100,
      payoutFeesPaise: 500,
      payoutsPaise: 3000,
      freeDayCommissionSavedPaise: 852,
      rideCount: 2,
    });
    // Slab savings vs flat 15%: ride1 0 + free-day ride (1065 - 0).
    expect(statement.totals.slabSavingsVs15Paise).toBe(1065);
    expect(statement.entries[4].label).toBe('Payout to bank/UPI');
  });

  it('builds statement CSV with header, rows and TOTAL line', () => {
    const csv = buildRideStatementCsv({
      from: new Date('2026-12-20T00:00:00.000Z'),
      to: new Date('2026-12-21T00:00:00.000Z'),
      entries: [
        {
          entryId: 'e1',
          type: 'ride_fare',
          amountPaise: 7100,
          label: 'Ride fare',
          balanceAfterPaise: 8100,
          occurredAt: new Date('2026-12-20T05:00:00.000Z'),
        },
        {
          entryId: 'e2',
          type: 'commission',
          amountPaise: -1065,
          label: 'Commission',
          balanceAfterPaise: 7035,
          occurredAt: new Date('2026-12-20T05:01:00.000Z'),
        },
      ],
    });
    expect(csv.filename).toMatch(/^wheelhouse-earnings-statement-/);
    expect(csv.rowCount).toBe(2);
    const lines = csv.csv.split('\r\n');
    expect(lines[0]).toBe('entryId,occurredAt,type,label,amountPaise,balanceAfterPaise,rideId,description');
    expect(lines[1]).toContain('e1');
    expect(lines[3]).toContain('TOTAL');
    expect(lines[3]).toContain('6035');
  });
});
