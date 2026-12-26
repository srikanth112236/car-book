import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceBlockerLabel,
  advanceOfferSchedulePreview,
  advanceStatusLabel,
  advanceStatusTone,
  feePercentLabel,
  formatAdvanceDate,
  installmentStatusLabel,
  installmentStatusTone,
  isAdvanceOfferLive,
  ledgerReconcileLabel,
  nextUnpaidInstallment,
  repaidProgressLabel,
  repaymentRailLabel,
  unpaidInstallments,
} from './advances-view.ts';

const OFFER = {
  advanceId: 'adv_1',
  riderId: 'rider_1',
  status: 'offered',
  currency: 'INR',
  principalPaise: 20000,
  feeBps: 500,
  feePaise: 1000,
  totalRepayablePaise: 21000,
  repaidPaise: 0,
  outstandingPaise: 21000,
  installmentCount: 4,
  intervalDays: 7,
  repaymentMethod: 'payout_deduction',
  expiresAt: '2026-12-22T07:10:00.000Z',
  installments: [],
  repayments: [],
  disclosures: [],
  quote: {
    principalPaise: 20000,
    feeBps: 500,
    feePaise: 1000,
    totalRepayablePaise: 21000,
    installmentCount: 4,
    intervalDays: 7,
    installmentAmountsPaise: [5250, 5250, 5250, 5250],
  },
  ledgerReconciled: true,
};

const ACTIVE = {
  ...OFFER,
  status: 'active',
  installments: [
    {
      installmentId: 'adv_1:i1',
      sequence: 1,
      dueAt: '2026-12-29T07:00:00.000Z',
      amountPaise: 5250,
      status: 'paid',
      attempts: 1,
    },
    {
      installmentId: 'adv_1:i2',
      sequence: 2,
      dueAt: '2027-01-05T07:00:00.000Z',
      amountPaise: 5250,
      status: 'overdue',
      attempts: 1,
    },
    {
      installmentId: 'adv_1:i3',
      sequence: 3,
      dueAt: '2027-01-12T07:00:00.000Z',
      amountPaise: 5250,
      status: 'pending',
      attempts: 0,
    },
  ],
};

test('advance status, blocker and rail labels', () => {
  assert.equal(advanceStatusLabel('offered'), 'Offer ready');
  assert.equal(advanceStatusLabel('active'), 'Active');
  assert.equal(advanceStatusLabel('overdue'), 'Overdue');
  assert.equal(advanceStatusLabel('repaid'), 'Repaid');
  assert.equal(advanceStatusTone('overdue'), 'danger');
  assert.equal(advanceStatusTone('active'), 'emerald');
  assert.equal(advanceStatusTone('offered'), 'amber');
  assert.equal(installmentStatusLabel('pending'), 'Upcoming');
  assert.equal(installmentStatusLabel('failed'), 'Failed');
  assert.equal(installmentStatusTone('paid'), 'emerald');
  assert.equal(installmentStatusTone('overdue'), 'danger');
  assert.equal(repaymentRailLabel('payout_deduction'), 'Payout deduction');
  assert.equal(repaymentRailLabel('upi_mandate'), 'UPI mandate');
  assert.equal(advanceBlockerLabel('KYC_NOT_APPROVED'), 'KYC approval is required to unlock advances');
  assert.equal(advanceBlockerLabel('ADVANCE_ALREADY_OPEN'), 'Complete or use your current open advance first');
  assert.equal(advanceBlockerLabel('SOME_NEW_REASON'), 'Some new reason');
  assert.equal(feePercentLabel(500), '5.00%');
});

test('advance offer liveness, schedule preview and installment progress', () => {
  const now = new Date('2026-12-22T07:05:00.000Z').getTime();
  assert.equal(isAdvanceOfferLive(OFFER, now), true);
  assert.equal(isAdvanceOfferLive(OFFER, new Date('2026-12-22T07:11:00.000Z').getTime()), false);
  assert.equal(isAdvanceOfferLive(ACTIVE, now), false);
  assert.deepEqual(advanceOfferSchedulePreview(OFFER), [5250, 5250, 5250, 5250]);
  assert.deepEqual(advanceOfferSchedulePreview(ACTIVE), [5250, 5250, 5250]);
  assert.equal(unpaidInstallments(ACTIVE).length, 2);
  assert.equal(nextUnpaidInstallment(ACTIVE)?.installmentId, 'adv_1:i2');
  assert.equal(repaidProgressLabel(ACTIVE), '1 of 3 installments paid');
  assert.equal(repaidProgressLabel(OFFER), '4 installments after acceptance');
  assert.equal(ledgerReconcileLabel(ACTIVE), 'Ledger reconciled');
  assert.equal(
    ledgerReconcileLabel({ ...ACTIVE, ledgerReconciled: false }),
    'Ledger reconciliation pending',
  );
  assert.equal(formatAdvanceDate('not-a-date'), '');
  assert.ok(formatAdvanceDate(ACTIVE.installments[0].dueAt).length > 0);
});
