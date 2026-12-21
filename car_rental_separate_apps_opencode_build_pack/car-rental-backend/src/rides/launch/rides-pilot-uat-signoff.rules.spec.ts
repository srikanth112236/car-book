import {
  RIDE_PILOT_UAT_ALLOWED_DECISIONS,
  RIDE_PILOT_UAT_EVIDENCE_MAX_AGE_DAYS,
  RIDE_PILOT_UAT_REQUIRED_ROLES,
  computeRidePilotUatEvidenceHash,
  evaluateRidePilotUatEvidence,
  evaluateRidePilotUatSignoff,
} from './rides-pilot-launch.rules';
import {
  RIDE_PILOT_UAT_ROLE_CHECKLISTS,
  buildRidePilotUatReviewPacket,
} from './rides-pilot-uat-review.rules';

const EVIDENCE_AT = new Date('2026-12-21T10:00:00.000Z');
const SIGNED_AT = '2026-12-21T11:00:00.000Z';
const VERIFY_AT = new Date('2026-12-21T12:00:00.000Z');

const SIGNER_NAMES: Record<string, string> = {
  owner: 'Ananya Rao',
  ops_lead: 'Vikram Shah',
  support_lead: 'Meera Nair',
  finance: 'Kiran Desai',
  security_lead: 'Rohit Menon',
};

const SIGNER_TITLES: Record<string, string> = {
  owner: 'Founder and Accountable Executive',
  ops_lead: 'Head of Operations',
  support_lead: 'Head of Customer Support',
  finance: 'Finance Controller',
  security_lead: 'Security and Privacy Lead',
};

function technicalEvidence(overrides: Record<string, any> = {}) {
  const evidence: Record<string, any> = {
    gate: 'RIDES-PILOT-UAT',
    pilotId: 'comp_pilot:zone_hyd_anchor_wave1:wave_1',
    companyId: 'comp_pilot',
    zoneId: 'zone_hyd_anchor_wave1',
    generatedAt: EVIDENCE_AT.toISOString(),
    technicalOk: true,
    passed: 7,
    failed: 0,
    syntheticSupplyIncluded: false,
    liveSupplyReady: true,
    checks: [
      { id: 'zone_configured_active', ok: true },
      { id: 'dispatch_eligible_supply', ok: true },
    ],
    ...overrides,
  };
  evidence.technicalEvidenceHash = computeRidePilotUatEvidenceHash(evidence);
  return evidence;
}

function passSignoffs(evidence = technicalEvidence(), overrides: Record<string, any> = {}) {
  return RIDE_PILOT_UAT_REQUIRED_ROLES.map((role) => ({
    role,
    decision: 'approved',
    signerName: SIGNER_NAMES[role],
    signerTitle: SIGNER_TITLES[role],
    signedAt: SIGNED_AT,
    technicalEvidenceHash: evidence.technicalEvidenceHash,
    conditions: [],
    ...(overrides[role] ?? {}),
  }));
}

describe('human UAT sign-off rules (freshness, independence, role titles)', () => {
  it('validates fresh hash-bound technical evidence and complete independent role sign-offs', () => {
    const evidence = technicalEvidence();
    const signoffs = passSignoffs(evidence);
    const evidenceEval = evaluateRidePilotUatEvidence(evidence, VERIFY_AT);
    expect(evidenceEval).toMatchObject({
      ok: true,
      blockers: [],
      expectedTechnicalEvidenceHash: evidence.technicalEvidenceHash,
      maxAgeDays: RIDE_PILOT_UAT_EVIDENCE_MAX_AGE_DAYS,
    });
    const result = evaluateRidePilotUatSignoff({ evidence, signoffs }, VERIFY_AT);
    expect(result).toMatchObject({
      ok: true,
      evidenceOk: true,
      blockers: [],
      missingRoles: [],
      rejectedRoles: [],
      staleRoles: [],
      approvedRoles: [...RIDE_PILOT_UAT_REQUIRED_ROLES],
    });
    expect(result.signoffs.every((entry) => entry.approved && entry.hashMatches)).toBe(true);
  });

  it('rejects stale or failed technical evidence', () => {
    const evidence = technicalEvidence();
    const signoffs = passSignoffs(evidence);
    const staleAt = new Date(EVIDENCE_AT.getTime() + (RIDE_PILOT_UAT_EVIDENCE_MAX_AGE_DAYS + 1) * 86_400_000);
    const stale = evaluateRidePilotUatSignoff({ evidence, signoffs }, staleAt);
    expect(stale.ok).toBe(false);
    expect(stale.blockers).toContain('UAT_EVIDENCE_STALE');
    expect(stale.evidenceOk).toBe(false);

    const failed = technicalEvidence({ technicalOk: false, failed: 1 });
    const failedEval = evaluateRidePilotUatEvidence(failed, VERIFY_AT);
    expect(failedEval.ok).toBe(false);
    expect(failedEval.blockers).toContain('UAT_TECHNICAL_FAILED');
  });

  it('rejects missing/placeholder titles, signed-before-evidence, duplicate signers and duplicate role entries', () => {
    const evidence = technicalEvidence();

    const missingTitle = passSignoffs(evidence, { owner: { signerTitle: '' } });
    expect(evaluateRidePilotUatSignoff({ evidence, signoffs: missingTitle }, VERIFY_AT).blockers).toContain(
      'UAT_SIGNOFF_SIGNER_TITLE_INVALID:owner',
    );

    const placeholderTitle = passSignoffs(evidence, { owner: { signerTitle: 'TBD' } });
    expect(evaluateRidePilotUatSignoff({ evidence, signoffs: placeholderTitle }, VERIFY_AT).blockers).toContain(
      'UAT_SIGNOFF_SIGNER_TITLE_INVALID:owner',
    );

    const beforeEvidence = passSignoffs(evidence, { owner: { signedAt: '2026-12-21T09:00:00.000Z' } });
    expect(
      evaluateRidePilotUatSignoff({ evidence, signoffs: beforeEvidence }, VERIFY_AT).blockers,
    ).toContain('UAT_SIGNOFF_SIGNED_BEFORE_EVIDENCE:owner');

    const duplicateSigner = passSignoffs(evidence, {
      ops_lead: { signerName: SIGNER_NAMES.owner },
    });
    const duplicateSignerEval = evaluateRidePilotUatSignoff(
      { evidence, signoffs: duplicateSigner },
      VERIFY_AT,
    );
    expect(duplicateSignerEval.ok).toBe(false);
    expect(duplicateSignerEval.blockers.some((code) => code.startsWith('UAT_SIGNOFF_DUPLICATE_SIGNER:'))).toBe(true);

    const duplicateRole = [
      ...passSignoffs(evidence),
      { ...passSignoffs(evidence)[0], signedAt: '2026-12-21T11:15:00.000Z' },
    ];
    const duplicateRoleEval = evaluateRidePilotUatSignoff({ evidence, signoffs: duplicateRole }, VERIFY_AT);
    expect(duplicateRoleEval.ok).toBe(false);
    expect(duplicateRoleEval.blockers).toContain('UAT_SIGNOFF_DUPLICATE_ROLE:owner');
  });

  it('builds a review packet with blank templates (not approvals) and role checklists', () => {
    const evidence = technicalEvidence();
    const built = buildRidePilotUatReviewPacket(evidence, VERIFY_AT);
    expect(built.ok).toBe(true);
    expect(built.packet).toMatchObject({
      gate: 'RIDES-PILOT-UAT-REVIEW-PACKET',
      technicalEvidenceHash: evidence.technicalEvidenceHash,
      evidenceGeneratedAt: evidence.generatedAt,
      liveSupplyReady: true,
      syntheticSupplyIncluded: false,
    });
    expect(built.packet!.requiredRoles.map((entry) => entry.role)).toEqual([
      ...RIDE_PILOT_UAT_REQUIRED_ROLES,
    ]);
    for (const role of RIDE_PILOT_UAT_REQUIRED_ROLES) {
      const checklist = RIDE_PILOT_UAT_ROLE_CHECKLISTS[role];
      expect(checklist.responsibilities.length).toBeGreaterThanOrEqual(3);
      expect(checklist.confirmations.length).toBeGreaterThanOrEqual(2);
    }
    expect(built.packet!.signoffRequirements.allowedDecisions).toEqual([...RIDE_PILOT_UAT_ALLOWED_DECISIONS]);
    expect(built.packet!.signoffRequirements.distinctSigners).toBe(true);
    expect(built.packet!.signoffTemplate.technicalEvidenceHash).toBe(evidence.technicalEvidenceHash);
    expect(built.packet!.signoffTemplate.signoffs).toHaveLength(RIDE_PILOT_UAT_REQUIRED_ROLES.length);
    expect(
      built.packet!.signoffTemplate.signoffs.every(
        (entry) =>
          entry.decision === '' &&
          entry.signerName === '' &&
          entry.signerTitle === '' &&
          entry.signedAt === '' &&
          entry.technicalEvidenceHash === evidence.technicalEvidenceHash,
      ),
    ).toBe(true);

    const failed = buildRidePilotUatReviewPacket(technicalEvidence({ technicalOk: false, failed: 1 }), VERIFY_AT);
    expect(failed.ok).toBe(false);
    expect(failed.packet).toBeUndefined();
    expect(failed.blockers).toContain('UAT_TECHNICAL_FAILED');

    const stale = buildRidePilotUatReviewPacket(
      evidence,
      new Date(EVIDENCE_AT.getTime() + (RIDE_PILOT_UAT_EVIDENCE_MAX_AGE_DAYS + 1) * 86_400_000),
    );
    expect(stale.ok).toBe(false);
    expect(stale.blockers).toContain('UAT_EVIDENCE_STALE');
  });
});
