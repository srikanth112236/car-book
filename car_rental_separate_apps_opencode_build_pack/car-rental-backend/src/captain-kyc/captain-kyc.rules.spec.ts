import {
  buildDuplicateIdentityFilter,
  buildLegacyCaptainKycRecord,
  buildVehicleIdentityDigests,
  computeHolderNameSimilarity,
  computeKycExpiresAt,
  evaluateDuplicateIdentity,
  evaluateHolderNameMatch,
  evaluateKycConsent,
  evaluatePayoutEligibility,
  hashBankOrUpi,
  hashKycIdentifier,
  isActiveVerifiedKycRecord,
  isLegacyApprovedKycRider,
  isUnverifiedKycExpired,
  maskBankAccountNumber,
  maskDlNumber,
  maskLastFour,
  maskRcNumber,
  maskUpiId,
  normalizeHolderName,
  validateBankAccountNumber,
  validateBankOrUpiDetails,
  validateDlNumber,
  validateIfscCode,
  validateRcNumber,
  validateUpiId,
} from './captain-kyc.rules';
import { KYC_ERROR_CODES } from './captain-kyc.constants';

const PEPPER = 'unit-test-kyc-pepper-0123456789';
const NOW = new Date('2026-12-23T10:00:00.000Z');

describe('captain KYC Stage 0 rules (C1.2–C1.6)', () => {
  describe('C1.2 format validation + normalization', () => {
    it('normalizes and validates DL numbers', () => {
      expect(validateDlNumber('ka01-2023-0001234')).toEqual({
        ok: true,
        normalized: 'KA0120230001234',
      });
      expect(validateDlNumber('  KA 01 2023 0001234 ')).toEqual({
        ok: true,
        normalized: 'KA0120230001234',
      });
      expect(validateDlNumber('ABC123').ok).toBe(false);
      expect(validateDlNumber('KA01AB1234').ok).toBe(false);
      expect(validateDlNumber('')).toMatchObject({ ok: false, code: 'DL_FORMAT_INVALID' });
    });

    it('normalizes and validates RC numbers (standard + BH series)', () => {
      expect(validateRcNumber('ka01-ab-1234')).toEqual({ ok: true, normalized: 'KA01AB1234' });
      expect(validateRcNumber('KA01ABC1234')).toEqual({ ok: true, normalized: 'KA01ABC1234' });
      expect(validateRcNumber('22 bh 1234 ab')).toEqual({ ok: true, normalized: '22BH1234AB' });
      expect(validateRcNumber('KA01AB12')).toMatchObject({ ok: false, code: 'RC_FORMAT_INVALID' });
      expect(validateRcNumber('not-an-rc').ok).toBe(false);
    });

    it('validates IFSC, bank account and UPI formats', () => {
      expect(validateIfscCode('hdfc0001234')).toEqual({ ok: true, normalized: 'HDFC0001234' });
      expect(validateIfscCode('HDFC1001234')).toMatchObject({ ok: false, code: 'IFSC_FORMAT_INVALID' });
      expect(validateBankAccountNumber('123 456 789012')).toEqual({
        ok: true,
        normalized: '123456789012',
      });
      expect(validateBankAccountNumber('12345')).toMatchObject({
        ok: false,
        code: 'BANK_ACCOUNT_FORMAT_INVALID',
      });
      expect(validateBankAccountNumber('1234567890123456789').ok).toBe(false);
      expect(validateUpiId(' Asha.Rao@OKAxis ')).toEqual({
        ok: true,
        normalized: 'asha.rao@okaxis',
      });
      expect(validateUpiId('no-at-sign')).toMatchObject({ ok: false, code: 'UPI_FORMAT_INVALID' });
      expect(validateUpiId('a@b').ok).toBe(false);
    });

    it('validates bank/UPI payout details as a discriminated bundle', () => {
      const bank = validateBankOrUpiDetails({
        method: 'bank',
        accountHolderName: 'Asha Rao',
        accountNumber: '123 456 789012',
        ifscCode: 'hdfc0001234',
      });
      expect(bank).toMatchObject({
        ok: true,
        value: {
          method: 'bank',
          accountNumber: '123456789012',
          ifscCode: 'HDFC0001234',
          accountHolderName: 'Asha Rao',
          masked: '******9012',
        },
      });
      const upi = validateBankOrUpiDetails({
        method: 'upi',
        accountHolderName: 'Asha Rao',
        upiId: 'Asha.Rao@OKAxis',
      });
      expect(upi).toMatchObject({
        ok: true,
        value: {
          method: 'upi',
          upiId: 'asha.rao@okaxis',
          accountHolderName: 'Asha Rao',
          masked: '******axis',
        },
      });
      expect(
        validateBankOrUpiDetails({
          method: 'bank',
          accountHolderName: 'Asha Rao',
          accountNumber: 'bad',
          ifscCode: 'HDFC0001234',
        }).ok,
      ).toBe(false);
      expect(
        validateBankOrUpiDetails({
          method: 'bank',
          accountHolderName: 'Asha Rao',
          accountNumber: '123456789012',
          ifscCode: 'BAD',
        }).ok,
      ).toBe(false);
      expect(
        validateBankOrUpiDetails({ method: 'upi', accountHolderName: 'Asha Rao', upiId: 'bad' }).ok,
      ).toBe(false);
      expect(
        validateBankOrUpiDetails({ method: 'card', accountHolderName: 'Asha Rao' }),
      ).toMatchObject({ ok: false, code: 'BANK_OR_UPI_FORMAT_INVALID' });
      expect(
        validateBankOrUpiDetails({ method: 'bank', accountHolderName: 'A', accountNumber: '123456' }),
      ).toMatchObject({ ok: false, code: 'BANK_OR_UPI_FORMAT_INVALID' });
    });
  });

  describe('C1.3 masks + peppered hashes', () => {
    it('masks identifiers to last-4 only', () => {
      expect(maskLastFour('123456789012')).toBe('******9012');
      expect(maskLastFour('ab')).toBe('**');
      expect(maskLastFour('')).toBe('');
      expect(maskDlNumber('KA0120230001234')).toBe('******1234');
      expect(maskRcNumber('KA01AB1234')).toBe('******1234');
      expect(maskBankAccountNumber('123456789012')).toBe('******9012');
      expect(maskUpiId('Asha.Rao@OKAxis')).toBe('******axis');
      for (const masked of [
        maskDlNumber('KA0120230001234'),
        maskRcNumber('KA01AB1234'),
        maskBankAccountNumber('123456789012'),
        maskUpiId('asha.rao@okaxis'),
      ]) {
        expect(masked.startsWith('******')).toBe(true);
        expect(masked.length).toBeLessThanOrEqual('KA0120230001234'.length + 6);
      }
    });

    it('produces deterministic peppered SHA-256 hashes', () => {
      const a = hashKycIdentifier('dl', 'KA0120230001234', PEPPER);
      const b = hashKycIdentifier('dl', 'KA0120230001234', PEPPER);
      expect(a).toBe(b);
      expect(a).toMatch(/^[a-f0-9]{64}$/);
      expect(a).not.toContain('KA0120230001234');
      expect(hashKycIdentifier('dl', 'KA0120230001234', `${PEPPER}-rotated`)).not.toBe(a);
      expect(hashKycIdentifier('rc', 'KA0120230001234', PEPPER)).not.toBe(a);
      expect(() => hashKycIdentifier('dl', '', PEPPER)).toThrow();
      expect(() => hashKycIdentifier('dl', 'KA0120230001234', '')).toThrow();
    });

    it('hashes bank vs UPI payout destinations distinctly', () => {
      const bank = validateBankOrUpiDetails({
        method: 'bank',
        accountHolderName: 'Asha Rao',
        accountNumber: '123456789012',
        ifscCode: 'HDFC0001234',
      });
      const upi = validateBankOrUpiDetails({
        method: 'upi',
        accountHolderName: 'Asha Rao',
        upiId: 'asha.rao@okaxis',
      });
      if (!bank.ok || !upi.ok) throw new Error('fixtures must validate');
      const bankHash = hashBankOrUpi(bank.value, PEPPER);
      const upiHash = hashBankOrUpi(upi.value, PEPPER);
      expect(bankHash).toMatch(/^[a-f0-9]{64}$/);
      expect(bankHash).toBe(hashBankOrUpi(bank.value, PEPPER));
      expect(upiHash).toBe(hashBankOrUpi(upi.value, PEPPER));
      expect(bankHash).not.toBe(upiHash);
      expect(bankHash).not.toContain('123456789012');
      expect(upiHash).not.toContain('asha.rao@okaxis');
    });

    it('builds DL/RC digests and stops before hashing when format is invalid', () => {
      const ok = buildVehicleIdentityDigests({
        dlNumber: 'ka0120230001234',
        rcNumber: 'ka01ab1234',
        pepper: PEPPER,
      });
      expect(ok).toMatchObject({
        ok: true,
        dlNormalized: 'KA0120230001234',
        rcNormalized: 'KA01AB1234',
        dlMasked: '******1234',
      });
      if (!ok.ok) throw new Error('expected valid');
      expect(ok.dlHash).toBe(hashKycIdentifier('dl', 'KA0120230001234', PEPPER));
      expect(ok.rcHash).toBe(hashKycIdentifier('rc', 'KA01AB1234', PEPPER));
      const bad = buildVehicleIdentityDigests({
        dlNumber: 'bad',
        rcNumber: 'KA01AB1234',
        pepper: PEPPER,
      });
      expect(bad).toMatchObject({ ok: false, code: 'DL_FORMAT_INVALID' });
      expect(JSON.stringify(bad)).not.toContain('dlHash');
    });
  });

  describe('C1.4 holder-name cross-match scoring', () => {
    it('normalizes names and computes order-insensitive similarity', () => {
      expect(normalizeHolderName('  Asha   K. Rao! ')).toBe('asha k rao');
      expect(computeHolderNameSimilarity('Asha Rao', 'asha rao')).toBe(1);
      expect(computeHolderNameSimilarity('Asha Rao', 'Rao Asha')).toBe(1);
      expect(computeHolderNameSimilarity('Asha Rao', 'Asha R')).toBeGreaterThanOrEqual(0.85);
      expect(computeHolderNameSimilarity('Asha Rao', 'Vikram Singh')).toBeLessThan(0.5);
      expect(computeHolderNameSimilarity('', 'Asha Rao')).toBe(0);
    });

    it('marks mismatches beyond tolerance as needs_review', () => {
      const match = evaluateHolderNameMatch('Asha Rao', 'Rao Asha', { tolerance: 0.85 });
      expect(match).toMatchObject({ score: 1, tolerance: 0.85, matched: true, decision: 'match' });
      const initial = evaluateHolderNameMatch('Asha Rao', 'Asha R', { tolerance: 0.85 });
      expect(initial.matched).toBe(true);
      expect(initial.decision).toBe('match');
      const mismatch = evaluateHolderNameMatch('Asha Rao', 'Vikram Singh', { tolerance: 0.85 });
      expect(mismatch.matched).toBe(false);
      expect(mismatch.decision).toBe('needs_review');
      expect(mismatch.score).toBeGreaterThanOrEqual(0);
      expect(mismatch.score).toBeLessThanOrEqual(1);
      const envDriven = evaluateHolderNameMatch('Asha Rao', 'Asha Raha', {
        env: { KYC_NAME_MATCH_TOLERANCE: '0.99' },
      });
      expect(envDriven.tolerance).toBe(0.99);
      expect(envDriven.decision).toBe('needs_review');
    });
  });

  describe('C1.5 TTL retention helpers', () => {
    it('sets TTL for unverified states and clears it once identity_verified', () => {
      expect(computeKycExpiresAt('unverified', NOW, {})).toEqual(
        new Date(NOW.getTime() + 30 * 86400_000),
      );
      expect(computeKycExpiresAt('needs_review', NOW, {})).toEqual(
        new Date(NOW.getTime() + 30 * 86400_000),
      );
      expect(computeKycExpiresAt('rejected', NOW, { KYC_UNVERIFIED_TTL_DAYS: '7' })).toEqual(
        new Date(NOW.getTime() + 7 * 86400_000),
      );
      expect(computeKycExpiresAt('identity_verified', NOW, {})).toBeNull();
    });

    it('detects expired unverified records without touching verified ones', () => {
      const past = new Date(NOW.getTime() - 1000);
      const future = new Date(NOW.getTime() + 1000);
      expect(isUnverifiedKycExpired({ status: 'unverified', expiresAt: past }, NOW)).toBe(true);
      expect(isUnverifiedKycExpired({ status: 'needs_review', expiresAt: past }, NOW)).toBe(true);
      expect(isUnverifiedKycExpired({ status: 'unverified', expiresAt: future }, NOW)).toBe(false);
      expect(isUnverifiedKycExpired({ status: 'unverified', expiresAt: null }, NOW)).toBe(false);
      expect(isUnverifiedKycExpired({ status: 'identity_verified', expiresAt: past }, NOW)).toBe(false);
    });
  });

  describe('C1.6 consent gate, payout eligibility and duplicate identity', () => {
    it('requires literal true consent and matching itemized purposes', () => {
      expect(
        evaluateKycConsent({ consentGiven: false, requiredPurpose: 'identity_vehicle_check' }),
      ).toMatchObject({ allowed: false, code: 'CONSENT_REQUIRED', purposes: [] });
      expect(
        evaluateKycConsent({ requiredPurpose: 'identity_vehicle_check' }),
      ).toMatchObject({ allowed: false, code: 'CONSENT_REQUIRED' });
      expect(
        evaluateKycConsent({ consentGiven: 'true', requiredPurpose: 'identity_vehicle_check' }),
      ).toMatchObject({ allowed: false, code: 'CONSENT_REQUIRED' });
      expect(
        evaluateKycConsent({ consentGiven: true, requiredPurpose: 'identity_vehicle_check' }),
      ).toEqual({ allowed: true, purposes: ['identity_vehicle_check'] });
      expect(
        evaluateKycConsent({
          consentGiven: true,
          consentPurposes: ['payout_bank_check'],
          requiredPurpose: 'identity_vehicle_check',
        }),
      ).toMatchObject({ allowed: false, code: 'CONSENT_REQUIRED' });
      expect(
        evaluateKycConsent({
          consentGiven: true,
          consentPurposes: ['payout_bank_check', 'ignored'],
          requiredPurpose: 'payout_bank_check',
        }),
      ).toEqual({ allowed: true, purposes: ['payout_bank_check'] });
    });

    it('requires explicit fresh purpose after KYC consent withdrawal', () => {
      const record = { consentWithdrawnAt: NOW, consentPurposes: [] };
      expect(
        evaluateKycConsent({ consentGiven: true, requiredPurpose: 'identity_vehicle_check', record }),
      ).toMatchObject({ allowed: false, code: 'CONSENT_REQUIRED' });
      expect(
        evaluateKycConsent({
          consentGiven: true,
          consentPurposes: ['identity_vehicle_check'],
          requiredPurpose: 'identity_vehicle_check',
          record,
        }),
      ).toEqual({ allowed: true, purposes: ['identity_vehicle_check'] });
    });

    it('blocks payouts until identity_verified + bankVerified + valid consent', () => {
      expect(evaluatePayoutEligibility(null)).toEqual({
        canClaimPayouts: false,
        blockers: ['KYC_INCOMPLETE', 'BANK_VERIFICATION_REQUIRED'],
      });
      const stage1 = {
        status: 'identity_verified',
        identityVerified: true,
        bankVerified: false,
        consentPurposes: ['identity_vehicle_check'],
      };
      expect(evaluatePayoutEligibility(stage1)).toEqual({
        canClaimPayouts: false,
        blockers: ['BANK_VERIFICATION_REQUIRED'],
      });
      const verified = {
        status: 'identity_verified',
        identityVerified: true,
        bankVerified: true,
        consentPurposes: ['identity_vehicle_check', 'payout_bank_check'],
      };
      expect(evaluatePayoutEligibility(verified)).toEqual({
        canClaimPayouts: true,
        blockers: [],
      });
      expect(evaluatePayoutEligibility({ ...verified, consentWithdrawnAt: NOW })).toEqual({
        canClaimPayouts: false,
        blockers: ['CONSENT_REQUIRED'],
      });
      expect(
        evaluatePayoutEligibility({ ...verified, consentPurposes: ['identity_vehicle_check'] }),
      ).toEqual({
        canClaimPayouts: false,
        blockers: ['CONSENT_REQUIRED'],
      });
      expect(evaluatePayoutEligibility(stage1, { payoutGateEnabled: false })).toEqual({
        canClaimPayouts: true,
        blockers: [],
      });
    });

    it('detects duplicate hashes owned by another active verified captain', () => {
      const records = [
        {
          captainId: 'cap_other',
          status: 'identity_verified',
          identityVerified: true,
          dlHash: 'hash_dl',
          rcHash: 'hash_rc',
          bankOrUpiHash: 'hash_bank',
        },
        {
          captainId: 'cap_pending',
          status: 'unverified',
          dlHash: 'hash_dl_pending',
        },
        {
          captainId: 'cap_self',
          status: 'identity_verified',
          dlHash: 'hash_dl_self',
        },
      ];
      expect(isActiveVerifiedKycRecord(records[0])).toBe(true);
      expect(isActiveVerifiedKycRecord(records[1])).toBe(false);
      expect(
        evaluateDuplicateIdentity({ currentCaptainId: 'cap_new', dlHash: 'hash_dl', records }),
      ).toEqual({
        duplicate: true,
        reasonCode: 'duplicate_identity',
        matches: [{ field: 'dlHash', captainId: 'cap_other' }],
      });
      expect(
        evaluateDuplicateIdentity({ currentCaptainId: 'cap_new', rcHash: 'hash_rc', records }),
      ).toMatchObject({ duplicate: true, reasonCode: 'duplicate_identity' });
      expect(
        evaluateDuplicateIdentity({ currentCaptainId: 'cap_new', bankOrUpiHash: 'hash_bank', records }),
      ).toMatchObject({
        duplicate: true,
        matches: [{ field: 'bankOrUpiHash', captainId: 'cap_other' }],
      });
      expect(
        evaluateDuplicateIdentity({ currentCaptainId: 'cap_new', dlHash: 'hash_dl_pending', records }),
      ).toEqual({ duplicate: false, reasonCode: null, matches: [] });
      expect(
        evaluateDuplicateIdentity({ currentCaptainId: 'cap_self', dlHash: 'hash_dl_self', records }),
      ).toEqual({ duplicate: false, reasonCode: null, matches: [] });
      expect(evaluateDuplicateIdentity({ currentCaptainId: 'cap_new', records })).toEqual({
        duplicate: false,
        reasonCode: null,
        matches: [],
      });
    });

    it('builds a tenant-scoped duplicate lookup filter', () => {
      expect(
        buildDuplicateIdentityFilter({
          companyId: 'comp_1',
          captainId: 'cap_new',
          field: 'dlHash',
          hash: 'hash_dl',
        }),
      ).toEqual({
        companyId: 'comp_1',
        captainId: { $ne: 'cap_new' },
        dlHash: 'hash_dl',
        $or: [{ status: 'identity_verified' }, { identityVerified: true }],
      });
      expect(() =>
        buildDuplicateIdentityFilter({ companyId: 'comp_1', captainId: 'cap_new', field: 'dlHash', hash: '' }),
      ).toThrow();
      expect(KYC_ERROR_CODES.duplicateIdentity).toBe('DUPLICATE_IDENTITY');
    });
  });
});

describe('captain KYC legacy compatibility rules (C9.1)', () => {
  it('detects approved/documentsVerified legacy riders and builds grandfathered records', () => {
    expect(isLegacyApprovedKycRider({ kycStatus: 'approved' })).toBe(true);
    expect(isLegacyApprovedKycRider({ documentsVerified: true })).toBe(true);
    expect(isLegacyApprovedKycRider({ kycStatus: 'pending' })).toBe(false);
    expect(isLegacyApprovedKycRider(null)).toBe(false);

    const verifiedAt = new Date('2026-10-01T00:00:00.000Z');
    const doc = buildLegacyCaptainKycRecord({
      recordId: 'ckr_legacy_1',
      companyId: 'comp_1',
      captainId: 'cap_legacy',
      rider: { kycStatus: 'approved', kycVerifiedAt: verifiedAt },
      now: NOW,
      consentVersion: 'kyc-consent-v1',
    });
    expect(doc).toMatchObject({
      recordId: 'ckr_legacy_1',
      companyId: 'comp_1',
      captainId: 'cap_legacy',
      status: 'identity_verified',
      identityVerified: true,
      identityVerifiedAt: verifiedAt,
      bankVerified: false,
      consentGivenAt: verifiedAt,
      consentVersion: 'kyc-consent-v1',
      consentPurposes: ['identity_vehicle_check'],
      consentWithdrawnAt: null,
      expiresAt: null,
      provider: 'legacy_grandfathered',
    });
    expect(doc).not.toHaveProperty('dlHash');
    expect(doc).not.toHaveProperty('bankOrUpiHash');
    expect(
      buildLegacyCaptainKycRecord({
        recordId: 'ckr_legacy_2',
        companyId: 'comp_1',
        captainId: 'cap_new',
        rider: { kycStatus: 'pending' },
        now: NOW,
        consentVersion: 'kyc-consent-v1',
      }),
    ).toBeNull();
  });
});
