import {
  KYC_DEFAULTS,
  KYC_DEV_HASH_PEPPER,
  KYC_ENV,
  PRIVACY_CONSENT_PURPOSES,
  isKycConsentPurpose,
  isKycStatus,
  isPrivacyConsentPurpose,
  resolveCaptainKycCleanupBatchSize,
  resolveCaptainKycPayoutGateEnabled,
  resolveCaptainKycProviderMode,
  resolveKycConsentVersion,
  resolveKycHashPepper,
  resolveKycNameMatchTolerance,
  resolveKycUnverifiedTtlDays,
} from './captain-kyc.constants';

describe('captain KYC foundation constants/env (C0.1)', () => {
  it('resolves consent version with env override', () => {
    expect(resolveKycConsentVersion({})).toBe('kyc-consent-v1');
    expect(resolveKycConsentVersion({ [KYC_ENV.consentVersion]: 'kyc-consent-v2' })).toBe('kyc-consent-v2');
  });

  it('resolves and clamps unverified TTL days', () => {
    expect(resolveKycUnverifiedTtlDays({})).toBe(30);
    expect(resolveKycUnverifiedTtlDays({ [KYC_ENV.unverifiedTtlDays]: '14' })).toBe(14);
    expect(resolveKycUnverifiedTtlDays({ [KYC_ENV.unverifiedTtlDays]: '0' })).toBe(1);
    expect(resolveKycUnverifiedTtlDays({ [KYC_ENV.unverifiedTtlDays]: '9999' })).toBe(365);
    expect(resolveKycUnverifiedTtlDays({ [KYC_ENV.unverifiedTtlDays]: 'abc' })).toBe(30);
  });

  it('resolves and clamps name match tolerance', () => {
    expect(resolveKycNameMatchTolerance({})).toBe(KYC_DEFAULTS.nameMatchTolerance);
    expect(resolveKycNameMatchTolerance({ [KYC_ENV.nameMatchTolerance]: '0.9' })).toBe(0.9);
    expect(resolveKycNameMatchTolerance({ [KYC_ENV.nameMatchTolerance]: '-1' })).toBe(0.5);
    expect(resolveKycNameMatchTolerance({ [KYC_ENV.nameMatchTolerance]: '5' })).toBe(1);
    expect(resolveKycNameMatchTolerance({ [KYC_ENV.nameMatchTolerance]: 'nope' })).toBe(0.85);
  });

  it('resolves cleanup batch size with defaults and clamp', () => {
    expect(resolveCaptainKycCleanupBatchSize({})).toBe(500);
    expect(resolveCaptainKycCleanupBatchSize({ [KYC_ENV.cleanupBatchSize]: '100' })).toBe(100);
    expect(resolveCaptainKycCleanupBatchSize({ [KYC_ENV.cleanupBatchSize]: '0' })).toBe(1);
    expect(resolveCaptainKycCleanupBatchSize({ [KYC_ENV.cleanupBatchSize]: '99999' })).toBe(5000);
  });

  it('selects provider mode with production fail-closed default', () => {
    expect(resolveCaptainKycProviderMode({})).toBe('mock');
    expect(resolveCaptainKycProviderMode({ NODE_ENV: 'production' })).toBe('disabled');
    expect(resolveCaptainKycProviderMode({ [KYC_ENV.provider]: 'sandbox' })).toBe('mock');
    expect(resolveCaptainKycProviderMode({ [KYC_ENV.provider]: 'live' })).toBe('live');
    expect(resolveCaptainKycProviderMode({ NODE_ENV: 'production', [KYC_ENV.provider]: 'mock' })).toBe('mock');
  });

  it('enables payout gate by default and allows explicit disable', () => {
    expect(resolveCaptainKycPayoutGateEnabled({})).toBe(true);
    expect(resolveCaptainKycPayoutGateEnabled({ [KYC_ENV.payoutGate]: 'true' })).toBe(true);
    expect(resolveCaptainKycPayoutGateEnabled({ [KYC_ENV.payoutGate]: 'false' })).toBe(false);
    expect(resolveCaptainKycPayoutGateEnabled({ [KYC_ENV.payoutGate]: '0' })).toBe(false);
    expect(resolveCaptainKycPayoutGateEnabled({ [KYC_ENV.payoutGate]: 'off' })).toBe(false);
  });

  it('uses dev pepper fallback only outside production and fails closed in production', () => {
    expect(resolveKycHashPepper({ NODE_ENV: 'test' })).toBe(KYC_DEV_HASH_PEPPER);
    expect(resolveKycHashPepper({ [KYC_ENV.hashPepper]: 'explicit-secret' })).toBe('explicit-secret');
    const longSecret = 'production-pepper-secret-0123456789';
    expect(resolveKycHashPepper({ NODE_ENV: 'production', [KYC_ENV.hashPepper]: longSecret })).toBe(longSecret);
    expect(() => resolveKycHashPepper({ NODE_ENV: 'production' })).toThrow(/KYC_HASH_PEPPER/);
    expect(() =>
      resolveKycHashPepper({ NODE_ENV: 'production', [KYC_ENV.hashPepper]: 'short' }),
    ).toThrow(/KYC_HASH_PEPPER/);
    try {
      resolveKycHashPepper({ NODE_ENV: 'production', [KYC_ENV.hashPepper]: 'short' });
    } catch (error: any) {
      expect(String(error.message)).not.toContain('short');
    }
  });

  it('exports purpose/status guards', () => {
    expect(isKycStatus('identity_verified')).toBe(true);
    expect(isKycStatus('approved')).toBe(false);
    expect(isKycConsentPurpose('payout_bank_check')).toBe(true);
    expect(isKycConsentPurpose('milestone_alerts')).toBe(false);
    expect(isPrivacyConsentPurpose('milestone_alerts')).toBe(true);
    expect(isPrivacyConsentPurpose('unknown')).toBe(false);
    expect(PRIVACY_CONSENT_PURPOSES).toHaveLength(5);
  });
});
