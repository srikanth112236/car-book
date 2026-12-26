import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatSplitAmount,
  resolveCustomerPaymentSplit,
} from './payment-split-view.ts';

const SPLIT_QUOTE = {
  bookingPaymentMode: 'split_70_30',
  totalFarePaise: 10300,
  commissionPaise: 1500,
  platformFeePaise: 300,
  companyCollectPaise: 3090,
  pilotDirectPaise: 7210,
  pilotWalletCreditPaise: 1290,
  companyShareStatus: 'pending',
};

test('formats split amounts as Indian rupees', () => {
  assert.equal(formatSplitAmount(3090), '₹30.90');
  assert.equal(formatSplitAmount(10300), '₹103');
  assert.equal(formatSplitAmount(7210), '₹72.10');
  assert.equal(formatSplitAmount(500), '₹5');
});

test('split_70_30 shows online amount to Kwiqdo vs direct Cash/UPI to pilot', () => {
  const pending = resolveCustomerPaymentSplit({
    bookingPaymentMode: 'split_70_30',
    quoteSplit: SPLIT_QUOTE,
    status: 'pending',
  });
  assert.ok(pending);
  assert.equal(pending.bookingPaymentMode, 'split_70_30');
  assert.equal(pending.modeBadge, '70/30 SPLIT');
  assert.equal(pending.title, '70/30 booking split');
  assert.equal(pending.companyCollectPaise, 3090);
  assert.equal(pending.pilotDirectPaise, 7210);
  assert.equal(pending.pilotWalletCreditPaise, 1290);
  assert.equal(pending.onlinePayablePaise, 3090);
  assert.equal(pending.directPayablePaise, 7210);
  assert.equal(pending.onlineLabel, 'Online to Kwiqdo');
  assert.equal(pending.directLabel, 'Cash / UPI to pilot');
  assert.equal(pending.onlineLine, '₹30.90 to Kwiqdo');
  assert.equal(pending.directLine, '₹72.10 Cash/UPI to pilot');
  assert.equal(pending.statusLabel, 'Pay online share to confirm');
  assert.equal(pending.companyShareStatus, 'pending');
  assert.equal(pending.paid, false);
  assert.equal(
    pending.chip,
    '70/30 split · ₹30.90 to Kwiqdo · ₹72.10 Cash/UPI to pilot',
  );
  assert.match(pending.disclosure, /Pay the online share in the app/);
});

test('split_70_30 paid state marks the online share secured and nets discounts off the online share', () => {
  const paid = resolveCustomerPaymentSplit({
    bookingPaymentMode: 'split_70_30',
    split: { ...SPLIT_QUOTE, companyShareStatus: 'confirmed' },
    status: 'paid',
  });
  assert.ok(paid);
  assert.equal(paid.paid, true);
  assert.equal(paid.companyShareStatus, 'confirmed');
  assert.equal(paid.statusLabel, 'Online share secured');

  const discounted = resolveCustomerPaymentSplit({
    bookingPaymentMode: 'split_70_30',
    fareBreakdown: { split: SPLIT_QUOTE },
    discountAppliedPaise: 900,
    status: 'pending',
  });
  assert.ok(discounted);
  assert.equal(discounted.onlinePayablePaise, 2190);
  assert.equal(discounted.directPayablePaise, 7210);
  assert.equal(discounted.onlineLine, '₹21.90 to Kwiqdo');
  assert.equal(discounted.chip, '70/30 split · ₹21.90 to Kwiqdo · ₹72.10 Cash/UPI to pilot');
});

test('online_100 shows paid 100% online with ₹0 cash to pilot', () => {
  const pending = resolveCustomerPaymentSplit({
    bookingPaymentMode: 'online_100',
    quoteSplit: {
      bookingPaymentMode: 'online_100',
      totalFarePaise: 10300,
      companyCollectPaise: 10300,
      pilotDirectPaise: 0,
      pilotWalletCreditPaise: 8800,
    },
    status: 'pending',
  });
  assert.ok(pending);
  assert.equal(pending.modeBadge, '100% ONLINE');
  assert.equal(pending.title, '100% online booking');
  assert.equal(pending.onlinePayablePaise, 10300);
  assert.equal(pending.directPayablePaise, 0);
  assert.equal(pending.directLine, '₹0 cash to pilot');
  assert.equal(pending.statusLabel, 'Pay 100% online in the app');
  assert.equal(pending.chip, '100% online · ₹103 paid online · ₹0 cash to pilot');

  const paid = resolveCustomerPaymentSplit({
    bookingPaymentMode: 'online_100',
    split: {
      bookingPaymentMode: 'online_100',
      totalFarePaise: 10300,
      companyCollectPaise: 10300,
      pilotDirectPaise: 0,
      pilotWalletCreditPaise: 8800,
      companyShareStatus: 'confirmed',
    },
    paymentStatus: 'paid',
  });
  assert.ok(paid);
  assert.equal(paid.paid, true);
  assert.equal(paid.statusLabel, 'Paid 100% online');
  assert.equal(paid.onlineLabel, 'Paid online');
});

test('flat payment DTO fields and legacy rides are handled safely', () => {
  const flat = resolveCustomerPaymentSplit({
    bookingPaymentMode: 'split_70_30',
    companyCollectPaise: 3090,
    pilotDirectPaise: 7210,
    pilotWalletCreditPaise: 1290,
    companyShareStatus: 'confirmed',
    totalChargePaise: 10300,
    status: 'paid',
  });
  assert.ok(flat);
  assert.equal(flat.companyCollectPaise, 3090);
  assert.equal(flat.pilotDirectPaise, 7210);
  assert.equal(flat.statusLabel, 'Online share secured');

  // Legacy rides without a split mode render nothing.
  assert.equal(resolveCustomerPaymentSplit({ bookingPaymentMode: undefined }), null);
  assert.equal(resolveCustomerPaymentSplit({ bookingPaymentMode: 'cash' }), null);
  assert.equal(
    resolveCustomerPaymentSplit({ fareBreakdown: { totalChargePaise: 7400 } }),
    null,
  );
  assert.equal(resolveCustomerPaymentSplit(null), null);
});
