import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRIVACY_PURPOSE_OPTIONS,
  deletionCategoryLabel,
  deletionReasonLabel,
  deletionStatusLabel,
  deletionStatusTone,
  privacyPurposeLabel,
  purposeConsentDisplay,
  requiresStrongWithdrawalWarning,
  restrictionLabel,
  withdrawalWarning,
} from './privacy-view.ts';

test('privacy purposes include all itemized purposes and KYC warnings', () => {
  assert.equal(PRIVACY_PURPOSE_OPTIONS.length, 5);
  assert.deepEqual(
    PRIVACY_PURPOSE_OPTIONS.map((option) => option.purpose),
    ['identity_vehicle_check', 'payout_bank_check', 'commute_reminders', 'milestone_alerts', 'offers_and_savings'],
  );
  assert.equal(privacyPurposeLabel('payout_bank_check'), 'Payout bank/UPI verification');
  assert.equal(requiresStrongWithdrawalWarning('identity_vehicle_check'), true);
  assert.equal(requiresStrongWithdrawalWarning('payout_bank_check'), true);
  assert.equal(requiresStrongWithdrawalWarning('milestone_alerts'), false);
  assert.match(withdrawalWarning('payout_bank_check'), /blocks new payout, bonus and Free-Day claims/);
  assert.match(withdrawalWarning('milestone_alerts'), /alert notifications will stop/);
});

test('purpose consent display reflects KYC masks and notification flags', () => {
  const kyc = {
    kycStatus: 'identity_verified',
    identityVerified: true,
    bankVerified: false,
    canClaimPayouts: false,
    consentPurposes: ['identity_vehicle_check'],
    consentWithdrawnAt: '2026-12-23T10:00:00.000Z',
  };
  assert.deepEqual(purposeConsentDisplay({ purpose: 'identity_vehicle_check', kycStatus: kyc }), {
    label: 'Granted',
    tone: 'emerald',
  });
  assert.deepEqual(purposeConsentDisplay({ purpose: 'payout_bank_check', kycStatus: kyc }), {
    label: 'Withdrawn',
    tone: 'amber',
    withdrawnAt: '2026-12-23T10:00:00.000Z',
  });
  assert.equal(
    purposeConsentDisplay({ purpose: 'payout_bank_check', kycStatus: { ...kyc, consentPurposes: [], consentWithdrawnAt: null } }).label,
    'Not given',
  );
  assert.deepEqual(
    purposeConsentDisplay({
      purpose: 'milestone_alerts',
      kycStatus: kyc,
      notificationPurposeConsents: {
        milestone_alerts: { granted: false, withdrawnAt: '2026-12-23T10:00:00.000Z' },
      },
    }),
    { label: 'Withdrawn', tone: 'amber', withdrawnAt: '2026-12-23T10:00:00.000Z' },
  );
  assert.equal(
    purposeConsentDisplay({ purpose: 'offers_and_savings', kycStatus: kyc }).label,
    'Active',
  );
});

test('deletion status, restrictions and category/reason labels are plain language', () => {
  assert.equal(deletionStatusLabel('partially_retained'), 'Completed — some records retained by law');
  assert.equal(deletionStatusLabel('none'), 'No deletion request');
  assert.equal(deletionStatusTone('completed'), 'emerald');
  assert.equal(deletionStatusTone('partially_retained'), 'amber');
  assert.match(restrictionLabel('payout_claims_blocked'), /payouts are blocked/);
  assert.match(restrictionLabel('offers_and_savings_disabled'), /Offers & savings/);
  assert.match(deletionCategoryLabel('unverified_kyc'), /Unverified KYC/);
  assert.match(deletionCategoryLabel('tax_invoice_records'), /Tax/);
  assert.match(deletionReasonLabel('retained_for_legal_or_settlement'), /legal or settlement/);
});
