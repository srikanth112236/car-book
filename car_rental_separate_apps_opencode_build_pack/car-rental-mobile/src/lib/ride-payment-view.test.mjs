import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fareDiscountLabel,
  fareDiscountPaise,
  fareTotals,
} from './ride-payment-view.ts';

test('fare totals prefer explicit server fare before discount and net payable', () => {
  const input = {
    lockedFarePaise: 7_400,
    fareBeforeDiscountPaise: 7_400,
    totalPayablePaise: 6_650,
    discountAppliedPaise: 750,
    discountRuleLabel: '5% off on rides 1, 3, 5',
    savingsLines: [
      {
        code: 'RIDE_DISCOUNT',
        label: 'Ride discount - 5% off on rides 1, 3, 5',
        amountPaise: 750,
      },
    ],
  };
  const totals = fareTotals(input);
  assert.deepEqual(totals, {
    fareBeforeDiscountPaise: 7_400,
    discountPaise: 750,
    totalPayablePaise: 6_650,
  });
  assert.equal(fareDiscountPaise(input), 750);
  assert.equal(fareDiscountLabel(input), 'Ride discount - 5% off on rides 1, 3, 5');
});

test('fare totals fall back to gross/discount/amount fields safely', () => {
  assert.deepEqual(
    fareTotals({
      lockedFarePaise: 7_400,
      amountDuePaise: 6_400,
      cashbackAppliedPaise: 1_000,
    }),
    {
      fareBeforeDiscountPaise: 7_400,
      discountPaise: 1_000,
      totalPayablePaise: 6_400,
    },
  );
  assert.deepEqual(
    fareTotals({
      totalChargePaise: 7_400,
      amountPaidPaise: 7_400,
      amountDuePaise: 0,
    }),
    {
      fareBeforeDiscountPaise: 7_400,
      discountPaise: 0,
      totalPayablePaise: 7_400,
    },
  );
  assert.equal(fareDiscountLabel({}), 'Instant ride discount');
});
