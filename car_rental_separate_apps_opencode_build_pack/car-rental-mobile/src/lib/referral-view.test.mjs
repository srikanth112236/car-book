import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidReferralCodeInput,
  normalizeReferralCodeInput,
  referralProgressLabel,
  referralStatusLabel,
  referralStatusTone,
} from './referral-view.ts';

test('customer referral labels, progress and code validation', () => {
  assert.equal(referralStatusLabel('rewarded'), 'Bonus credited');
  assert.equal(referralStatusTone('rewarded'), 'emerald');
  assert.equal(referralStatusTone('qualified'), 'amber');
  assert.equal(
    referralProgressLabel({
      eventId: 'e1',
      code: 'ABCD2345',
      referrerType: 'customer',
      refereeType: 'customer',
      relation: 'referrer',
      status: 'pending',
      qualificationRule: 'customer_first_completed_paid_ride',
      qualificationProgress: 0,
      qualificationRequired: 1,
      referrerRewardPaise: 10000,
      refereeRewardPaise: 10000,
      createdAt: '2026-12-01T00:00:00.000Z',
    }),
    'Waiting for first paid ride',
  );
  assert.equal(normalizeReferralCodeInput(' abcd-2345 '), 'ABCD2345');
  assert.equal(isValidReferralCodeInput('ABCD2345'), true);
  assert.equal(isValidReferralCodeInput('ABCD234O'), false);
  assert.equal(isValidReferralCodeInput('ABC'), false);
});
