import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDropOffBanner,
  resolveRideSplitView,
} from './dropoff-banner-view.ts';

const SPLIT = {
  bookingPaymentMode: 'split_70_30',
  companyCollectPaise: 3090,
  pilotDirectPaise: 7210,
  pilotWalletCreditPaise: 1290,
  companyShareStatus: 'confirmed',
  totalFarePaise: 10300,
};

test('green banner for split_70_30 highlights pilot direct share + secured online share + wallet credit', () => {
  const banner = buildDropOffBanner({
    bookingPaymentMode: 'split_70_30',
    split: SPLIT,
    status: 'paid',
  });
  assert.ok(banner);
  assert.equal(banner.variant, 'green');
  assert.equal(banner.code, 'split_70_30');
  assert.equal(banner.headlineAmountPaise, 7210);
  assert.equal(banner.cashToCollectPaise, 7210);
  assert.equal(banner.onlineSharePaise, 3090);
  assert.equal(banner.walletCreditPaise, 1290);
  assert.equal(banner.companyShareStatus, 'confirmed');
  assert.match(banner.headline, /72\.10/);
  assert.match(banner.subline, /30\.90/);
  assert.match(banner.subline, /secured/);
  assert.match(banner.subline, /12\.90/);
  assert.match(banner.subline, /credited/);
  assert.deepEqual(banner.actions, []);
});

test('green banner notes pending online share when split share is not yet confirmed', () => {
  const banner = buildDropOffBanner({
    bookingPaymentMode: 'split_70_30',
    split: { ...SPLIT, companyShareStatus: 'pending' },
    status: 'pending',
  });
  assert.ok(banner);
  assert.equal(banner.variant, 'green');
  assert.match(banner.subline, /pending confirmation/);
  assert.match(banner.subline, /will be credited/);
});

test('blue banner for online_100 shows ₹0 cash to collect and wallet net earnings', () => {
  const banner = buildDropOffBanner({
    bookingPaymentMode: 'online_100',
    split: {
      bookingPaymentMode: 'online_100',
      companyCollectPaise: 10300,
      pilotDirectPaise: 0,
      pilotWalletCreditPaise: 8800,
      companyShareStatus: 'confirmed',
      totalFarePaise: 10300,
    },
    status: 'paid',
  });
  assert.ok(banner);
  assert.equal(banner.variant, 'blue');
  assert.equal(banner.code, 'online_100');
  assert.equal(banner.headline, '₹0 CASH TO COLLECT');
  assert.equal(banner.cashToCollectPaise, 0);
  assert.equal(banner.walletCreditPaise, 8800);
  assert.match(banner.subline, /₹88/);
  assert.match(banner.subline, /credited/);
  assert.deepEqual(banner.actions, []);
});

test('amber NSF banner exposes pending online amount and the three actions', () => {
  const banner = buildDropOffBanner({
    bookingPaymentMode: 'split_70_30',
    split: { ...SPLIT, companyShareStatus: 'pending' },
    status: 'failed',
    nsfRecovery: { nsfDetected: true, holdPilotSettlement: true },
  });
  assert.ok(banner);
  assert.equal(banner.variant, 'amber');
  assert.equal(banner.code, 'nsf_pending');
  assert.equal(banner.pendingOnlinePaise, 3090);
  assert.equal(banner.headlineAmountPaise, 3090);
  assert.match(banner.headline, /30\.90/);
  assert.deepEqual(
    banner.actions.map((a) => [a.key, a.label]),
    [
      ['confirm_cash_upi', 'Confirm Cash/UPI Paid'],
      ['retry_link', 'Retry Link'],
      ['log_nsf_carry_over', 'Log NSF Carry-Over'],
    ],
  );
});

test('amber banner also covers a logged carry-over and uses its noted pending amount', () => {
  const banner = buildDropOffBanner({
    bookingPaymentMode: 'online_100',
    split: {
      bookingPaymentMode: 'online_100',
      companyCollectPaise: 10300,
      pilotDirectPaise: 0,
      pilotWalletCreditPaise: 8800,
      companyShareStatus: 'pending',
      totalFarePaise: 10300,
    },
    status: 'pending',
    nsfCarryOver: { logged: true, pendingOnlinePaise: 10300, status: 'carried_over' },
  });
  assert.ok(banner);
  assert.equal(banner.variant, 'amber');
  assert.equal(banner.pendingOnlinePaise, 10300);
  assert.match(banner.subline, /carry-over logged/i);
});

test('paid rides never show the NSF banner; legacy rides return no banner', () => {
  const paid = buildDropOffBanner({
    bookingPaymentMode: 'split_70_30',
    split: SPLIT,
    status: 'paid',
    nsfRecovery: { nsfDetected: true },
  });
  assert.equal(paid?.variant, 'green');

  assert.equal(
    buildDropOffBanner({ bookingPaymentMode: undefined, split: null, status: 'pending' }),
    null,
  );
  assert.equal(resolveRideSplitView({ bookingPaymentMode: 'cash' }), null);
  // Flat DTO fields (without nested split) are normalized too.
  const flat = resolveRideSplitView({
    bookingPaymentMode: 'split_70_30',
    companyCollectPaise: 3090,
    pilotDirectPaise: 7210,
    pilotWalletCreditPaise: 1290,
    companyShareStatus: 'pending',
  });
  assert.deepEqual(flat, {
    bookingPaymentMode: 'split_70_30',
    totalFarePaise: 10300,
    companyCollectPaise: 3090,
    pilotDirectPaise: 7210,
    pilotWalletCreditPaise: 1290,
    companyShareStatus: 'pending',
  });
});
