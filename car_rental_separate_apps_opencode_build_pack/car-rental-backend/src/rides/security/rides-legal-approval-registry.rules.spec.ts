import { RIDE_PII_DATA_CATEGORY_IDS } from './rides-pii-redaction.rules';
import {
  RIDE_LEGAL_APPROVAL_DOMAINS,
  RIDE_LEGAL_APPROVAL_REGISTRY_SCHEMA_VERSION,
  buildRidesLegalApprovalPacket,
  computeRidesLegalApprovalRegistryHash,
  validateRideLegalApprovalEntry,
  validateRidesLegalApprovalRegistry,
} from './rides-legal-approval-registry.rules';

const NOW = new Date('2026-12-21T12:00:00.000Z');
const ISSUED_AT = '2026-12-18T09:00:00.000Z';
const EXPIRES_AT = '2027-12-18T09:00:00.000Z';
const COMPANY_ID = 'comp_pilot';
const ZONE_ID = 'zone_hyd_anchor_wave1';
const STATE_CODE = 'TG';

const AUTHORITIES: Record<string, any> = {
  dpdp_pii: {
    organisation: 'External Privacy Counsel LLP',
    name: 'Ananya Rao',
    title: 'Data Protection Counsel',
    role: 'dpo',
  },
  consent_terms: {
    organisation: 'External Privacy Counsel LLP',
    name: 'Vikram Shah',
    title: 'Advocate',
    role: 'legal_counsel',
  },
  dpia_location: {
    organisation: 'External Privacy Counsel LLP',
    name: 'Neha Iyer',
    title: 'Data Protection Officer',
    role: 'dpo',
  },
  insurance_declared_value: {
    organisation: 'Bharat General Insurance Brokers',
    name: 'Kiran Desai',
    title: 'Insurance Underwriter',
    role: 'insurer',
  },
  state_avs_aggregator: {
    organisation: 'State Transport Advisory Chambers',
    name: 'Rohit Menon',
    title: 'Aggregator Compliance Counsel',
    role: 'state_authority',
  },
};

function validEntry(domain: string, overrides: Record<string, any> = {}) {
  const base: Record<string, any> = {
    domain,
    status: 'approved',
    approvalRef: `${domain.replace(/_/g, '-')}-approval-2026-12-18`,
    authority: { ...AUTHORITIES[domain] },
    issuedAt: ISSUED_AT,
    expiresAt: EXPIRES_AT,
    conditions: [],
    evidenceRefs: [
      `${domain.replace(/_/g, '-')}-approval-2026-12-18`,
      `${domain.replace(/_/g, '-')}-evidence-2026-12-18`,
    ],
    gateInput: {},
  };
  if (domain === 'dpdp_pii') {
    base.gateInput = {
      dpdpApprovalRef: 'dpdp-legal-approval-2026-12-18',
      piiReviewRef: 'pii-review-2026-12-18',
      breachProcessRef: 'breach-process-2026-12-18',
      erasureProcessRef: 'erasure-process-2026-12-18',
      grievanceOfficerRef: 'grievance-officer-2026-12-18',
      retentionScheduleRef: 'retention-schedule-2026-12-18',
      reviewedDataCategories: [...RIDE_PII_DATA_CATEGORY_IDS],
    };
    base.approvalRef = 'dpdp-legal-approval-2026-12-18';
    base.evidenceRefs = [
      'dpdp-legal-approval-2026-12-18',
      'pii-review-2026-12-18',
      'grievance-officer-2026-12-18',
    ];
  } else if (domain === 'consent_terms') {
    base.gateInput = {
      consentLegalApprovalRef: 'consent-legal-2026-12-18',
      termsLegalApprovalRef: 'terms-legal-2026-12-18',
      privacyPolicyApprovalRef: 'privacy-legal-2026-12-18',
      publishedConsentVersion: 'rides-consent-v1',
      publishedTermsVersion: 'rides-terms-v1',
      publishedPrivacyPolicyVersion: 'rides-privacy-v1',
      acceptanceStorageRef: 'consent-storage-2026-12-18',
      withdrawalProcessRef: 'consent-withdrawal-2026-12-18',
    };
    base.approvalRef = 'consent-legal-2026-12-18';
    base.evidenceRefs = [
      'consent-legal-2026-12-18',
      'terms-legal-2026-12-18',
      'privacy-legal-2026-12-18',
    ];
  } else if (domain === 'dpia_location') {
    base.gateInput = {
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
      consentVersion: 'rides-consent-v1',
    };
    base.approvalRef = 'dpia-legal-2026-12-18';
    base.evidenceRefs = [
      'dpia-legal-2026-12-18',
      'dpia-location-2026-12-18',
      'erasure-process-2026-12-18',
    ];
  } else if (domain === 'insurance_declared_value') {
    base.gateInput = {
      policyRef: 'insurance-policy-2026-12-18',
      legalApprovalRef: 'insurance-legal-2026-12-18',
      active: true,
      coveragePaise: 2_000_000,
      tripValuePaise: 120_000,
      declaredValuePaise: 100_000,
      declaredValueDeclaredAt: '2026-12-21T10:00:00.000Z',
    };
    base.approvalRef = 'insurance-legal-2026-12-18';
    base.evidenceRefs = ['insurance-legal-2026-12-18', 'insurance-policy-2026-12-18'];
  } else if (domain === 'state_avs_aggregator') {
    base.gateInput = {
      stateCode: STATE_CODE,
      zoneId: ZONE_ID,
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
    };
    base.approvalRef = 'aggregator-legal-2026-12-18';
    base.evidenceRefs = [
      'aggregator-legal-2026-12-18',
      'state-avs-tg-2026-12-18',
      'grievance-officer-tg-2026-12-18',
    ];
  }
  return {
    ...base,
    ...overrides,
    ...(overrides.gateInput
      ? { gateInput: { ...base.gateInput, ...overrides.gateInput } }
      : {}),
  };
}

function validRegistry(overrides: Record<string, any> = {}) {
  const approvals = Object.fromEntries(
    RIDE_LEGAL_APPROVAL_DOMAINS.map((domain) => [domain, validEntry(domain)]),
  );
  return {
    schemaVersion: RIDE_LEGAL_APPROVAL_REGISTRY_SCHEMA_VERSION,
    companyId: COMPANY_ID,
    zoneId: ZONE_ID,
    stateCode: STATE_CODE,
    approvals,
    ...overrides,
  };
}

function validateRegistry(registry: any, options: Record<string, any> = {}) {
  return validateRidesLegalApprovalRegistry(registry, {
    now: NOW,
    env: {},
    ...options,
  });
}

describe('controlled external legal/DPDP/insurance/state approval registry', () => {
  it('validates all five domains against existing gate rules, builds gate input and hashes deterministically', () => {
    const registry = validRegistry();
    const result = validateRegistry(registry);
    expect(result.ok).toBe(true);
    expect(result.blockers).toEqual([]);
    expect(result.presentDomains).toEqual([...RIDE_LEGAL_APPROVAL_DOMAINS]);
    expect(result.missingDomains).toEqual([]);
    expect(result.domains).toHaveLength(5);
    expect(result.domains.every((entry) => entry.ok && entry.gateStatus === 'pass')).toBe(true);
    expect(result.gateInput).toMatchObject({
      dpdpPii: expect.objectContaining({ dpdpApprovalRef: 'dpdp-legal-approval-2026-12-18' }),
      consentTerms: expect.objectContaining({ publishedConsentVersion: 'rides-consent-v1' }),
      insurance: expect.objectContaining({ active: true, coveragePaise: 2_000_000 }),
      avsAggregator: expect.objectContaining({ stateCode: STATE_CODE, vehicleClass: 'BIKE' }),
      dpiaLocation: expect.objectContaining({ dataLocalizationRegion: 'IN', retentionDays: 30 }),
    });
    expect(result.registryHash).toMatch(/^[a-f0-9]{64}$/);
    expect(computeRidesLegalApprovalRegistryHash(registry)).toBe(result.registryHash);
    expect(computeRidesLegalApprovalRegistryHash({ ...registry, updatedAt: '2027-01-01T00:00:00.000Z' })).toBe(
      result.registryHash,
    );
    const reordered = {
      stateCode: registry.stateCode,
      zoneId: registry.zoneId,
      companyId: registry.companyId,
      approvals: registry.approvals,
      schemaVersion: registry.schemaVersion,
    };
    expect(computeRidesLegalApprovalRegistryHash(reordered)).toBe(result.registryHash);
  });

  it('fails closed on missing/pending/expired/stale approval metadata, placeholder refs and conditions', () => {
    const registry = validRegistry();
    const missing = validateRegistry({
      ...registry,
      approvals: Object.fromEntries(
        Object.entries(registry.approvals).filter(([domain]) => domain !== 'dpia_location'),
      ),
    });
    expect(missing.ok).toBe(false);
    expect(missing.missingDomains).toEqual(['dpia_location']);
    expect(missing.blockers).toContain('APPROVAL_MISSING:dpia_location');

    const partial = validateRegistry(
      {
        ...registry,
        approvals: { dpdp_pii: registry.approvals.dpdp_pii },
      },
      { requireAll: false },
    );
    expect(partial.ok).toBe(true);
    expect(partial.missingDomains).toEqual([
      'consent_terms',
      'dpia_location',
      'insurance_declared_value',
      'state_avs_aggregator',
    ]);

    const conditionalWithoutCondition = validRegistry();
    conditionalWithoutCondition.approvals.dpdp_pii = validEntry('dpdp_pii', {
      status: 'approved_with_conditions',
      conditions: [],
    });
    expect(validateRegistry(conditionalWithoutCondition).blockers).toContain('APPROVAL_CONDITIONS_REQUIRED');

    const conditionalOk = validRegistry();
    conditionalOk.approvals.dpdp_pii = validEntry('dpdp_pii', {
      status: 'approved_with_conditions',
      conditions: ['Maintain evidence log for 12 months'],
    });
    expect(validateRegistry(conditionalOk).ok).toBe(true);

    const placeholderAuthority = validRegistry();
    placeholderAuthority.approvals.consent_terms = validEntry('consent_terms', {
      authority: { ...AUTHORITIES.consent_terms, name: 'TBD' },
    });
    expect(validateRegistry(placeholderAuthority).blockers).toContain('APPROVAL_AUTHORITY_NAME_INVALID');

    const badRole = validRegistry();
    badRole.approvals.insurance_declared_value = validEntry('insurance_declared_value', {
      authority: { ...AUTHORITIES.insurance_declared_value, role: 'intern' },
    });
    expect(validateRegistry(badRole).blockers).toContain(
      'APPROVAL_AUTHORITY_ROLE_INVALID:insurance_declared_value',
    );

    const placeholderRef = validRegistry();
    placeholderRef.approvals.dpdp_pii = validEntry('dpdp_pii', {
      approvalRef: 'pending-legal-approval',
      evidenceRefs: ['pending-legal-approval'],
      gateInput: { dpdpApprovalRef: 'pending-legal-approval' },
    });
    const placeholderResult = validateRegistry(placeholderRef);
    expect(placeholderResult.ok).toBe(false);
    expect(placeholderResult.blockers).toEqual(
      expect.arrayContaining([
        'APPROVAL_REF_INVALID:PLACEHOLDER',
        expect.stringContaining('GATE_dpdp_pii:DPDP_APPROVAL_REF_INVALID:PLACEHOLDER'),
      ]),
    );

    const refNotInEvidence = validRegistry();
    refNotInEvidence.approvals.insurance_declared_value = validEntry(
      'insurance_declared_value',
      { approvalRef: 'insurance-extra-approval-2026-12-18' },
    );
    expect(validateRegistry(refNotInEvidence).blockers).toContain('APPROVAL_REF_NOT_IN_EVIDENCE_REFS');

    const futureIssued = validRegistry();
    futureIssued.approvals.consent_terms = validEntry('consent_terms', {
      issuedAt: '2026-12-25T00:00:00.000Z',
    });
    expect(validateRegistry(futureIssued).blockers).toContain('APPROVAL_ISSUED_AT_FUTURE');

    const expired = validRegistry();
    expired.approvals.dpia_location = validEntry('dpia_location', {
      expiresAt: '2026-12-20T00:00:00.000Z',
    });
    expect(validateRegistry(expired).blockers).toContain('APPROVAL_EXPIRED');

    const stale = validRegistry();
    stale.approvals.dpia_location = validEntry('dpia_location', {
      issuedAt: '2024-01-01T00:00:00.000Z',
      expiresAt: undefined,
    });
    expect(validateRegistry(stale).blockers).toContain('APPROVAL_STALE');
  });

  it('rejects domain gate failures and cross-domain or registry/zone/state inconsistencies', () => {
    const statePermit = validRegistry();
    statePermit.approvals.state_avs_aggregator = validEntry('state_avs_aggregator', {
      gateInput: { permitFlags: { bikeTaxi: false }, stateCode: 'TG' },
    });
    expect(validateRegistry(statePermit).blockers).toContain(
      'GATE_state_avs_aggregator:STATE_PERMIT_NOT_ALLOWED:bikeTaxi',
    );

    const insuranceCoverage = validRegistry();
    insuranceCoverage.approvals.insurance_declared_value = validEntry(
      'insurance_declared_value',
      { gateInput: { coveragePaise: 0 } },
    );
    expect(validateRegistry(insuranceCoverage).blockers).toContain(
      'GATE_insurance_declared_value:INSURANCE_COVERAGE_NOT_POSITIVE',
    );

    const dpiaPurpose = validRegistry();
    dpiaPurpose.approvals.dpia_location = validEntry('dpia_location', {
      gateInput: { purposes: ['ride_booking', 'live_tracking', 'safety_sos', 'marketing'] },
    });
    expect(validateRegistry(dpiaPurpose).blockers).toContain(
      'GATE_dpia_location:LOCATION_PURPOSE_NOT_ALLOWED:marketing',
    );

    const consentVersion = validRegistry();
    consentVersion.approvals.consent_terms = validEntry('consent_terms', {
      gateInput: { publishedConsentVersion: 'rides-consent-v2' },
    });
    expect(validateRegistry(consentVersion).blockers).toEqual(
      expect.arrayContaining([
        'GATE_consent_terms:PUBLISHED_CONSENT_VERSION_MISMATCH',
        'CROSS_DOMAIN_CONSENT_VERSION_MISMATCH',
      ]),
    );

    const dpdpCategory = validRegistry();
    dpdpCategory.approvals.dpdp_pii = validEntry('dpdp_pii', {
      gateInput: { reviewedDataCategories: ['identity', 'contact'] },
    });
    expect(validateRegistry(dpdpCategory).blockers).toContain(
      'GATE_dpdp_pii:PII_DATA_CATEGORY_NOT_REVIEWED:location',
    );

    const insuranceMismatch = validRegistry();
    insuranceMismatch.approvals.insurance_declared_value = validEntry(
      'insurance_declared_value',
      { gateInput: { policyRef: 'insurance-policy-different-2026-12-18' } },
    );
    expect(validateRegistry(insuranceMismatch).blockers).toContain(
      'CROSS_DOMAIN_INSURANCE_POLICY_REF_MISMATCH',
    );

    const erasureMismatch = validRegistry();
    erasureMismatch.approvals.dpia_location = validEntry('dpia_location', {
      gateInput: { erasureProcessRef: 'erasure-process-different-2026-12-18' },
    });
    expect(validateRegistry(erasureMismatch).blockers).toContain(
      'CROSS_DOMAIN_ERASURE_PROCESS_REF_MISMATCH',
    );

    const breachMismatch = validRegistry();
    breachMismatch.approvals.dpia_location = validEntry('dpia_location', {
      gateInput: { breachNotificationProcessRef: 'breach-process-different-2026-12-18' },
    });
    expect(validateRegistry(breachMismatch).blockers).toContain(
      'CROSS_DOMAIN_BREACH_PROCESS_REF_MISMATCH',
    );

    const stateZoneMismatch = validRegistry();
    stateZoneMismatch.approvals.state_avs_aggregator = validEntry('state_avs_aggregator', {
      gateInput: { zoneId: 'zone_other' },
    });
    expect(validateRegistry(stateZoneMismatch).blockers).toContain('APPROVAL_ZONE_MISMATCH');

    const wrongCompany = validateRegistry(validRegistry(), { expectedCompanyId: 'comp_other' });
    expect(wrongCompany.blockers).toContain('APPROVAL_REGISTRY_COMPANY_MISMATCH');

    const wrongDomain = validateRideLegalApprovalEntry(
      'dpdp_pii',
      validEntry('consent_terms'),
      { now: NOW, env: {}, companyId: COMPANY_ID, zoneId: ZONE_ID, stateCode: STATE_CODE },
    );
    expect(wrongDomain.blockers).toContain('APPROVAL_DOMAIN_MISMATCH');
  });

  it('builds a blank five-domain review packet/checklist and never treats it as approval', () => {
    const built = buildRidesLegalApprovalPacket({
      companyId: COMPANY_ID,
      zoneId: ZONE_ID,
      stateCode: STATE_CODE,
      now: NOW,
    });
    expect(built.ok).toBe(true);
    expect(built.packet).toMatchObject({
      gate: 'RIDES-LEGAL-APPROVALS-PACKET',
      companyId: COMPANY_ID,
      zoneId: ZONE_ID,
      stateCode: STATE_CODE,
    });
    expect(built.packet!.requiredDomains).toEqual([...RIDE_LEGAL_APPROVAL_DOMAINS]);
    expect(built.packet!.checklists).toHaveLength(5);
    expect(built.packet!.checklists.every((entry) => entry.requiredEvidence.length >= 4)).toBe(true);
    expect(Object.keys(built.packet!.template.approvals)).toEqual([...RIDE_LEGAL_APPROVAL_DOMAINS]);
    for (const entry of Object.values(built.packet!.template.approvals) as any[]) {
      expect(entry.status).toBe('');
      expect(entry.approvalRef).toBe('');
      expect(entry.evidenceRefs).toEqual([]);
      expect(entry.authority).toMatchObject({ organisation: '', name: '', title: '', role: '' });
    }
    const invalid = buildRidesLegalApprovalPacket({ companyId: '', zoneId: '', stateCode: '12' });
    expect(invalid.ok).toBe(false);
    expect(invalid.blockers).toEqual(
      expect.arrayContaining([
        'PACKET_COMPANY_ID_INVALID',
        'PACKET_ZONE_ID_INVALID',
        'PACKET_STATE_CODE_INVALID',
      ]),
    );
  });
});
