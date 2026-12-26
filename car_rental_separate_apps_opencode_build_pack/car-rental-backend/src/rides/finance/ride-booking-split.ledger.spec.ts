import { MobilityLedgerService } from './mobility-ledger.service';
import { buildRideCompletionLedgerPostings } from './mobility-ledger.rules';
import { createInMemoryModel } from '../rides/ride-test.models';

function buildHarness() {
  const entries = createInMemoryModel({
    name: 'mobility_ledger_entries',
    unique: [{ fields: ['entryId'] }, { fields: ['riderId', 'referenceType', 'referenceId', 'type'] }],
  });
  const states = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const ledger = new MobilityLedgerService(entries.model, states.model, audit as any);
  return { ledger, entries, states, audit };
}

function splitFinancial(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_split_1',
    companyId: 'comp_a',
    riderId: 'rider_1',
    paymentMode: 'online',
    paymentStatus: 'paid',
    bookingPaymentMode: 'split_70_30',
    commissionBasePaise: 10_000,
    commissionPaise: 1_500,
    platformFeeChargePaise: 300,
    totalChargePaise: 10_300,
    companyCollectPaise: 3_090,
    pilotDirectPaise: 7_210,
    pilotWalletCreditPaise: 1_290,
    completedAt: new Date('2026-12-23T07:00:00.000Z'),
    ...overrides,
  };
}

describe('split-aware completion ledger postings', () => {
  it('split_70_30 posts company share credit less commission and fee => net pilot wallet credit', () => {
    const postings = buildRideCompletionLedgerPostings(splitFinancial());
    expect(postings.map((p) => [p.type, p.amountPaise])).toEqual([
      ['ride_fare', 3_090],
      ['commission', -1_500],
      ['platform_fee', -300],
    ]);
    const net = postings.reduce((sum, p) => sum + p.amountPaise, 0);
    expect(net).toBe(1_290);
    // deterministic idempotency keys under the standard `ride` reference
    expect(new Set(postings.map((p) => p.referenceType))).toEqual(new Set(['ride']));
    expect(postings.every((p) => p.referenceId === 'rd_split_1' && p.rideId === 'rd_split_1')).toBe(true);
  });

  it('split_70_30 with Pass-waived fee omits platform_fee debit and credits the full excess', () => {
    const postings = buildRideCompletionLedgerPostings(
      splitFinancial({
        platformFeeChargePaise: 0,
        totalChargePaise: 10_000,
        companyCollectPaise: 3_000,
        pilotDirectPaise: 7_000,
        pilotWalletCreditPaise: 1_500,
      }),
    );
    expect(postings.map((p) => [p.type, p.amountPaise])).toEqual([
      ['ride_fare', 3_000],
      ['commission', -1_500],
    ]);
    expect(postings.reduce((sum, p) => sum + p.amountPaise, 0)).toBe(1_500);
  });

  it('online_100 credits the full online total charge less commission, platform fee and tax', () => {
    const postings = buildRideCompletionLedgerPostings(
      splitFinancial({
        bookingPaymentMode: 'online_100',
        companyCollectPaise: 10_300,
        pilotDirectPaise: 0,
        pilotWalletCreditPaise: 8_500,
      }),
    );
    expect(postings.map((p) => [p.type, p.amountPaise])).toEqual([
      ['ride_fare', 10_300],
      ['commission', -1_500],
      ['platform_fee', -300],
    ]);
    expect(postings.reduce((sum, p) => sum + p.amountPaise, 0)).toBe(8_500);
  });

  it('split_70_30 with GST debits tax too so the wallet never receives tax money', () => {
    const postings = buildRideCompletionLedgerPostings(
      splitFinancial({
        totalChargePaise: 10_800,
        taxPaise: 500,
        companyCollectPaise: 3_240,
        pilotDirectPaise: 7_560,
        pilotWalletCreditPaise: 940,
        companyRetainedPaise: 2_300,
      }),
    );
    expect(postings.map((p) => [p.type, p.amountPaise])).toEqual([
      ['ride_fare', 3_240],
      ['commission', -1_500],
      ['platform_fee', -300],
      ['tax', -500],
    ]);
    expect(postings.reduce((sum, p) => sum + p.amountPaise, 0)).toBe(940);
  });

  it('cash rail on a split ride keeps legacy cash dues postings', () => {
    const postings = buildRideCompletionLedgerPostings(splitFinancial({ paymentMode: 'cash' }));
    expect(postings.map((p) => [p.type, p.amountPaise])).toEqual([
      ['ride_fare', 10_000],
      ['commission', -1_500],
      ['cash_collected', -10_300],
    ]);
  });

  it('legacy rides without bookingPaymentMode keep the original postings', () => {
    const postings = buildRideCompletionLedgerPostings(
      splitFinancial({ bookingPaymentMode: undefined }),
    );
    expect(postings.map((p) => [p.type, p.amountPaise])).toEqual([
      ['ride_fare', 10_000],
      ['commission', -1_500],
    ]);
  });
});

describe('idempotent pilot wallet credit via MobilityLedgerService', () => {
  it('credits the pilot wallet exactly once across webhook/retry replays', async () => {
    const h = buildHarness();
    const financial = splitFinancial();

    const first = await h.ledger.postRideCompletionEntries(financial, {
      now: new Date('2026-12-23T07:00:00.000Z'),
      actorId: 'payment_webhook',
    });
    expect(first.replayed).toBe(false);
    expect(first.entries.map((e: any) => [e.type, e.amountPaise])).toEqual([
      ['ride_fare', 3_090],
      ['commission', -1_500],
      ['platform_fee', -300],
    ]);
    const balance = await h.ledger.getBalance('comp_a', 'rider_1');
    expect(balance.payablePaise).toBe(1_290);
    expect(balance.duesPaise).toBe(0);

    const replay = await h.ledger.postRideCompletionEntries(financial, {
      now: new Date('2026-12-23T07:05:00.000Z'),
      actorId: 'release_response',
    });
    expect(replay.replayed).toBe(true);
    expect(replay.entries).toHaveLength(3);
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).payablePaise).toBe(1_290);
    expect(h.entries.rows).toHaveLength(3);
  });

  it('online_100 credits net earnings once even if retried concurrently', async () => {
    const h = buildHarness();
    const financial = splitFinancial({
      bookingPaymentMode: 'online_100',
      companyCollectPaise: 10_300,
      pilotDirectPaise: 0,
      pilotWalletCreditPaise: 8_500,
    });
    await Promise.all([
      h.ledger.postRideCompletionEntries(financial, {
        now: new Date('2026-12-23T07:00:00.000Z'),
        actorId: 'payment_webhook',
      }),
      h.ledger.postRideCompletionEntries(financial, {
        now: new Date('2026-12-23T07:00:01.000Z'),
        actorId: 'payment_webhook',
      }),
    ]);
    const balance = await h.ledger.getBalance('comp_a', 'rider_1');
    expect(balance.payablePaise).toBe(8_500);
    expect(h.entries.rows).toHaveLength(3);
    expect(h.entries.rows.map((e: any) => [e.type, e.amountPaise])).toEqual(
      expect.arrayContaining([
        ['ride_fare', 10_300],
        ['commission', -1_500],
        ['platform_fee', -300],
      ]),
    );
  });
});
