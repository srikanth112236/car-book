import assert from 'node:assert/strict';
import test from 'node:test';

// Pure JS mirror checks matching src/lib/rider-payment-view.ts rules.
function shouldPlayRiderPaymentChime({ status, paymentMode, alreadyPlayed }) {
  if (alreadyPlayed) return false;
  return String(status ?? '').toLowerCase() === 'paid' && String(paymentMode ?? '').toLowerCase() === 'company_qr';
}

function clampPollIntervalMs(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 2000;
  return Math.max(500, Math.min(10000, Math.round(n)));
}

function evaluateCashBlock(summary) {
  if (!summary) return { disabled: false, reasons: [] };
  const policy = String(summary.paymentPolicy ?? '').toLowerCase();
  const caps = summary.duesCaps?.override ?? summary.duesCaps?.default;
  const hardBlocked = policy === 'online_only' || (caps?.hardCapPaise !== undefined && summary.duesPaise >= caps.hardCapPaise);
  return { disabled: hardBlocked };
}

test('chime plays once only for verified paid company_qr', () => {
  assert.equal(shouldPlayRiderPaymentChime({ status: 'paid', paymentMode: 'company_qr', alreadyPlayed: false }), true);
  assert.equal(shouldPlayRiderPaymentChime({ status: 'paid', paymentMode: 'company_qr', alreadyPlayed: true }), false);
  assert.equal(shouldPlayRiderPaymentChime({ status: 'pending', paymentMode: 'company_qr', alreadyPlayed: false }), false);
  assert.equal(shouldPlayRiderPaymentChime({ status: 'paid', paymentMode: 'cash', alreadyPlayed: false }), false);
  assert.equal(shouldPlayRiderPaymentChime({ status: 'paid', paymentMode: 'online', alreadyPlayed: false }), false);
});

test('poll interval clamps to 500..10000ms with 2000ms default', () => {
  assert.equal(clampPollIntervalMs(undefined), 2000);
  assert.equal(clampPollIntervalMs(100), 500);
  assert.equal(clampPollIntervalMs(3500), 3500);
  assert.equal(clampPollIntervalMs(99999), 10000);
});

test('cash disabled when ONLINE_ONLY or dues >= hard cap', () => {
  assert.equal(evaluateCashBlock({ paymentPolicy: 'online_only', duesPaise: 0 }).disabled, true);
  assert.equal(
    evaluateCashBlock({
      paymentPolicy: 'standard',
      duesPaise: 50000,
      duesCaps: { default: { softCapPaise: 30000, hardCapPaise: 50000 } },
    }).disabled,
    true,
  );
  assert.equal(
    evaluateCashBlock({
      paymentPolicy: 'standard',
      duesPaise: 10000,
      duesCaps: { default: { softCapPaise: 30000, hardCapPaise: 50000 } },
    }).disabled,
    false,
  );
});
