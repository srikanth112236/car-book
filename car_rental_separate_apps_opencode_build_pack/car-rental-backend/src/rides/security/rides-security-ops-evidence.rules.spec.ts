import {
  RIDE_SECURITY_OPS_EVIDENCE_DOMAINS,
  RIDE_SECURITY_OPS_EVIDENCE_SCHEMA_VERSION,
  buildRideSecurityOpsEvidencePacket,
  computeRideSecurityOpsEvidenceRegistryHash,
  validateRideSecurityOpsEvidenceEntry,
  validateRideSecurityOpsEvidenceRegistry,
} from './rides-security-ops-evidence.rules';

const NOW = new Date('2026-12-21T12:00:00.000Z');
const VERIFIED_AT = '2026-12-20T10:00:00.000Z';
const EXPIRES_AT = '2027-06-01T00:00:00.000Z';
const COMPANY_ID = 'comp_pilot';
const ZONE_ID = 'zone_hyd_anchor_wave1';
const ENVIRONMENT = 'staging';

const ATTESTORS: Record<string, any> = {
  pen_test: {
    organisation: 'Independent Security Audit LLP',
    name: 'Ananya Rao',
    title: 'Lead Penetration Tester',
    role: 'pen_test_vendor',
  },
  secrets_management: {
    organisation: 'Pilot Platform Security',
    name: 'Vikram Shah',
    title: 'Security Lead',
    role: 'security_lead',
  },
  production_edge_monitoring: {
    organisation: 'Pilot Platform Engineering',
    name: 'Neha Iyer',
    title: 'Platform Lead',
    role: 'platform_lead',
  },
  oncall_rota: {
    organisation: 'Pilot Operations',
    name: 'Kiran Desai',
    title: 'Operations Lead',
    role: 'ops_lead',
  },
  deployed_verification: {
    organisation: 'Pilot Release Engineering',
    name: 'Rohit Menon',
    title: 'Release Manager',
    role: 'release_manager',
  },
};

function validEntry(domain: string, overrides: Record<string, any> = {}) {
  const base: Record<string, any> = {
    domain,
    status: 'verified',
    evidenceRef: `${domain.replace(/_/g, '-')}-evidence-2026-12-18`,
    attestedBy: { ...ATTESTORS[domain] },
    verifiedAt: VERIFIED_AT,
    expiresAt: EXPIRES_AT,
    conditions: [],
    evidenceRefs: [],
    gateInput: {},
  };
  if (domain === 'pen_test') {
    base.evidenceRef = 'pentest-report-2026-12-15';
    base.evidenceRefs = ['pentest-report-2026-12-15', 'risk-acceptance-2026-12-16'];
    base.gateInput = {
      reportRef: 'pentest-report-2026-12-15',
      completedAt: '2026-12-15T00:00:00.000Z',
      scope: ['auth', 'payments', 'webhooks', 'tracking', 'realtime', 'admin'],
      criticalOpen: 0,
      highOpen: 0,
      mediumOpen: 1,
      lowOpen: 0,
      acceptedRiskRef: 'risk-acceptance-2026-12-16',
    };
  } else if (domain === 'secrets_management') {
    base.evidenceRef = 'secret-manager-prod-2026-12-18';
    base.evidenceRefs = ['secret-manager-prod-2026-12-18', 'secret-rotation-policy-2026-12-18'];
    base.gateInput = {
      secretManagerRef: 'secret-manager-prod-2026-12-18',
      rotationPolicyRef: 'secret-rotation-policy-2026-12-18',
      lastRotatedAt: '2026-12-01T00:00:00.000Z',
    };
  } else if (domain === 'production_edge_monitoring') {
    base.evidenceRef = 'waf-config-prod-2026-12-18';
    base.evidenceRefs = [
      'waf-config-prod-2026-12-18',
      'edge-rate-limit-prod-2026-12-18',
      'redis-throttle-store-2026-12-18',
    ];
    base.gateInput = {
      wafConfigRef: 'waf-config-prod-2026-12-18',
      edgeRateLimitRef: 'edge-rate-limit-prod-2026-12-18',
      sharedThrottleStoreRef: 'redis-throttle-store-2026-12-18',
      observabilityDashboardRef: 'rides-observability-dash-2026-12-18',
      apmAlertRouteRef: 'rides-alert-routes-2026-12-18',
      incidentRunbookRef: 'rides-incident-runbook-2026-12-18',
      wafEnabled: true,
      edgeRateLimitEnabled: true,
      sharedThrottleStoreEnabled: true,
      dashboardsProvisioned: true,
      alertsRouted: true,
      incidentRunbookPublished: true,
    };
  } else if (domain === 'oncall_rota') {
    base.evidenceRef = 'pager-rota-primary-2026-12-18';
    base.evidenceRefs = [
      'pager-rota-primary-2026-12-18',
      'pager-rota-secondary-2026-12-18',
      'pager-provider-prod-2026-12-18',
    ];
    base.gateInput = {
      primaryRotaRef: 'pager-rota-primary-2026-12-18',
      secondaryRotaRef: 'pager-rota-secondary-2026-12-18',
      incidentCommanderRef: 'pager-rota-ic-2026-12-18',
      pagingProviderRef: 'pager-provider-prod-2026-12-18',
      pagingTestRef: 'pager-drill-2026-12-18',
      lastPagingTestAt: '2026-12-18T00:00:00.000Z',
      ackTargetMinutes: 5,
      escalationMinutes: 10,
      staffedCoverageConfirmed: true,
      escalationPolicyAcknowledged: true,
    };
  } else if (domain === 'deployed_verification') {
    base.evidenceRef = 'staging-e2e-2026-12-18';
    base.evidenceRefs = [
      'staging-e2e-2026-12-18',
      'soak-24h-2026-12-18',
      'backup-restore-2026-12-18',
      'pitr-2026-12-18',
      'rollback-drill-2026-12-18',
      'fault-injection-2026-12-18',
    ];
    base.gateInput = {
      deployedE2eRef: 'staging-e2e-2026-12-18',
      loadSoakRef: 'soak-24h-2026-12-18',
      backupRestoreRef: 'backup-restore-2026-12-18',
      pitrEvidenceRef: 'pitr-2026-12-18',
      rollbackDrillRef: 'rollback-drill-2026-12-18',
      faultInjectionRef: 'fault-injection-2026-12-18',
      soakDurationSec: 86400,
      measuredRtoSec: 600,
      measuredRpoSec: 60,
      deployedE2ePassed: true,
      targetPeakSoakCompleted: true,
      backupRestoreVerified: true,
      pitrVerified: true,
      rollbackRehearsed: true,
      faultInjectionVerified: true,
      supportStaffingConfirmed: true,
    };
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
  const evidence = Object.fromEntries(
    RIDE_SECURITY_OPS_EVIDENCE_DOMAINS.map((domain) => [domain, validEntry(domain)]),
  );
  return {
    schemaVersion: RIDE_SECURITY_OPS_EVIDENCE_SCHEMA_VERSION,
    companyId: COMPANY_ID,
    zoneId: ZONE_ID,
    environment: ENVIRONMENT,
    evidence,
    ...overrides,
  };
}

function validateRegistry(registry: any, options: Record<string, any> = {}) {
  return validateRideSecurityOpsEvidenceRegistry(registry, {
    now: NOW,
    env: {},
    ...options,
  });
}

describe('controlled security & operations evidence registry', () => {
  it('validates all five domains, maps pen-test/secrets to gate input and hashes deterministically', () => {
    const registry = validRegistry();
    const result = validateRegistry(registry);
    expect(result.ok).toBe(true);
    expect(result.blockers).toEqual([]);
    expect(result.presentDomains).toEqual([...RIDE_SECURITY_OPS_EVIDENCE_DOMAINS]);
    expect(result.missingDomains).toEqual([]);
    expect(result.domains).toHaveLength(5);
    expect(result.domains.every((entry) => entry.ok && entry.gateStatus === 'pass')).toBe(true);
    expect(result.gateInput).toMatchObject({
      penTest: expect.objectContaining({ reportRef: 'pentest-report-2026-12-15', highOpen: 0 }),
      secrets: expect.objectContaining({
        secretManagerRef: 'secret-manager-prod-2026-12-18',
        rotationPolicyRef: 'secret-rotation-policy-2026-12-18',
      }),
    });
    expect(result.registryHash).toMatch(/^[a-f0-9]{64}$/);
    expect(computeRideSecurityOpsEvidenceRegistryHash(registry)).toBe(result.registryHash);
    expect(
      computeRideSecurityOpsEvidenceRegistryHash({ ...registry, updatedAt: '2027-01-01T00:00:00.000Z' }),
    ).toBe(result.registryHash);
    const reordered = {
      environment: registry.environment,
      evidence: registry.evidence,
      zoneId: registry.zoneId,
      companyId: registry.companyId,
      schemaVersion: registry.schemaVersion,
    };
    expect(computeRideSecurityOpsEvidenceRegistryHash(reordered)).toBe(result.registryHash);
  });

  it('fails closed on missing domains, placeholder/stale/expired metadata and invalid attestors', () => {
    const registry = validRegistry();
    const missing = validateRegistry({
      ...registry,
      evidence: Object.fromEntries(
        Object.entries(registry.evidence).filter(([domain]) => domain !== 'oncall_rota'),
      ),
    });
    expect(missing.ok).toBe(false);
    expect(missing.missingDomains).toEqual(['oncall_rota']);
    expect(missing.blockers).toContain('OPS_EVIDENCE_MISSING:oncall_rota');

    const partial = validateRegistry(
      { ...registry, evidence: { pen_test: registry.evidence.pen_test } },
      { requireAll: false },
    );
    expect(partial.ok).toBe(true);
    expect(partial.missingDomains).toEqual([
      'secrets_management',
      'production_edge_monitoring',
      'oncall_rota',
      'deployed_verification',
    ]);

    const conditional = validRegistry();
    conditional.evidence.pen_test = validEntry('pen_test', {
      status: 'verified_with_conditions',
      conditions: [],
    });
    expect(validateRegistry(conditional).blockers).toContain('OPS_EVIDENCE_CONDITIONS_REQUIRED');

    const conditionalOk = validRegistry();
    conditionalOk.evidence.pen_test = validEntry('pen_test', {
      status: 'verified_with_conditions',
      conditions: ['Remediate residual medium issue by next release'],
    });
    expect(validateRegistry(conditionalOk).ok).toBe(true);

    const placeholderRef = validRegistry();
    placeholderRef.evidence.pen_test = validEntry('pen_test', {
      evidenceRef: 'pending-pentest-report',
      evidenceRefs: ['pending-pentest-report'],
      gateInput: { reportRef: 'pending-pentest-report' },
    });
    const placeholderResult = validateRegistry(placeholderRef);
    expect(placeholderResult.ok).toBe(false);
    expect(placeholderResult.blockers).toEqual(
      expect.arrayContaining([
        'OPS_EVIDENCE_REF_INVALID:PLACEHOLDER',
        expect.stringContaining('GATE_pen_test:PEN_TEST_REPORT_REF_INVALID'),
      ]),
    );

    const placeholderAttestor = validRegistry();
    placeholderAttestor.evidence.oncall_rota = validEntry('oncall_rota', {
      attestedBy: { ...ATTESTORS.oncall_rota, name: 'TBD' },
    });
    expect(validateRegistry(placeholderAttestor).blockers).toContain('OPS_ATTESTOR_NAME_INVALID');

    const badRole = validRegistry();
    badRole.evidence.secrets_management = validEntry('secrets_management', {
      attestedBy: { ...ATTESTORS.secrets_management, role: 'intern' },
    });
    expect(validateRegistry(badRole).blockers).toContain(
      'OPS_ATTESTOR_ROLE_INVALID:secrets_management',
    );

    const stale = validRegistry();
    stale.evidence.oncall_rota = validEntry('oncall_rota', {
      verifiedAt: '2026-01-01T00:00:00.000Z',
      expiresAt: undefined,
    });
    expect(validateRegistry(stale).blockers).toContain('OPS_EVIDENCE_STALE');

    const expired = validRegistry();
    expired.evidence.production_edge_monitoring = validEntry('production_edge_monitoring', {
      verifiedAt: '2026-12-01T10:00:00.000Z',
      expiresAt: '2026-12-15T00:00:00.000Z',
    });
    expect(validateRegistry(expired).blockers).toContain('OPS_EVIDENCE_EXPIRED');

    const futureVerified = validRegistry();
    futureVerified.evidence.pen_test = validEntry('pen_test', {
      verifiedAt: '2026-12-25T00:00:00.000Z',
    });
    expect(validateRegistry(futureVerified).blockers).toContain('OPS_EVIDENCE_VERIFIED_AT_FUTURE');

    const notInRefs = validRegistry();
    notInRefs.evidence.secrets_management = validEntry('secrets_management', {
      evidenceRef: 'secret-extra-evidence-2026-12-18',
    });
    expect(validateRegistry(notInRefs).blockers).toContain('OPS_PRIMARY_REF_NOT_IN_EVIDENCE_REFS');
  });

  it('rejects pen-test/secrets/edge/on-call/deployed policy failures', () => {
    const penScope = validRegistry();
    penScope.evidence.pen_test = validEntry('pen_test', {
      gateInput: { scope: ['auth', 'payments'] },
    });
    expect(validateRegistry(penScope).blockers).toEqual(
      expect.arrayContaining([
        'GATE_pen_test:PEN_TEST_SCOPE_MISSING:webhooks',
        'GATE_pen_test:PEN_TEST_SCOPE_MISSING:tracking',
        'GATE_pen_test:PEN_TEST_SCOPE_MISSING:realtime',
        'GATE_pen_test:PEN_TEST_SCOPE_MISSING:admin',
      ]),
    );

    const penHigh = validRegistry();
    penHigh.evidence.pen_test = validEntry('pen_test', { gateInput: { highOpen: 2 } });
    expect(validateRegistry(penHigh).blockers).toContain('GATE_pen_test:PEN_TEST_OPEN_HIGH_FINDINGS:2');

    const secretRotation = validRegistry();
    secretRotation.evidence.secrets_management = validEntry('secrets_management', {
      gateInput: { lastRotatedAt: '2026-01-01T00:00:00.000Z' },
    });
    expect(
      validateRegistry(secretRotation).blockers.some((blocker) =>
        blocker.startsWith('GATE_secrets_management:SECRET_ROTATION_OVERDUE:'),
      ),
    ).toBe(true);

    const edgeWaf = validRegistry();
    edgeWaf.evidence.production_edge_monitoring = validEntry('production_edge_monitoring', {
      gateInput: { wafEnabled: false, sharedThrottleStoreRef: undefined },
    });
    expect(validateRegistry(edgeWaf).blockers).toEqual(
      expect.arrayContaining([
        'GATE_production_edge_monitoring:SHARED_THROTTLE_STORE_REF_MISSING',
        'GATE_production_edge_monitoring:PRODUCTION_WAF_NOT_CONFIRMED',
      ]),
    );

    const oncallStale = validRegistry();
    oncallStale.evidence.oncall_rota = validEntry('oncall_rota', {
      gateInput: { lastPagingTestAt: '2026-01-01T00:00:00.000Z' },
    });
    expect(
      validateRegistry(oncallStale).blockers.some((blocker) =>
        blocker.startsWith('GATE_oncall_rota:PAGING_TEST_STALE:'),
      ),
    ).toBe(true);

    const oncallEscalation = validRegistry();
    oncallEscalation.evidence.oncall_rota = validEntry('oncall_rota', {
      gateInput: { ackTargetMinutes: 15, escalationMinutes: 10 },
    });
    expect(validateRegistry(oncallEscalation).blockers).toContain(
      'GATE_oncall_rota:ESCALATION_BEFORE_ACK_TARGET',
    );

    const deployed = validRegistry();
    deployed.evidence.deployed_verification = validEntry('deployed_verification', {
      gateInput: {
        soakDurationSec: 15,
        measuredRtoSec: 4000,
        measuredRpoSec: 400,
        rollbackRehearsed: false,
      },
    });
    expect(validateRegistry(deployed).blockers).toEqual(
      expect.arrayContaining([
        'GATE_deployed_verification:SOAK_DURATION_BELOW_TARGET:15<86400',
        'GATE_deployed_verification:RTO_EXCEEDS_TARGET:4000>3600',
        'GATE_deployed_verification:RPO_EXCEEDS_TARGET:400>300',
        'GATE_deployed_verification:ROLLBACK_NOT_REHEARSED',
      ]),
    );
  });

  it('builds a blank five-domain packet and rejects context mismatch/unknown domain entries', () => {
    const built = buildRideSecurityOpsEvidencePacket({
      companyId: COMPANY_ID,
      zoneId: ZONE_ID,
      environment: ENVIRONMENT,
      now: NOW,
    });
    expect(built.ok).toBe(true);
    expect(built.packet).toMatchObject({
      gate: 'RIDES-SECURITY-OPS-EVIDENCE-PACKET',
      companyId: COMPANY_ID,
      zoneId: ZONE_ID,
      environment: ENVIRONMENT,
    });
    expect(built.packet!.requiredDomains).toEqual([...RIDE_SECURITY_OPS_EVIDENCE_DOMAINS]);
    expect(built.packet!.checklists).toHaveLength(5);
    expect(built.packet!.checklists.every((entry) => entry.requiredEvidence.length >= 3)).toBe(true);
    for (const entry of Object.values(built.packet!.template.evidence) as any[]) {
      expect(entry.status).toBe('');
      expect(entry.evidenceRef).toBe('');
      expect(entry.evidenceRefs).toEqual([]);
      expect(entry.attestedBy).toMatchObject({ organisation: '', name: '', title: '', role: '' });
    }
    const invalid = buildRideSecurityOpsEvidencePacket({
      companyId: '',
      zoneId: '',
      environment: 'local',
      now: NOW,
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.blockers).toEqual(
      expect.arrayContaining([
        'PACKET_COMPANY_ID_INVALID',
        'PACKET_ZONE_ID_INVALID',
        'PACKET_ENVIRONMENT_INVALID',
      ]),
    );

    expect(validateRegistry(validRegistry(), { expectedCompanyId: 'comp_other' }).blockers).toContain(
      'OPS_EVIDENCE_REGISTRY_COMPANY_MISMATCH',
    );
    expect(validateRegistry(validRegistry(), { expectedEnvironment: 'production' }).blockers).toContain(
      'OPS_EVIDENCE_REGISTRY_ENVIRONMENT_MISMATCH',
    );
    const unknownDomain = validRegistry();
    unknownDomain.evidence.unknown_domain = validEntry('pen_test');
    expect(validateRegistry(unknownDomain).blockers).toContain('OPS_EVIDENCE_DOMAIN_UNKNOWN:unknown_domain');
    expect(
      validateRideSecurityOpsEvidenceEntry('pen_test', validEntry('pen_test'), {
        now: NOW,
        env: {},
      }).ok,
    ).toBe(true);
  });
});
