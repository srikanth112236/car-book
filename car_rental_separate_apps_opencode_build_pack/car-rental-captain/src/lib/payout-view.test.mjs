import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPayoutSlabCards,
  buildStatementBreakdownRows,
  formatIstClock,
  formatPayoutFeeLabel,
  normalizePayoutSpeedSlab,
  parseRupeesToPaise,
  payoutBlockerLabel,
  payoutErrorMessage,
  payoutItemTimingLabel,
  payoutQuotaResetCopy,
  payoutSlabLabel,
  payoutStatusLabel,
  payoutStatusTone,
  resolvePayoutQuota,
  statementRangeForTab,
} from './payout-view.ts';

test('statement ranges use IST day/week/month boundaries', () => {
  const now = new Date('2026-12-23T07:00:00.000Z'); // Wed Dec 23, 12:30 IST
  assert.deepEqual(statementRangeForTab('today', now), {
    from: '2026-12-22T18:30:00.000Z',
    to: '2026-12-23T18:30:00.000Z',
  });
  assert.deepEqual(statementRangeForTab('week', now), {
    from: '2026-12-20T18:30:00.000Z', // Mon Dec 21 IST
    to: '2026-12-23T18:30:00.000Z',
  });
  assert.deepEqual(statementRangeForTab('month', now), {
    from: '2026-11-30T18:30:00.000Z', // Dec 1 IST
    to: '2026-12-23T18:30:00.000Z',
  });
  assert.deepEqual(statementRangeForTab('statement', now), statementRangeForTab('month', now));
  // Sunday Dec 27 IST belongs to the week starting Mon Dec 22 IST? No: Dec 27 2026 is Sunday,
  // its Monday is Dec 21 IST (Dec 20 18:30Z).
  const sunday = new Date('2026-12-27T04:00:00.000Z'); // 09:30 IST Sunday
  assert.equal(statementRangeForTab('week', sunday).from, '2026-12-20T18:30:00.000Z');
});

test('rupee input parsing accepts plain amounts and rejects junk', () => {
  assert.equal(parseRupeesToPaise('500'), 50_000);
  assert.equal(parseRupeesToPaise('₹1,250.50'), 125_050);
  assert.equal(parseRupeesToPaise(' 12.5 '), 1250);
  assert.equal(parseRupeesToPaise(''), null);
  assert.equal(parseRupeesToPaise('0'), null);
  assert.equal(parseRupeesToPaise('-10'), null);
  assert.equal(parseRupeesToPaise('10.999'), null);
  assert.equal(parseRupeesToPaise('abc'), null);
});

test('payout labels and statement breakdown are plain-language', () => {
  assert.equal(payoutStatusLabel('paid'), 'Paid');
  assert.equal(payoutStatusTone('paid'), 'emerald');
  assert.equal(payoutStatusTone('processing'), 'amber');
  assert.match(payoutBlockerLabel('LINKED_ACCOUNT_MISSING'), /payout account/);
  assert.match(payoutBlockerLabel('BANK_VERIFICATION_REQUIRED'), /bank\/UPI/);
  assert.match(payoutBlockerLabel('KYC_INCOMPLETE'), /identity verification/);
  assert.match(payoutBlockerLabel('CONSENT_REQUIRED'), /consent/);
  assert.match(payoutBlockerLabel('SOME_NEW_CODE'), /some new code/);

  const rows = buildStatementBreakdownRows({
    grossFarePaise: 14200,
    commissionPaise: 1065,
    netRideEarningsPaise: 13135,
    bonusesPaise: 500,
    freeDayCommissionSavedPaise: 852,
    slabSavingsVs15Paise: 1065,
    penaltiesPaise: 200,
    adjustmentsPaise: -50,
    payoutFeesPaise: 500,
    payoutsPaise: 3000,
    rideCount: 2,
  });
  const byKey = Object.fromEntries(rows.map((row) => [row.key, row.amountPaise]));
  assert.deepEqual(byKey, {
    gross: 14200,
    commission: -1065,
    bonuses: 500,
    freeDay: 852,
    slab: 1065,
    penalties: -200,
    adjustments: -50,
    fees: -500,
    payouts: -3000,
  });
});

test('payout speed slabs: cards, fees and selection (server options with fallbacks)', () => {
  const cards = buildPayoutSlabCards(
    {
      instantPayoutFeePaise: 500,
      defaultSlab: 'instant_15m',
      speedSlabs: [
        { speedSlab: 'instant_15m', label: '15-Minute Priority', arrivalLabel: 'Within ~15 minutes', feePaise: 500, available: true },
        { speedSlab: 't_plus_1', label: 'Next-Day (T+1)', arrivalLabel: 'Next business day', feePaise: 0, available: true },
        { speedSlab: 't_plus_2', label: 'Standard (T+2)', arrivalLabel: 'Up to 2 business days', feePaise: 0, available: true },
      ],
    },
    't_plus_1',
  );
  assert.deepEqual(cards.map((c) => [c.key, c.title, c.arrival, c.feePaise, c.selected]), [
    ['instant_15m', '15-Minute Priority · ₹5 fee', 'Within ~15 minutes', 500, false],
    ['t_plus_1', 'Next-Day (T+1 — ₹0 Fee)', 'Next business day', 0, true],
    ['t_plus_2', 'Standard (T+2 — ₹0 Fee)', 'Up to 2 business days', 0, false],
  ]);
  // Fallback when server omits speedSlabs (older backend): fee defaults to snapshot fee.
  const fallback = buildPayoutSlabCards({ estimatedFeePaise: 0 }, null);
  assert.deepEqual(fallback.map((c) => [c.key, c.title, c.feePaise, c.selected]), [
    ['instant_15m', '15-Minute Priority · Free', 0, true],
    ['t_plus_1', 'Next-Day (T+1 — ₹0 Fee)', 0, false],
    ['t_plus_2', 'Standard (T+2 — ₹0 Fee)', 0, false],
  ]);
  assert.equal(formatPayoutFeeLabel(500), '₹5 fee');
  assert.equal(formatPayoutFeeLabel(0), '₹0 fee');
  assert.equal(formatPayoutFeeLabel(250), '₹2.50 fee');
  assert.equal(normalizePayoutSpeedSlab('standard'), 't_plus_1');
  assert.equal(normalizePayoutSpeedSlab('same_day'), 'instant_15m');
  assert.equal(payoutSlabLabel('instant_15m'), '15-Minute Priority');
});

test('daily quota resolves 1 request per IST day with 12:00 AM IST reset copy', () => {
  const now = new Date('2026-12-23T07:00:00.000Z'); // 12:30 PM IST
  const fresh = resolvePayoutQuota({ maxPerDay: 1, payoutsToday: 0 }, now);
  assert.deepEqual(fresh, {
    used: 0,
    max: 1,
    remaining: 1,
    label: '0/1',
    resetsAt: '2026-12-23T18:30:00.000Z',
    resetsAtLabel: '12:00 AM IST',
    limitReached: false,
  });
  assert.equal(payoutQuotaResetCopy(fresh), 'Resets 12:00 AM IST');

  const used = resolvePayoutQuota(
    { maxPerDay: 1, payoutsToday: 1, nextAllowedAt: '2026-12-24T00:00:00.000+05:30' },
    now,
  );
  assert.equal(used.label, '1/1');
  assert.equal(used.limitReached, true);
  assert.equal(used.remaining, 0);
  assert.equal(payoutQuotaResetCopy(used), 'Quota used · next request allowed after 12:00 AM IST');
  assert.equal(formatIstClock('2026-12-24T00:00:00.000+05:30'), '12:00 AM IST');
  assert.equal(formatIstClock('2026-12-23T18:30:00.000Z'), '12:00 AM IST');
  assert.equal(formatIstClock('2026-12-23T06:45:00.000Z'), '12:15 PM IST');
});

test('429 PAYOUT_DAILY_LIMIT_REACHED maps to friendly nextAllowedAt copy', () => {
  const msg = payoutErrorMessage({
    status: 429,
    code: 'PAYOUT_DAILY_LIMIT_REACHED',
    reasonCode: 'DAILY_REQUEST_LIMIT',
    payload: { nextAllowedAt: '2026-12-24T00:00:00.000+05:30' },
    message: 'Only 1 payout request allowed per IST day',
  });
  assert.equal(
    msg,
    'Daily payout limit reached (1 request per IST day). Next request allowed after 12:00 AM IST.',
  );
  assert.match(
    payoutErrorMessage({ status: 422, reasonCode: 'BANK_VERIFICATION_REQUIRED', message: 'x' }),
    /bank\/UPI/,
  );
  assert.equal(payoutErrorMessage({ message: 'Network down' }), 'Network down');
  assert.match(payoutBlockerLabel('PAYOUT_DAILY_LIMIT_REACHED'), /1 request per IST day/);
});

test('recent payout rows show slab + eligible timing for T+1/T+2', () => {
  assert.equal(
    payoutItemTimingLabel({
      payoutId: 'p1',
      amountPaise: 100000,
      feePaise: 0,
      netPayoutPaise: 100000,
      status: 'requested',
      speedSlab: 't_plus_1',
      eligibleAt: '2026-12-23T18:30:00.000Z',
      requestedAt: '2026-12-23T07:00:00.000Z',
    }),
    'Next-Day (T+1) · eligible 12:00 AM IST',
  );
  assert.equal(
    payoutItemTimingLabel({
      payoutId: 'p2',
      amountPaise: 100000,
      feePaise: 500,
      netPayoutPaise: 99500,
      status: 'paid',
      speedSlab: 'instant_15m',
      requestedAt: '2026-12-23T07:00:00.000Z',
    }),
    '15-Minute Priority',
  );
});
