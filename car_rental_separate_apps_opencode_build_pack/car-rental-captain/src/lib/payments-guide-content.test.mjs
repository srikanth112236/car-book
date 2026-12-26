import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PAYMENTS_GUIDE_EXAMPLE,
  PILOT_PAYMENTS_GUIDE_TOPICS,
  PAYMENTS_GUIDE_TITLE,
} from './payments-guide-content.ts';

test('pilot payments guide covers the 5 required topics', () => {
  assert.equal(PAYMENTS_GUIDE_TITLE, 'Pilot Payments Guide');
  assert.equal(PILOT_PAYMENTS_GUIDE_TOPICS.length, 5);
  assert.deepEqual(
    PILOT_PAYMENTS_GUIDE_TOPICS.map((topic) => topic.id),
    ['split_direct', 'company_share', 'online_100', 'payout_slabs', 'nsf_dropoff'],
  );
  const text = PILOT_PAYMENTS_GUIDE_TOPICS.map((t) => `${t.title} ${t.body} ${t.bullets.join(' ')}`).join(' ');
  assert.match(text, /70%/);
  assert.match(text, /Cash or to your own UPI/i);
  assert.match(text, /₹3 platform fee/);
  assert.match(text, /excess/i);
  assert.match(text, /₹0 CASH TO COLLECT/);
  assert.match(text, /12:00 AM IST/);
  assert.match(text, /15-Minute Priority/);
  assert.match(text, /Next-Day \(T\+1 — ₹0 Fee\)/);
  assert.match(text, /Standard \(T\+2 — ₹0 Fee\)/);
  assert.match(text, /Confirm Cash\/UPI Paid/);
  assert.match(text, /Retry Link/);
  assert.match(text, /Log NSF Carry-Over/);
});

test('payments guide worked example reconciles the 70/30 split', () => {
  const ex = PAYMENTS_GUIDE_EXAMPLE;
  assert.equal(ex.fareSubtotalPaise + ex.platformFeePaise, ex.totalChargePaise);
  assert.equal(ex.companyCollectPaise + ex.pilotDirectPaise, ex.totalChargePaise);
  assert.equal(ex.companyCollectPaise - ex.commissionPaise - ex.platformFeePaise, ex.pilotWalletCreditPaise);
  assert.equal(ex.pilotDirectPaise + ex.pilotWalletCreditPaise, ex.pilotNetTotalPaise);
  assert.equal(ex.pilotNetTotalPaise, ex.fareSubtotalPaise - ex.commissionPaise);
  assert.equal(ex.companyCollectPaise, 3_090);
  assert.equal(ex.pilotDirectPaise, 7_210);
  assert.equal(ex.pilotWalletCreditPaise, 1_290);
});
