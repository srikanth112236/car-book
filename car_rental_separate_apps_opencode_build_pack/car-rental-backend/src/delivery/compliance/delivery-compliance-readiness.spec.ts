import { buildDeliveryComplianceReadiness } from './compliance-readiness.rules';

const NOW = new Date('2026-12-20T10:00:00.000Z');

const FULL_REFS = {
  NODE_ENV: 'production',
  DELIVERY_ENABLED: 'true',
  DELIVERY_INSURANCE_POLICY_REF: 'policy:git-2026-27',
  DELIVERY_PROHIBITED_ITEMS_POLICY_REF: 'legal:prohibited-items-v1',
  DELIVERY_LIABILITY_TERMS_REF: 'legal:liability-terms-v1',
  DELIVERY_DPDP_RETENTION_POLICY_REF: 'legal:dpdp-retention-v1',
  DELIVERY_CONTRACTOR_TERMS_REF: 'legal:rider-contractor-v1',
  DELIVERY_GST_APPROVAL_REF: 'ca:gst-invoicing-2026-27',
  DELIVERY_LEGAL_SIGNOFF_REF: 'legal:launch-signoff-2026-12',
} as NodeJS.ProcessEnv;

describe('delivery compliance/legal readiness rules (Chunk 8.6)', () => {
  it('reports non-production readiness honestly with warnings and no fabricated sign-off', () => {
    const report = buildDeliveryComplianceReadiness({ env: {}, now: NOW });
    expect(report).toMatchObject({
      production: false,
      ok: true,
      legalReady: false,
      deliveryEnabled: false,
      blockers: [],
    });
    expect(report.checkedAt).toBe('2026-12-20T10:00:00.000Z');
    expect(report.checks.map((check) => check.id)).toEqual([
      'delivery_enabled',
      'goods_in_transit_insurance',
      'prohibited_items_policy',
      'liability_terms',
      'dpdp_retention_policy',
      'contractor_terms',
      'gst_approval',
      'legal_signoff',
    ]);
    expect(report.checks.every((check) => check.ok === false && check.required === false)).toBe(true);
    expect(report.warnings).toHaveLength(8);
    expect(report.externalEvidence).toEqual({
      insurancePolicy: false,
      prohibitedItemsPolicy: false,
      liabilityTerms: false,
      dpdpRetentionPolicy: false,
      contractorTerms: false,
      gstApproval: false,
      legalSignoff: false,
    });
    expect(report.note).toContain('not legal, insurer, CA or DPDP sign-off');
  });

  it('blocks production launch until delivery is enabled and every legal/insurance ref is supplied', () => {
    const report = buildDeliveryComplianceReadiness({
      env: { NODE_ENV: 'production' },
      now: NOW,
    });
    expect(report.production).toBe(true);
    expect(report.ok).toBe(false);
    expect(report.legalReady).toBe(false);
    expect(report.blockers).toHaveLength(8);
    expect(report.warnings).toEqual([]);
    expect(report.checks[0]?.missingEnv).toBeUndefined();
    expect(report.checks[1]?.missingEnv).toEqual(['DELIVERY_INSURANCE_POLICY_REF']);
    expect(report.checks[4]?.missingEnv).toEqual(['DELIVERY_DPDP_RETENTION_POLICY_REF']);
    expect(report.checks[6]?.missingEnv).toEqual(['DELIVERY_GST_APPROVAL_REF']);
    expect(report.checks[7]?.missingEnv).toEqual(['DELIVERY_LEGAL_SIGNOFF_REF']);
  });

  it('treats placeholder refs as missing and trims valid refs', () => {
    const report = buildDeliveryComplianceReadiness({
      env: {
        ...FULL_REFS,
        DELIVERY_INSURANCE_POLICY_REF: ' pending ',
        DELIVERY_LIABILITY_TERMS_REF: 'TBD',
        DELIVERY_DPDP_RETENTION_POLICY_REF: 'change-me',
        DELIVERY_CONTRACTOR_TERMS_REF: 'placeholder',
        DELIVERY_GST_APPROVAL_REF: 'N/A',
        DELIVERY_LEGAL_SIGNOFF_REF: '  legal:signoff  ',
      },
      now: NOW,
    });
    expect(report.ok).toBe(false);
    expect(report.legalReady).toBe(false);
    expect(report.externalEvidence).toEqual({
      insurancePolicy: false,
      prohibitedItemsPolicy: true,
      liabilityTerms: false,
      dpdpRetentionPolicy: false,
      contractorTerms: false,
      gstApproval: false,
      legalSignoff: true,
    });
    expect(report.blockers).toHaveLength(5);
    expect(report.checks.find((check) => check.id === 'legal_signoff')?.ok).toBe(true);
  });

  it('reports legalReady in production when delivery is enabled and all refs are supplied', () => {
    const report = buildDeliveryComplianceReadiness({ env: FULL_REFS, now: NOW });
    expect(report).toMatchObject({
      production: true,
      ok: true,
      legalReady: true,
      deliveryEnabled: true,
      blockers: [],
      warnings: [],
    });
    expect(report.checks.every((check) => check.ok && check.required)).toBe(true);
    expect(Object.values(report.externalEvidence).every(Boolean)).toBe(true);
  });

  it('keeps legalReady false in production when refs exist but delivery is disabled', () => {
    const report = buildDeliveryComplianceReadiness({
      env: { ...FULL_REFS, DELIVERY_ENABLED: 'false' },
      now: NOW,
    });
    expect(report.ok).toBe(false);
    expect(report.legalReady).toBe(false);
    expect(report.blockers).toEqual(['delivery_enabled: DELIVERY_ENABLED is false']);
    expect(Object.values(report.externalEvidence).every(Boolean)).toBe(true);
  });
});
