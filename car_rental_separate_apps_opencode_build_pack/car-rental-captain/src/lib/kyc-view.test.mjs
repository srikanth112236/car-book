import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bankBadge,
  consentPurposesLabel,
  formatKycDate,
  formatNameMatchScore,
  identityBadge,
  kycErrorMessage,
  kycStatusDescription,
  kycStatusLabel,
  kycStatusTone,
  maskedOrFallback,
} from './kyc-view.ts';

test('KYC status labels and badges map safely', () => {
  assert.equal(kycStatusLabel('identity_verified'), 'Identity verified');
  assert.equal(kycStatusLabel('needs_review'), 'Needs review');
  assert.equal(kycStatusLabel('rejected'), 'Verification rejected');
  assert.equal(kycStatusLabel('unverified'), 'Not verified yet');
  assert.equal(kycStatusTone('identity_verified'), 'emerald');
  assert.equal(kycStatusTone('rejected'), 'danger');
  assert.equal(kycStatusTone('needs_review'), 'amber');
  assert.match(kycStatusDescription(null), /Checking/);
  assert.match(kycStatusDescription({ kycStatus: 'unverified', identityVerified: false, bankVerified: false }), /driving licence/);
  assert.match(
    kycStatusDescription({
      kycStatus: 'identity_verified',
      identityVerified: true,
      bankVerified: false,
      canClaimPayouts: false,
    }),
    /verified only when you set up payouts/,
  );
});

test('identity and bank badges cover verified, review, rejected and payout states', () => {
  assert.deepEqual(identityBadge(null), { label: 'Identity not verified', tone: 'neutral' });
  assert.deepEqual(
    identityBadge({ kycStatus: 'identity_verified', identityVerified: true, bankVerified: false, canClaimPayouts: false }),
    { label: 'Verified Pilot', tone: 'emerald' },
  );
  assert.deepEqual(
    identityBadge({ kycStatus: 'needs_review', identityVerified: false, bankVerified: false, canClaimPayouts: false }),
    { label: 'Name review pending', tone: 'amber' },
  );
  assert.deepEqual(
    identityBadge({ kycStatus: 'rejected', identityVerified: false, bankVerified: false, canClaimPayouts: false }),
    { label: 'Verification rejected', tone: 'danger' },
  );
  assert.deepEqual(
    bankBadge({ kycStatus: 'identity_verified', identityVerified: true, bankVerified: false, canClaimPayouts: false }),
    { label: 'Verified at payout', tone: 'amber' },
  );
  assert.deepEqual(
    bankBadge({ kycStatus: 'identity_verified', identityVerified: true, bankVerified: true, canClaimPayouts: false }),
    { label: 'Bank verified', tone: 'emerald' },
  );
  assert.deepEqual(
    bankBadge({ kycStatus: 'identity_verified', identityVerified: true, bankVerified: true, canClaimPayouts: true }),
    { label: 'Payouts enabled', tone: 'emerald' },
  );
});

test('masks, score, dates and consent labels never surface raw identifiers', () => {
  assert.equal(maskedOrFallback('******1234', 'DL not added'), '******1234');
  assert.equal(maskedOrFallback('KA0120230001234', 'DL not added'), 'DL not added');
  assert.equal(maskedOrFallback(undefined, 'DL not added'), 'DL not added');
  assert.equal(formatNameMatchScore(null), '—');
  assert.equal(formatNameMatchScore(0.94), '94%');
  assert.equal(formatNameMatchScore(1.2), '100%');
  assert.equal(formatKycDate(null), 'Not recorded');
  assert.equal(formatKycDate('2026-12-23T10:00:00.000Z'), '2026-12-23');
  assert.match(consentPurposesLabel(['identity_vehicle_check', 'payout_bank_check']), /Identity & vehicle/);
  assert.match(consentPurposesLabel([]), /None recorded/);
});

test('backend KYC error codes map to plain-language messages', () => {
  assert.match(
    kycErrorMessage({ code: 'KYC_FORMAT_INVALID', reasonCode: 'DL_FORMAT_INVALID' }),
    /driving licence/,
  );
  assert.match(
    kycErrorMessage({ code: 'KYC_FORMAT_INVALID', reasonCode: 'UPI_FORMAT_INVALID' }),
    /UPI ID/,
  );
  assert.match(kycErrorMessage({ code: 'CONSENT_REQUIRED' }), /consent checkbox/);
  assert.match(kycErrorMessage({ code: 'DUPLICATE_IDENTITY' }), /another verified captain/);
  assert.match(
    kycErrorMessage({ code: 'BANK_VERIFICATION_REQUIRED', reasonCode: 'PAYOUT_CONSENT_REQUIRED' }),
    /payout bank\/UPI verification consent/,
  );
  assert.match(kycErrorMessage({ code: 'KYC_INCOMPLETE' }), /identity verification/);
  assert.match(kycErrorMessage({ code: 'KYC_PROVIDER_UNAVAILABLE' }), /temporarily unavailable/);
  assert.equal(kycErrorMessage(new Error('Network down')), 'Network down');
  assert.equal(kycErrorMessage(null, 'Fallback message'), 'Fallback message');
});
