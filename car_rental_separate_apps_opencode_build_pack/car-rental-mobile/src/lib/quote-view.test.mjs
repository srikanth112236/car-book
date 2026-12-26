import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PASS_FEE_WAIVED_RIDES,
  DEFAULT_PASS_PRICE_PAISE,
  quoteDiscountLabel,
  quoteDiscountPaise,
  quotePassFeeWaivedRides,
  quotePassHint,
  quotePassPricePaise,
  quotePayablePaise,
} from './quote-view.ts';

test('quote discount and payable use v3 server fields first', () => {
  const quote = {
    discountAppliedPaise: 750,
    cashbackAppliedPaise: 1_000,
    payableTotalPaise: 6_150,
    fare: { totalChargePaise: 6_900 },
    discountRuleLabel: '5% off on rides 1, 3, 5',
    savingsLines: [
      {
        code: 'RIDE_DISCOUNT',
        label: 'Ride discount - 5% off on rides 1, 3, 5',
        amountPaise: 750,
      },
    ],
  };
  assert.equal(quoteDiscountPaise(quote), 750);
  assert.equal(quotePayablePaise(quote), 6_150);
  assert.equal(quoteDiscountLabel(quote), 'Ride discount - 5% off on rides 1, 3, 5');

  assert.equal(
    quotePayablePaise({
      discountAppliedPaise: 750,
      fare: { totalChargePaise: 6_900 },
    }),
    6_150,
  );
  assert.equal(
    quoteDiscountPaise({ cashbackAppliedPaise: 1_000 }),
    1_000,
  );
  assert.equal(
    quotePayablePaise({
      cashbackAppliedPaise: 1_000,
      fare: { totalChargePaise: 6_900 },
    }),
    5_900,
  );
  assert.equal(quoteDiscountLabel({}), 'Instant ride discount');
});

test('Pass hint shows upsell when no discount and active state when fee waived', () => {
  assert.equal(
    quotePassHint({
      discountAppliedPaise: 750,
      passAvailable: true,
      passPricePaise: 9_900,
      passMonthlyCapRides: 40,
    }),
    null,
  );
  assert.deepEqual(
    quotePassHint({
      discountAppliedPaise: 0,
      passApplied: false,
      passAvailable: true,
      passPricePaise: 9_900,
      passMonthlyCapRides: 40,
    }),
    { kind: 'upsell', pricePaise: 9_900, feeWaivedRides: 40 },
  );
  assert.deepEqual(
    quotePassHint({
      discountAppliedPaise: 0,
      passApplied: true,
      platformFeeWaived: true,
      passAvailable: true,
    }),
    {
      kind: 'active',
      pricePaise: DEFAULT_PASS_PRICE_PAISE,
      feeWaivedRides: DEFAULT_PASS_FEE_WAIVED_RIDES,
      feeWaived: true,
    },
  );
  assert.equal(quotePassHint({ passAvailable: false }), null);
  assert.equal(quotePassPricePaise({}), DEFAULT_PASS_PRICE_PAISE);
  assert.equal(quotePassFeeWaivedRides({}), DEFAULT_PASS_FEE_WAIVED_RIDES);
  assert.equal(quotePassPricePaise({ passPricePaise: 12_345 }), 12_345);
  assert.equal(quotePassFeeWaivedRides({ passMonthlyCapRides: 25 }), 25);
});
