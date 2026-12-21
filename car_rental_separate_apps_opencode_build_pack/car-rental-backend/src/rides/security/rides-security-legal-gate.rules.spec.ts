import {
  RIDE_CONSENT_ESSENTIAL_PURPOSES,
  RIDES_SECURITY_LEGAL_DEFAULTS,
  buildRidesSecurityLegalGateInputFromEnv,
  classifyRideEvidenceRef,
  evaluateRideConsentTermsGate,
  evaluateRideDeclaredValueCoverage,
  evaluateRideDpdpPiiReviewGate,
  evaluateRideDpiaLocationGate,
  evaluateRideInsuranceDeclaredValueGate,
  evaluateRidePenTestGate,
  evaluateRideRateLimitControlGate,
  evaluateRideSecretsManagementGate,
  evaluateRideStateAvsAggregatorGate,
  evaluateRidesSecurityLegalGate,
  isValidRideEvidenceRef,
  resolveRidesSecurityLegalPolicy,
  validateRideConsentAcceptance,
  type RidesSecurityLegalGateInput,
} from './rides-security-legal-gate.rules';
import { RIDE_PII_DATA_CATEGORY_IDS } from './rides-pii-redaction.rules';

const NOW = new Date('2026-12-21T12:00:00.000Z');
const POLICY = resolveRidesSecurityLegalPolicy({});

const PASS_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  JWT_ACCESS_SECRET: 'jwt-access-signing-value-2026',
  FIELD_ENCRYPTION_KEY: 'field-encryption-key-value-2026',
  RIDE_QUOTE_SECRET: 'quote-signing-value-2026',
  RIDE_TRACKING_SECRET: 'tracking-signing-value-2026',
  RIDE_OTP_SECRET: 'otp-signing-value-2026',
  RIDES_WEBHOOK_SECRET: 'webhook-signing-value-2026',
};

const PASS_CONSENT_RECORD = {
  companyId: 'comp_a',
  customerId: 'cust_a',
  consentVersion: POLICY.consentVersion,
  termsVersion: POLICY.termsVersion,
  privacyPolicyVersion: POLICY.privacyPolicyVersion,
  purposes: [...RIDE_CONSENT_ESSENTIAL_PURPOSES, 'analytics'],
  acceptedAt: new Date('2026-12-21T09:00:00.000Z'),
};

const PASS_INPUT: RidesSecurityLegalGateInput = {
  penTest: {
    reportRef: 'pentest-report-2026-12-15',
    completedAt: new Date('2026-12-15T00:00:00.000Z'),
    scope: ['auth', 'payments', 'webhooks', 'tracking', 'realtime', 'admin'],
    criticalOpen: 0,
    highOpen: 0,
    mediumOpen: 1,
    lowOpen: 0,
    acceptedRiskRef: 'risk-acceptance-2026-12-16',
  },
  dpdpPii: {
    dpdpApprovalRef: 'dpdp-legal-approval-2026-12-18',
    piiReviewRef: 'pii-review-2026-12-18',
    breachProcessRef: 'breach-process-2026-12-18',
    erasureProcessRef: 'erasure-process-2026-12-18',
    grievanceOfficerRef: 'grievance-officer-2026-12-18',
    retentionScheduleRef: 'retention-schedule-2026-12-18',
    reviewedDataCategories: [...RIDE_PII_DATA_CATEGORY_IDS],
  },
  consentTerms: {
    consentLegalApprovalRef: 'consent-legal-2026-12-18',
    termsLegalApprovalRef: 'terms-legal-2026-12-18',
    privacyPolicyApprovalRef: 'privacy-legal-2026-12-18',
    publishedConsentVersion: POLICY.consentVersion,
    publishedTermsVersion: POLICY.termsVersion,
    publishedPrivacyPolicyVersion: POLICY.privacyPolicyVersion,
    acceptanceStorageRef: 'consent-storage-2026-12-18',
    withdrawalProcessRef: 'consent-withdrawal-2026-12-18',
    acceptanceRecords: [PASS_CONSENT_RECORD],
  },
  insurance: {
    policyRef: 'insurance-policy-2026-12-18',
    legalApprovalRef: 'insurance-legal-2026-12-18',
    active: true,
    coveragePaise: 2_000_000,
    tripValuePaise: 120_000,
    declaredValuePaise: 100_000,
    declaredValueDeclaredAt: new Date('2026-12-21T10:00:00.000Z'),
  },
  avsAggregator: {
    stateCode: 'TG',
    zoneId: 'zone_hyd',
    vehicleClass: 'BIKE',
    legalAggregatorApprovalRef: 'aggregator-legal-2026-12-18',
    stateGuidelinesRef: 'state-avs-tg-2026-12-18',
    grievanceOfficerRef: 'grievance-officer-tg-2026-12-18',
    insurancePolicyRef: 'insurance-policy-2026-12-18',
    permitFlags: { bikeTaxi: true, auto: true, cab: true },
    baseFarePaise: 2000,
    stateBaseFareMaxPaise: 5000,
    commissionRateBps: 1500,
    driverPayoutSharePct: 85,
    surgeMultiplierBps: 12_000,
  },
  dpiaLocation: {
    dpiaRef: 'dpia-location-2026-12-18',
    legalApprovalRef: 'dpia-legal-2026-12-18',
    purposes: ['ride_booking', 'live_tracking', 'safety_sos', 'dispute_evidence'],
    retentionDays: 30,
    ttlEnforced: true,
    sampledPersistence: true,
    encryptionAtRest: true,
    accessRoles: ['admin', 'ops', 'support', 'safety', 'dispute_officer', 'auditor'],
    erasureProcessRef: 'erasure-process-2026-12-18',
    breachNotificationProcessRef: 'breach-process-2026-12-18',
    dataLocalizationRegion: 'IN',
    consentVersion: POLICY.consentVersion,
  },
  secrets: {
    secretManagerRef: 'secret-manager-prod-2026-12-18',
    rotationPolicyRef: 'secret-rotation-policy-2026-12-18',
    lastRotatedAt: new Date('2026-12-01T00:00:00.000Z'),
    leakedSecrets: [],
    unsafeLogFindings: [],
  },
  rateLimit: {
    controllerThrottlesVerified: true,
    abuseEvaluatorVerified: true,
    controllerFileCount: 21,
    unthrottledControllers: [],
  },
};

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe('rides security/legal gate policy + evidence refs (Phase 8.7)', () => {
  it('resolves and clamps retention/pen-test/insurance/legal policy env', () => {
    expect(resolveRidesSecurityLegalPolicy({})).toMatchObject({
      penTestMaxAgeDays: RIDES_SECURITY_LEGAL_DEFAULTS.penTestMaxAgeDays,
      consentVersion: RIDES_SECURITY_LEGAL_DEFAULTS.consentVersion,
      termsVersion: RIDES_SECURITY_LEGAL_DEFAULTS.termsVersion,
      privacyPolicyVersion: RIDES_SECURITY_LEGAL_DEFAULTS.privacyPolicyVersion,
      locationRetentionDays: RIDES_SECURITY_LEGAL_DEFAULTS.locationRetentionDays,
      auditRetentionDays: RIDES_SECURITY_LEGAL_DEFAULTS.auditRetentionDays,
      secretRotationMaxAgeDays: RIDES_SECURITY_LEGAL_DEFAULTS.secretRotationMaxAgeDays,
      insuranceCoveragePaise: 0,
      declaredValueThresholdPaise: 50_000,
      declaredValueMaxPaise: 10_000_000,
      minDriverPayoutPct: 80,
      maxCommissionBps: 2000,
      maxSurgeMultiplierBps: 12_000,
    });

    const clamped = resolveRidesSecurityLegalPolicy({
      RIDES_PEN_TEST_MAX_AGE_DAYS: '9999',
      RIDES_LOCATION_RETENTION_DAYS: '9999',
      RIDES_AUDIT_RETENTION_DAYS: '1',
      RIDES_SECRET_ROTATION_MAX_AGE_DAYS: '1',
      RIDES_INSURANCE_COVERAGE_PAISE: '250000',
      RIDES_DECLARED_VALUE_MAX_PAISE: '50000',
      RIDES_DECLARED_VALUE_THRESHOLD_PAISE: '999999',
      RIDES_LEGAL_MIN_DRIVER_PAYOUT_PCT: '99',
      RIDES_LEGAL_MAX_COMMISSION_BPS: '99999',
      RIDES_LEGAL_MAX_SURGE_BPS: '999999',
      RIDES_CONSENT_VERSION: 'consent-2027',
    });
    expect(clamped.penTestMaxAgeDays).toBe(730);
    expect(clamped.locationRetentionDays).toBe(365);
    expect(clamped.auditRetentionDays).toBe(30);
    expect(clamped.secretRotationMaxAgeDays).toBe(30);
    expect(clamped.insuranceCoveragePaise).toBe(250_000);
    expect(clamped.declaredValueMaxPaise).toBe(50_000);
    expect(clamped.declaredValueThresholdPaise).toBe(50_000);
    expect(clamped.minDriverPayoutPct).toBe(99);
    expect(clamped.maxCommissionBps).toBe(5000);
    expect(clamped.maxSurgeMultiplierBps).toBe(50_000);
    expect(clamped.consentVersion).toBe('consent-2027');
  });

  it('validates evidence references and rejects missing/placeholder values', () => {
    expect(classifyRideEvidenceRef(undefined)).toMatchObject({ present: false, valid: false, reason: 'MISSING' });
    expect(classifyRideEvidenceRef('')).toMatchObject({ present: false, reason: 'MISSING' });
    expect(classifyRideEvidenceRef('abc')).toMatchObject({ valid: false, reason: 'TOO_SHORT' });
    expect(classifyRideEvidenceRef('valid ref with space')).toMatchObject({
      valid: false,
      reason: 'CONTAINS_WHITESPACE',
    });
    expect(classifyRideEvidenceRef('change-me')).toMatchObject({ valid: false, reason: 'PLACEHOLDER' });
    expect(classifyRideEvidenceRef('placeholder-ref')).toMatchObject({ valid: false, reason: 'PLACEHOLDER' });
    expect(classifyRideEvidenceRef('test-ref')).toMatchObject({ valid: false, reason: 'PLACEHOLDER' });
    expect(classifyRideEvidenceRef('todo-2026')).toMatchObject({ valid: false, reason: 'PLACEHOLDER' });
    expect(classifyRideEvidenceRef('pending-legal')).toMatchObject({ valid: false, reason: 'PLACEHOLDER' });
    expect(classifyRideEvidenceRef('valid-evidence-ref-2026-12-21')).toMatchObject({
      present: true,
      valid: true,
    });
    expect(isValidRideEvidenceRef('pentest-report-2026-12-15')).toBe(true);
    expect(isValidRideEvidenceRef('fake-ref')).toBe(false);
  });
});

describe('rides security/legal gate sub-gates (Phase 8.7)', () => {
  it('evaluates penetration-test freshness, scope, findings and residual risk', () => {
    expect(evaluateRidePenTestGate(PASS_INPUT.penTest, POLICY, NOW).status).toBe('pass');
    expect(evaluateRidePenTestGate(undefined, POLICY, NOW)).toMatchObject({ status: 'open' });
    expect(evaluateRidePenTestGate(undefined, POLICY, NOW).missingEvidence).toEqual(
      expect.arrayContaining(['PEN_TEST_REPORT_REF_MISSING', 'PEN_TEST_COMPLETED_AT_MISSING']),
    );

    const stale = clone(PASS_INPUT.penTest);
    stale.completedAt = new Date('2026-01-01T00:00:00.000Z');
    expect(evaluateRidePenTestGate(stale, POLICY, NOW)).toMatchObject({
      status: 'fail',
      blockers: expect.arrayContaining([expect.stringContaining('PEN_TEST_REPORT_STALE')]),
    });

    const missingScope = clone(PASS_INPUT.penTest);
    missingScope.scope = ['auth', 'payments'];
    const scopeResult = evaluateRidePenTestGate(missingScope, POLICY, NOW);
    expect(scopeResult.status).toBe('open');
    expect(scopeResult.missingEvidence).toEqual(
      expect.arrayContaining(['PEN_TEST_SCOPE_MISSING:webhooks', 'PEN_TEST_SCOPE_MISSING:tracking']),
    );

    const highOpen = clone(PASS_INPUT.penTest);
    highOpen.highOpen = 1;
    expect(evaluateRidePenTestGate(highOpen, POLICY, NOW).policyFailures).toEqual(
      expect.arrayContaining(['PEN_TEST_OPEN_HIGH_FINDINGS:1']),
    );

    const residual = clone(PASS_INPUT.penTest);
    residual.acceptedRiskRef = undefined;
    expect(evaluateRidePenTestGate(residual, POLICY, NOW)).toMatchObject({
      status: 'open',
      missingEvidence: expect.arrayContaining(['PEN_TEST_RESIDUAL_RISK_ACCEPTANCE_REF_MISSING']),
    });

    const placeholderRef = clone(PASS_INPUT.penTest);
    placeholderRef.reportRef = 'test-report';
    expect(evaluateRidePenTestGate(placeholderRef, POLICY, NOW)).toMatchObject({
      status: 'fail',
      policyFailures: expect.arrayContaining(['PEN_TEST_REPORT_REF_INVALID:PLACEHOLDER']),
    });
  });

  it('evaluates DPDP/PII review evidence and reviewed data categories', () => {
    expect(evaluateRideDpdpPiiReviewGate(PASS_INPUT.dpdpPii).status).toBe('pass');
    expect(evaluateRideDpdpPiiReviewGate(undefined)).toMatchObject({ status: 'open' });

    const missingCategory = clone(PASS_INPUT.dpdpPii);
    missingCategory.reviewedDataCategories = ['identity', 'contact'];
    const result = evaluateRideDpdpPiiReviewGate(missingCategory);
    expect(result.status).toBe('open');
    expect(result.missingEvidence).toEqual(
      expect.arrayContaining([
        'PII_DATA_CATEGORY_NOT_REVIEWED:location',
        'PII_DATA_CATEGORY_NOT_REVIEWED:kyc_payout',
        'PII_DATA_CATEGORY_NOT_REVIEWED:safety',
      ]),
    );

    const placeholder = clone(PASS_INPUT.dpdpPii);
    placeholder.dpdpApprovalRef = 'pending-legal';
    expect(evaluateRideDpdpPiiReviewGate(placeholder)).toMatchObject({
      status: 'fail',
      policyFailures: expect.arrayContaining(['DPDP_APPROVAL_REF_INVALID:PLACEHOLDER']),
    });
  });

  it('validates consent/terms versions, essential purposes, acceptance storage and withdrawal', () => {
    expect(evaluateRideConsentTermsGate(PASS_INPUT.consentTerms, POLICY, NOW).status).toBe('pass');
    expect(evaluateRideConsentTermsGate(undefined, POLICY, NOW)).toMatchObject({ status: 'open' });

    const valid = validateRideConsentAcceptance(PASS_CONSENT_RECORD, POLICY, NOW);
    expect(valid).toMatchObject({
      valid: true,
      blockers: [],
      purposes: {
        essential: [...RIDE_CONSENT_ESSENTIAL_PURPOSES],
        optional: ['analytics'],
      },
    });

    expect(validateRideConsentAcceptance(undefined, POLICY, NOW)).toEqual({
      valid: false,
      blockers: ['CONSENT_RECORD_MISSING'],
      purposes: { essential: [], optional: [] },
    });

    const badRecord = validateRideConsentAcceptance(
      {
        companyId: 'comp_a',
        customerId: '',
        consentVersion: 'stale-v0',
        termsVersion: POLICY.termsVersion,
        purposes: { ride_booking: true, location_tracking: false, analytics: true },
        acceptedAt: '2026-12-21T09:00:00.000Z',
        withdrawnAt: '2026-12-21T10:00:00.000Z',
      },
      POLICY,
      NOW,
    );
    expect(badRecord.valid).toBe(false);
    expect(badRecord.blockers).toEqual(
      expect.arrayContaining([
        'CUSTOMER_ID_MISSING',
        'CONSENT_VERSION_MISMATCH',
        'ESSENTIAL_PURPOSE_NOT_ACCEPTED:location_tracking',
        'ESSENTIAL_PURPOSE_NOT_ACCEPTED:payment_processing',
        'ESSENTIAL_PURPOSE_NOT_ACCEPTED:safety_communications',
        'CONSENT_WITHDRAWN',
      ]),
    );

    const mismatch = clone(PASS_INPUT.consentTerms);
    mismatch.publishedTermsVersion = 'old-terms-v0';
    expect(evaluateRideConsentTermsGate(mismatch, POLICY, NOW)).toMatchObject({
      status: 'fail',
      policyFailures: expect.arrayContaining(['PUBLISHED_TERMS_VERSION_MISMATCH']),
    });

    const missingStorage = clone(PASS_INPUT.consentTerms);
    missingStorage.acceptanceStorageRef = undefined;
    expect(evaluateRideConsentTermsGate(missingStorage, POLICY, NOW)).toMatchObject({
      status: 'open',
      missingEvidence: expect.arrayContaining(['CONSENT_ACCEPTANCE_STORAGE_REF_MISSING']),
    });

    const badSample = clone(PASS_INPUT.consentTerms);
    badSample.acceptanceRecords = [{ companyId: 'comp_a', customerId: 'cust_a', consentVersion: 'old' }];
    expect(evaluateRideConsentTermsGate(badSample, POLICY, NOW).status).toBe('fail');
  });

  it('evaluates insurance policy and declared-value rules', () => {
    expect(evaluateRideInsuranceDeclaredValueGate(PASS_INPUT.insurance, POLICY, NOW).status).toBe('pass');
    expect(evaluateRideInsuranceDeclaredValueGate(undefined, POLICY, NOW)).toMatchObject({ status: 'open' });

    const inactive = clone(PASS_INPUT.insurance);
    inactive.active = false;
    expect(evaluateRideInsuranceDeclaredValueGate(inactive, POLICY, NOW)).toMatchObject({
      status: 'fail',
      policyFailures: expect.arrayContaining(['INSURANCE_NOT_ACTIVE']),
    });

    const noCoverage = clone(PASS_INPUT.insurance);
    noCoverage.coveragePaise = 0;
    noCoverage.declaredValuePaise = 0;
    noCoverage.tripValuePaise = 0;
    expect(evaluateRideInsuranceDeclaredValueGate(noCoverage, POLICY, NOW).status).toBe('fail');

    const requiredMissing = clone(PASS_INPUT.insurance);
    delete requiredMissing.declaredValuePaise;
    delete requiredMissing.declaredValueDeclaredAt;
    const requiredResult = evaluateRideInsuranceDeclaredValueGate(requiredMissing, POLICY, NOW);
    expect(requiredResult.status).toBe('open');
    expect(requiredResult.missingEvidence).toEqual(expect.arrayContaining(['DECLARED_VALUE_REQUIRED']));

    const coverageExceeded = clone(PASS_INPUT.insurance);
    coverageExceeded.coveragePaise = 90_000;
    expect(evaluateRideInsuranceDeclaredValueGate(coverageExceeded, POLICY, NOW)).toMatchObject({
      status: 'fail',
      policyFailures: expect.arrayContaining(['DECLARED_VALUE_EXCEEDS_COVERAGE:100000>90000']),
    });

    const overMax = evaluateRideDeclaredValueCoverage(
      {
        coveragePaise: 20_000_000,
        declaredValuePaise: 10_000_001,
        declaredValueDeclaredAt: new Date('2026-12-21T10:00:00.000Z'),
        tripValuePaise: 10_000_001,
      },
      POLICY,
      NOW,
    );
    expect(overMax.ok).toBe(false);
    expect(overMax.required).toBe(true);
    expect(overMax.blockers).toEqual(expect.arrayContaining([expect.stringContaining('DECLARED_VALUE_EXCEEDS_MAX')]));

    const belowThreshold = evaluateRideDeclaredValueCoverage(
      { coveragePaise: 200_000, tripValuePaise: 50_000 },
      POLICY,
      NOW,
    );
    expect(belowThreshold).toMatchObject({ ok: true, required: false });
  });

  it('evaluates state AVS/aggregator permit, cap and payout-share rules', () => {
    expect(evaluateRideStateAvsAggregatorGate(PASS_INPUT.avsAggregator, POLICY).status).toBe('pass');
    expect(evaluateRideStateAvsAggregatorGate(undefined, POLICY)).toMatchObject({ status: 'open' });

    const noPermit = clone(PASS_INPUT.avsAggregator);
    noPermit.permitFlags = { bikeTaxi: false, auto: true, cab: true };
    expect(evaluateRideStateAvsAggregatorGate(noPermit, POLICY)).toMatchObject({
      status: 'fail',
      policyFailures: expect.arrayContaining(['STATE_PERMIT_NOT_ALLOWED:bikeTaxi']),
    });

    const highCommission = clone(PASS_INPUT.avsAggregator);
    highCommission.commissionRateBps = 2001;
    highCommission.driverPayoutSharePct = 79;
    const commissionResult = evaluateRideStateAvsAggregatorGate(highCommission, POLICY);
    expect(commissionResult.policyFailures).toEqual(
      expect.arrayContaining([
        'COMMISSION_RATE_EXCEEDS_AGGREGATOR_CAP:2001>2000',
        'DRIVER_PAYOUT_SHARE_BELOW_MIN:79<80',
      ]),
    );

    const fareOverCap = clone(PASS_INPUT.avsAggregator);
    fareOverCap.baseFarePaise = 5001;
    expect(evaluateRideStateAvsAggregatorGate(fareOverCap, POLICY).policyFailures).toEqual(
      expect.arrayContaining(['BASE_FARE_EXCEEDS_STATE_CAP:5001>5000']),
    );

    const surgeOver = clone(PASS_INPUT.avsAggregator);
    surgeOver.surgeMultiplierBps = 12_001;
    expect(evaluateRideStateAvsAggregatorGate(surgeOver, POLICY).policyFailures).toEqual(
      expect.arrayContaining(['STATE_SURGE_EXCEEDS_CAP:12001>12000']),
    );

    const badState = clone(PASS_INPUT.avsAggregator);
    badState.stateGuidelinesRef = 'placeholder-guidelines';
    badState.vehicleClass = 'TRUCK';
    const badResult = evaluateRideStateAvsAggregatorGate(badState, POLICY);
    expect(badResult.status).toBe('fail');
    expect(badResult.policyFailures).toEqual(
      expect.arrayContaining([
        'STATE_AVS_GUIDELINES_REF_INVALID:PLACEHOLDER',
        'STATE_VEHICLE_CLASS_INVALID:TRUCK',
      ]),
    );
  });

  it('evaluates DPIA location storage retention, purpose, TTL, access and localization', () => {
    expect(evaluateRideDpiaLocationGate(PASS_INPUT.dpiaLocation, POLICY).status).toBe('pass');
    expect(evaluateRideDpiaLocationGate(undefined, POLICY)).toMatchObject({ status: 'open' });

    const tooLong = clone(PASS_INPUT.dpiaLocation);
    tooLong.retentionDays = 31;
    expect(evaluateRideDpiaLocationGate(tooLong, POLICY)).toMatchObject({
      status: 'fail',
      policyFailures: expect.arrayContaining(['LOCATION_RETENTION_EXCEEDS_POLICY:31>30']),
    });

    const marketing = clone(PASS_INPUT.dpiaLocation);
    marketing.purposes = ['ride_booking', 'live_tracking', 'safety_sos', 'marketing'];
    expect(evaluateRideDpiaLocationGate(marketing, POLICY).policyFailures).toEqual(
      expect.arrayContaining(['LOCATION_PURPOSE_NOT_ALLOWED:marketing']),
    );

    const notMinimized = clone(PASS_INPUT.dpiaLocation);
    notMinimized.ttlEnforced = false;
    notMinimized.sampledPersistence = false;
    notMinimized.encryptionAtRest = false;
    notMinimized.accessRoles = ['admin', 'marketing_team'];
    notMinimized.dataLocalizationRegion = 'US';
    notMinimized.consentVersion = 'old-consent';
    const violations = evaluateRideDpiaLocationGate(notMinimized, POLICY);
    expect(violations.status).toBe('fail');
    expect(violations.policyFailures).toEqual(
      expect.arrayContaining([
        'LOCATION_TTL_NOT_ENFORCED',
        'LOCATION_PERSISTENCE_NOT_MINIMIZED',
        'LOCATION_ENCRYPTION_AT_REST_REQUIRED',
        'LOCATION_ACCESS_ROLE_NOT_ALLOWED:marketing_team',
        'DATA_LOCALIZATION_NOT_INDIA:us',
        'DPIA_CONSENT_VERSION_MISMATCH',
      ]),
    );
  });

  it('evaluates secrets manager, rotation, production secret groups and leaks', () => {
    expect(evaluateRideSecretsManagementGate(PASS_INPUT.secrets, PASS_ENV, POLICY, NOW).status).toBe('pass');

    const emptyNonProd = evaluateRideSecretsManagementGate({}, {}, POLICY, NOW);
    expect(emptyNonProd.status).toBe('open');
    expect(emptyNonProd.missingEvidence).toEqual(
      expect.arrayContaining([
        'SECRET_MANAGER_REF_MISSING',
        'SECRET_NOT_CONFIGURED:jwt_access',
        'SECRET_NOT_CONFIGURED:webhook_verification',
      ]),
    );

    const missingProd = evaluateRideSecretsManagementGate({}, { NODE_ENV: 'production' }, POLICY, NOW);
    expect(missingProd.status).toBe('fail');
    expect(missingProd.policyFailures).toEqual(
      expect.arrayContaining(['SECRET_NOT_CONFIGURED:jwt_access', 'SECRET_NOT_CONFIGURED:field_encryption']),
    );

    const placeholderEnv = { ...PASS_ENV, JWT_ACCESS_SECRET: 'change-me' };
    expect(evaluateRideSecretsManagementGate(PASS_INPUT.secrets, placeholderEnv, POLICY, NOW)).toMatchObject({
      status: 'fail',
      policyFailures: expect.arrayContaining(['SECRET_PLACEHOLDER_IN_USE:jwt_access']),
    });

    const testGateway = {
      ...PASS_ENV,
      RIDES_SETTLEMENT_MODE: 'route_split',
      RAZORPAY_KEY_ID: 'rzp_test_abcdefgh1234',
      RAZORPAY_KEY_SECRET: 'gateway-secret-value-2026',
    };
    expect(evaluateRideSecretsManagementGate(PASS_INPUT.secrets, testGateway, POLICY, NOW).policyFailures).toEqual(
      expect.arrayContaining(['TEST_GATEWAY_KEY_IN_PRODUCTION:RAZORPAY_KEY_ID']),
    );

    const staleRotation = clone(PASS_INPUT.secrets);
    staleRotation.lastRotatedAt = new Date('2026-01-01T00:00:00.000Z');
    expect(evaluateRideSecretsManagementGate(staleRotation, PASS_ENV, POLICY, NOW)).toMatchObject({
      status: 'fail',
      policyFailures: expect.arrayContaining([expect.stringContaining('SECRET_ROTATION_OVERDUE')]),
    });

    const leaked = clone(PASS_INPUT.secrets);
    leaked.leakedSecrets = [{ kind: 'razorpay_live_key', file: 'src/rides/example.ts', line: 12 }];
    leaked.unsafeLogFindings = [{ file: 'src/rides/example.ts', line: 20, term: 'phone' }];
    expect(evaluateRideSecretsManagementGate(leaked, PASS_ENV, POLICY, NOW).policyFailures).toEqual(
      expect.arrayContaining([
        'SECRET_LEAK_DETECTED:razorpay_live_key:src/rides/example.ts:12',
        'UNSAFE_PII_LOG_STATEMENT:src/rides/example.ts:20:phone',
      ]),
    );
  });

  it('evaluates local rate-limit/abuse control verification', () => {
    expect(evaluateRideRateLimitControlGate(PASS_INPUT.rateLimit, PASS_ENV).status).toBe('pass');
    expect(evaluateRideRateLimitControlGate(undefined, PASS_ENV)).toMatchObject({ status: 'open' });

    expect(
      evaluateRideRateLimitControlGate(
        {
          controllerThrottlesVerified: false,
          abuseEvaluatorVerified: false,
          controllerFileCount: 21,
          unthrottledControllers: ['RideExampleController'],
        },
        PASS_ENV,
      ),
    ).toMatchObject({
      status: 'fail',
      policyFailures: expect.arrayContaining([
        'CONTROLLER_THROTTLES_MISSING',
        'ABUSE_EVALUATOR_NOT_VERIFIED',
        'UNTHROTTLED_CONTROLLERS:RideExampleController',
      ]),
    });
  });
});

describe('rides security/legal aggregate gate and env builder (Phase 8.7)', () => {
  it('passes only when every external and local gate has valid evidence', () => {
    const passed = evaluateRidesSecurityLegalGate(PASS_INPUT, PASS_ENV, NOW);
    expect(passed).toMatchObject({
      overallStatus: 'pass',
      readyForLaunch: true,
      localControlsPassed: true,
      counts: { pass: 8, open: 0, fail: 0 },
      openExternalGates: [],
    });
    expect(passed.gates.map((gate) => gate.id)).toEqual([
      'pen_test',
      'dpdp_pii_review',
      'consent_terms',
      'insurance_declared_value',
      'state_avs_aggregator',
      'dpia_location_storage',
      'secrets_management',
      'rate_limit_abuse',
    ]);

    const noEvidence = evaluateRidesSecurityLegalGate({}, {}, NOW);
    expect(noEvidence).toMatchObject({
      overallStatus: 'open',
      readyForLaunch: false,
      localControlsPassed: false,
    });
    expect(noEvidence.openExternalGates).toEqual(expect.arrayContaining(['pen_test', 'dpia_location_storage']));
    expect(noEvidence.counts.pass).toBe(0);

    const oneInvalid = clone(PASS_INPUT);
    oneInvalid.consentTerms!.publishedConsentVersion = 'old';
    const failed = evaluateRidesSecurityLegalGate(oneInvalid, PASS_ENV, NOW);
    expect(failed.overallStatus).toBe('fail');
    expect(failed.readyForLaunch).toBe(false);
  });

  it('builds env input without fabricating refs and maps documented env keys', () => {
    const fromEmpty = buildRidesSecurityLegalGateInputFromEnv({});
    expect(fromEmpty.penTest?.reportRef).toBeUndefined();
    expect(fromEmpty.consentTerms?.consentLegalApprovalRef).toBeUndefined();
    expect(fromEmpty.avsAggregator?.stateCode).toBeUndefined();
    expect(fromEmpty.dpiaLocation?.consentVersion).toBe(RIDES_SECURITY_LEGAL_DEFAULTS.consentVersion);

    const env = {
      RIDES_PEN_TEST_REF: 'pentest-report-2026-12-15',
      RIDES_PEN_TEST_COMPLETED_AT: '2026-12-15T00:00:00.000Z',
      RIDES_PEN_TEST_SCOPE: 'auth,payments,webhooks,tracking,realtime,admin',
      RIDES_PEN_TEST_CRITICAL_OPEN: '0',
      RIDES_PEN_TEST_HIGH_OPEN: '0',
      RIDES_PEN_TEST_MEDIUM_OPEN: '0',
      RIDES_PEN_TEST_LOW_OPEN: '0',
      RIDES_DPDP_APPROVAL_REF: 'dpdp-legal-approval-2026-12-18',
      RIDES_DPDP_REVIEWED_CATEGORIES: RIDE_PII_DATA_CATEGORY_IDS.join(','),
      RIDES_CONSENT_LEGAL_APPROVAL_REF: 'consent-legal-2026-12-18',
      RIDES_PUBLISHED_CONSENT_VERSION: POLICY.consentVersion,
      RIDES_INSURANCE_ACTIVE: 'true',
      RIDES_INSURANCE_COVERAGE_PAISE: '2000000',
      RIDES_STATE_CODE: 'tg',
      RIDES_STATE_VEHICLE_CLASS: 'auto',
      RIDES_STATE_PERMIT_AUTO: 'true',
      RIDES_STATE_BASE_FARE_MAX_PAISE: '5000',
      RIDES_STATE_COMMISSION_BPS: '1500',
      RIDES_STATE_DRIVER_PAYOUT_PCT: '85',
      RIDES_LOCATION_RETENTION_DAYS: '30',
      RIDES_LOCATION_TTL_ENFORCED: 'true',
      RIDES_LOCATION_SAMPLED_PERSISTENCE: 'true',
      RIDES_LOCATION_ENCRYPTION_AT_REST: 'true',
      RIDES_LOCATION_ACCESS_ROLES: 'admin,ops',
      RIDES_SECRET_MANAGER_REF: 'secret-manager-prod-2026-12-18',
      RIDES_SECRET_ROTATED_AT: '2026-12-01T00:00:00.000Z',
    };
    const built = buildRidesSecurityLegalGateInputFromEnv(env);
    expect(built.penTest).toMatchObject({
      reportRef: 'pentest-report-2026-12-15',
      scope: ['auth', 'payments', 'webhooks', 'tracking', 'realtime', 'admin'],
      criticalOpen: 0,
      mediumOpen: 0,
    });
    expect(built.insurance).toMatchObject({ active: true, coveragePaise: 2_000_000 });
    expect(built.avsAggregator).toMatchObject({
      stateCode: 'tg',
      vehicleClass: 'auto',
      permitFlags: { auto: true },
      baseFarePaise: undefined,
      stateBaseFareMaxPaise: 5000,
      commissionRateBps: 1500,
      driverPayoutSharePct: 85,
    });
    expect(built.dpiaLocation).toMatchObject({
      retentionDays: 30,
      ttlEnforced: true,
      sampledPersistence: true,
      encryptionAtRest: true,
      accessRoles: ['admin', 'ops'],
    });
    expect(built.secrets).toMatchObject({
      secretManagerRef: 'secret-manager-prod-2026-12-18',
      lastRotatedAt: '2026-12-01T00:00:00.000Z',
    });
  });
});
