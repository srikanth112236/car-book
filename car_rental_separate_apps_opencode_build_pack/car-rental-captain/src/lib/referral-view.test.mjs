import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidReferralCodeInput,
  normalizeReferralCodeInput,
  referralProgressLabel,
  referralStatusLabel,
  referralStatusTone,
} from './referral-view.ts';

test('pilot referral labels and progress copy', () => {
  assert.equal(referralStatusLabel('pending'), 'In progress');
  assert.equal(referralStatusLabel('rewarded'), 'Reward credited');
  assert.equal(referralStatusTone('rewarded'), 'emerald');
  assert.equal(referralStatusTone('pending'), 'amber');
  assert.equal(
    referralProgressLabel({
      eventId: 'e1',
      code: 'ABCD2345',
      referrerType: 'captain',
      refereeType: 'captain',
      relation: 'referrer',
      status: 'pending',
      qualificationRule: 'captain_10_trips_in_30_days',
      qualificationProgress: 3,
      qualificationRequired: 10,
      referrerRewardPaise: 20000,
      refereeRewardPaise: 10000,
      createdAt: '2026-12-01T00:00:00.000Z',
    }),
    '3 of 10 trips',
  );
  assert.equal(
    referralProgressLabel({
      eventId: 'e2',
      code: 'ABCD2345',
      referrerType: 'captain',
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
});

test('referral code input normalization and validation', () => {
  assert.equal(normalizeReferralCodeInput(' abcd-2345 '), 'ABCD2345');
  assert.equal(isValidReferralCodeInput('ABCD2345'), true);
  assert.equal(isValidReferralCodeInput('abcd2345'), true);
  assert.equal(isValidReferralCodeInput('ABC'), false);
  assert.equal(isValidReferralCodeInput('ABCD234O'), false);
});
