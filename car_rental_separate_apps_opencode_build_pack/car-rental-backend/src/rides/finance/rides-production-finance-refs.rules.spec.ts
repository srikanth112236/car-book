import { normalizeRideZoneLaunchConfig } from './ride-launch-gating.rules';
import {
  RIDE_PRODUCTION_FINANCE_DOMAINS,
  RIDE_PRODUCTION_FINANCE_REFS_SCHEMA_VERSION,
  RIDE_PRODUCTION_FINANCE_REQUIRED_DOMAINS,
  buildRideProductionFinanceRefsExport,
  buildRideProductionFinanceRefsPacket,
  computeRideProductionFinanceRefsRegistryHash,
  validateRideProductionFinanceRefEntry,
  validateRideProductionFinanceRefsRegistry,
} from './rides-production-finance-refs.rules';

const NOW = new Date('2026-12-21T12:00:00.000Z');
const ISSUED_AT = '2026-12-18T09:00:00.000Z';
const EXPIRES_AT = '2027-12-18T09:00:00.000Z';
const COMPANY_ID = 'comp_pilot';
const ZONE_ID = 'zone_hyd_anchor_wave1';
const ENVIRONMENT = 'production';

const AUTHORITIES: Record<string, any> = {
  finance_signoff: {
    organisation: 'Pilot Finance Advisory LLP',
    name: 'Ananya Rao',
    title: 'Finance Controller',
    role: 'finance_controller',
  },
  gst_tax: {
    organisation: 'Pilot Tax Advisory LLP',
    name: 'Vikram Shah',
    title: 'Chartered Accountant',
    role: 'chartered_accountant',
  },
  route_pa: {
    organisation: 'Razorpay Route Partnerships',
    name: 'Neha Iyer',
    title: 'Payment Provider Manager',
    role: 'payment_provider',
  },
  escrow_refund_policy: {
    organisation: 'External Finance Counsel LLP',
    name: 'Kiran Desai',
    title: 'Legal Counsel',
    role: 'legal_counsel',
  },
  settlement_reconciliation: {
    organisation: 'Pilot Finance Operations',
    name: 'Rohit Menon',
    title: 'Finance Lead',
    role: 'finance_lead',
  },
  manual_payout_exception: {
    organisation: 'External Finance Counsel LLP',
    name: 'Meera Nair',
    title: 'Legal Counsel',
    role: 'legal_counsel',
  },
  cash_pilot_exception: {
    organisation: 'Pilot Founders Office',
    name: 'Arjun Mehta',
    title: 'Owner',
    role: 'owner',
  },
  legal_aggregator_approval: {
    organisation: 'State Aggregator Counsel',
    name: 'Sneha Kapoor',
    title: 'Aggregator Counsel',
    role: 'aggregator_counsel',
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
    evidenceRefs: [],
    gateInput: {},
  };
  if (domain === 'finance_signoff') {
    base.approvalRef = 'finance-signoff-2026-12-18';
    base.evidenceRefs = ['finance-signoff-2026-12-18', 'commission-base-policy-2026-12-18'];
    base.gateInput = {
      financeSignoffRef: 'finance-signoff-2026-12-18',
      commissionBasePolicyRef: 'commission-base-policy-2026-12-18',
      payoutFeePolicyRef: 'payout-fee-policy-2026-12-18',
      tdsTcsPolicyRef: 'tds-tcs-policy-2026-12-18',
    };
  } else if (domain === 'gst_tax') {
    base.approvalRef = 'gst-approval-2026-12-18';
    base.evidenceRefs = ['gst-approval-2026-12-18', 'invoice-credit-note-policy-2026-12-18'];
    base.gateInput = {
      gstApprovalRef: 'gst-approval-2026-12-18',
      invoiceCreditNotePolicyRef: 'invoice-credit-note-policy-2026-12-18',
      eInvoiceThresholdPolicyRef: 'einvoice-threshold-policy-2026-12-18',
    };
  } else if (domain === 'route_pa') {
    base.approvalRef = 'route-pa-approval-2026-12-18';
    base.evidenceRefs = ['route-pa-approval-2026-12-18', 'razorpay-route-activation-2026-12-18'];
    base.gateInput = {
      routePaApprovalRef: 'route-pa-approval-2026-12-18',
      providerActivationRef: 'razorpay-route-activation-2026-12-18',
      webhookConfigurationRef: 'razorpay-webhook-config-2026-12-18',
      providerName: 'razorpay_route',
      providerMode: 'live',
      liveCredentialsAttested: true,
    };
  } else if (domain === 'escrow_refund_policy') {
    base.approvalRef = 'escrow-policy-2026-12-18';
    base.evidenceRefs = ['escrow-policy-2026-12-18', 'refund-policy-2026-12-18'];
    base.gateInput = {
      escrowPolicyRef: 'escrow-policy-2026-12-18',
      refundPolicyRef: 'refund-policy-2026-12-18',
      disputeReservePolicyRef: 'dispute-reserve-policy-2026-12-18',
      legalApprovalRef: 'launch-legal-approval-2026-12-18',
    };
  } else if (domain === 'settlement_reconciliation') {
    base.approvalRef = 'settlement-recon-2026-12-18';
    base.evidenceRefs = ['settlement-recon-2026-12-18', 'reconciliation-sop-2026-12-18'];
    base.gateInput = {
      reconRef: 'settlement-recon-2026-12-18',
      reconciliationProcessRef: 'reconciliation-sop-2026-12-18',
      varianceEscalationRef: 'variance-escalation-2026-12-18',
      dailyCadence: true,
    };
  } else if (domain === 'manual_payout_exception') {
    base.approvalRef = 'manual-payout-legal-2026-12-18';
    base.evidenceRefs = ['manual-payout-legal-2026-12-18', 'manual-payout-finance-2026-12-18'];
    base.gateInput = {
      manualPayoutLegalApprovalRef: 'manual-payout-legal-2026-12-18',
      manualPayoutFinanceApprovalRef: 'manual-payout-finance-2026-12-18',
      manualPayoutProcessRef: 'manual-payout-process-2026-12-18',
    };
  } else if (domain === 'cash_pilot_exception') {
    base.approvalRef = 'cash-pilot-approval-2026-12-18';
    base.evidenceRefs = ['cash-pilot-approval-2026-12-18', 'cash-pilot-scope-2026-12-18'];
    base.gateInput = {
      cashPilotApprovalRef: 'cash-pilot-approval-2026-12-18',
      cashScopeRef: 'cash-pilot-scope-2026-12-18',
      refundPolicyRef: 'refund-policy-2026-12-18',
    };
  } else if (domain === 'legal_aggregator_approval') {
    base.approvalRef = 'aggregator-legal-approval-2026-12-18';
    base.evidenceRefs = ['aggregator-legal-approval-2026-12-18', 'state-aggregator-guidelines-2026-12-18'];
    base.gateInput = {
      legalAggregatorApprovalRef: 'aggregator-legal-approval-2026-12-18',
      stateGuidelinesRef: 'state-aggregator-guidelines-2026-12-18',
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

function validRegistry(overrides: Record<string, any> = {}, includeOptional = false) {
  const domains = includeOptional ? RIDE_PRODUCTION_FINANCE_DOMAINS : RIDE_PRODUCTION_FINANCE_REQUIRED_DOMAINS;
  const approvals = Object.fromEntries(domains.map((domain) => [domain, validEntry(domain)]));
  return {
    schemaVersion: RIDE_PRODUCTION_FINANCE_REFS_SCHEMA_VERSION,
    companyId: COMPANY_ID,
    zoneId: ZONE_ID,
    environment: ENVIRONMENT,
    approvals,
    ...overrides,
  };
}

function validateRegistry(registry: any, options: Record<string, any> = {}) {
  return validateRideProductionFinanceRefsRegistry(registry, {
    now: NOW,
    env: {},
    ...options,
  });
}

describe('controlled production finance reference registry', () => {
  it('validates core finance refs, exports env refs + launch approvals and hashes deterministically', () => {
    const registry = validRegistry();
    const result = validateRegistry(registry);
    expect(result.ok).toBe(true);
    expect(result.blockers).toEqual([]);
    expect(result.missingRequiredDomains).toEqual([]);
    expect(result.presentDomains).toEqual([...RIDE_PRODUCTION_FINANCE_REQUIRED_DOMAINS]);
    expect(result.domains.every((entry) => entry.ok && entry.gateStatus === 'pass')).toBe(true);
    expect(result.envRefs).toEqual({
      RIDES_FINANCE_SIGNOFF_REF: 'finance-signoff-2026-12-18',
      RIDES_GST_APPROVAL_REF: 'gst-approval-2026-12-18',
      RIDES_ROUTE_ELIGIBILITY_REF: 'route-pa-approval-2026-12-18',
      RIDES_ESCROW_POLICY_REF: 'escrow-policy-2026-12-18',
      RIDES_REFUND_POLICY_REF: 'refund-policy-2026-12-18',
      RIDES_RECON_REF: 'settlement-recon-2026-12-18',
    });
    expect(result.zoneLaunchApprovals).toEqual({
      routePaApprovalRef: 'route-pa-approval-2026-12-18',
      financeSignoffRef: 'finance-signoff-2026-12-18',
      legalApprovalRef: 'launch-legal-approval-2026-12-18',
      gstApprovalRef: 'gst-approval-2026-12-18',
      reconRef: 'settlement-recon-2026-12-18',
      escrowPolicyRef: 'escrow-policy-2026-12-18',
      refundPolicyRef: 'refund-policy-2026-12-18',
    });
    const normalizedConfig = normalizeRideZoneLaunchConfig({
      launchMode: 'route_split_instant',
      cashAndPersonalQrEnabled: false,
      settlementFeatures: { splitSettlement: true, instantPayout: true, manualBatchPayout: false },
      approvals: result.zoneLaunchApprovals,
    });
    expect(normalizedConfig.approvals).toEqual(result.zoneLaunchApprovals);
    expect(result.registryHash).toMatch(/^[a-f0-9]{64}$/);
    expect(computeRideProductionFinanceRefsRegistryHash(registry)).toBe(result.registryHash);
    expect(
      computeRideProductionFinanceRefsRegistryHash({ ...registry, updatedAt: '2027-01-01T00:00:00.000Z' }),
    ).toBe(result.registryHash);
    const reordered = {
      approvals: registry.approvals,
      environment: registry.environment,
      zoneId: registry.zoneId,
      companyId: registry.companyId,
      schemaVersion: registry.schemaVersion,
    };
    expect(computeRideProductionFinanceRefsRegistryHash(reordered)).toBe(result.registryHash);

    const withOptional = validRegistry({}, true);
    const optionalResult = validateRegistry(withOptional);
    expect(optionalResult.ok).toBe(true);
    expect(optionalResult.envRefs).toMatchObject({
      RIDES_MANUAL_PAYOUT_LEGAL_APPROVAL_REF: 'manual-payout-legal-2026-12-18',
      RIDES_MANUAL_PAYOUT_FINANCE_APPROVAL_REF: 'manual-payout-finance-2026-12-18',
      RIDES_CASH_PILOT_APPROVAL_REF: 'cash-pilot-approval-2026-12-18',
      RIDES_LEGAL_AGGREGATOR_APPROVAL_REF: 'aggregator-legal-approval-2026-12-18',
    });
    expect(optionalResult.zoneLaunchApprovals).toMatchObject({
      cashPilotApprovalRef: 'cash-pilot-approval-2026-12-18',
      legalAggregatorApprovalRef: 'aggregator-legal-approval-2026-12-18',
    });
    expect(buildRideProductionFinanceRefsExport(withOptional, { now: NOW, env: {} }).ok).toBe(true);
  });

  it('fails closed on missing required domains, placeholder/stale/expired refs and invalid attestors', () => {
    const registry = validRegistry();
    const missing = validateRegistry({
      ...registry,
      approvals: Object.fromEntries(
        Object.entries(registry.approvals).filter(([domain]) => domain !== 'route_pa'),
      ),
    });
    expect(missing.ok).toBe(false);
    expect(missing.missingRequiredDomains).toEqual(['route_pa']);
    expect(missing.blockers).toContain('FINANCE_APPROVAL_MISSING:route_pa');

    const partial = validateRegistry(
      { ...registry, approvals: { finance_signoff: registry.approvals.finance_signoff } },
      { requireAll: false },
    );
    expect(partial.ok).toBe(true);
    expect(partial.missingRequiredDomains).toEqual([
      'gst_tax',
      'route_pa',
      'escrow_refund_policy',
      'settlement_reconciliation',
    ]);

    const conditional = validRegistry();
    conditional.approvals.finance_signoff = validEntry('finance_signoff', {
      status: 'approved_with_conditions',
      conditions: [],
    });
    expect(validateRegistry(conditional).blockers).toContain('FINANCE_CONDITIONS_REQUIRED');

    const conditionalOk = validRegistry();
    conditionalOk.approvals.finance_signoff = validEntry('finance_signoff', {
      status: 'approved_with_conditions',
      conditions: ['Reconfirm payout fee policy after GST clarification'],
    });
    expect(validateRegistry(conditionalOk).ok).toBe(true);

    const placeholderRef = validRegistry();
    placeholderRef.approvals.finance_signoff = validEntry('finance_signoff', {
      approvalRef: 'pending-finance-approval',
      evidenceRefs: ['pending-finance-approval'],
      gateInput: { financeSignoffRef: 'pending-finance-approval' },
    });
    expect(validateRegistry(placeholderRef).blockers).toEqual(
      expect.arrayContaining([
        'FINANCE_APPROVAL_REF_INVALID:PLACEHOLDER',
        'GATE_finance_signoff:FINANCE_SIGNOFF_REF_INVALID:PLACEHOLDER',
      ]),
    );

    const placeholderAuthority = validRegistry();
    placeholderAuthority.approvals.gst_tax = validEntry('gst_tax', {
      authority: { ...AUTHORITIES.gst_tax, organisation: 'TBD' },
    });
    expect(validateRegistry(placeholderAuthority).blockers).toContain(
      'FINANCE_AUTHORITY_ORGANISATION_INVALID',
    );

    const badRole = validRegistry();
    badRole.approvals.route_pa = validEntry('route_pa', {
      authority: { ...AUTHORITIES.route_pa, role: 'intern' },
    });
    expect(validateRegistry(badRole).blockers).toContain('FINANCE_AUTHORITY_ROLE_INVALID:route_pa');

    const stale = validRegistry();
    stale.approvals.escrow_refund_policy = validEntry('escrow_refund_policy', {
      issuedAt: '2024-01-01T00:00:00.000Z',
      expiresAt: undefined,
    });
    expect(validateRegistry(stale).blockers).toContain('FINANCE_APPROVAL_STALE');

    const expired = validRegistry();
    expired.approvals.gst_tax = validEntry('gst_tax', {
      issuedAt: '2026-12-01T09:00:00.000Z',
      expiresAt: '2026-12-10T09:00:00.000Z',
    });
    expect(validateRegistry(expired).blockers).toContain('FINANCE_APPROVAL_EXPIRED');

    const future = validRegistry();
    future.approvals.route_pa = validEntry('route_pa', { issuedAt: '2026-12-25T09:00:00.000Z' });
    expect(validateRegistry(future).blockers).toContain('FINANCE_ISSUED_AT_FUTURE');

    const notInRefs = validRegistry();
    notInRefs.approvals.gst_tax = validEntry('gst_tax', { approvalRef: 'gst-extra-approval-2026-12-18' });
    expect(validateRegistry(notInRefs).blockers).toContain('FINANCE_APPROVAL_REF_NOT_IN_EVIDENCE_REFS');
  });

  it('rejects finance/route/escrow/reconciliation/optional exception policy failures and cross-domain refund mismatch', () => {
    const finance = validRegistry();
    finance.approvals.finance_signoff = validEntry('finance_signoff', {
      gateInput: { tdsTcsPolicyRef: undefined },
    });
    expect(validateRegistry(finance).blockers).toContain('GATE_finance_signoff:TDS_TCS_POLICY_REF_MISSING');

    const gst = validRegistry();
    gst.approvals.gst_tax = validEntry('gst_tax', { gateInput: { invoiceCreditNotePolicyRef: '' } });
    expect(validateRegistry(gst).blockers).toContain(
      'GATE_gst_tax:INVOICE_CREDIT_NOTE_POLICY_REF_MISSING',
    );

    const routeDevMode = validRegistry();
    routeDevMode.approvals.route_pa = validEntry('route_pa', {
      gateInput: { providerMode: 'test', liveCredentialsAttested: false },
    });
    expect(validateRegistry(routeDevMode).blockers).toEqual(
      expect.arrayContaining([
        'GATE_route_pa:PROVIDER_MODE_NOT_LIVE',
        'GATE_route_pa:LIVE_CREDENTIALS_NOT_ATTESTED',
      ]),
    );

    const routeName = validRegistry();
    routeName.approvals.route_pa = validEntry('route_pa', { gateInput: { providerName: 'unknown' } });
    expect(validateRegistry(routeName).blockers).toContain('GATE_route_pa:PROVIDER_NAME_INVALID');

    const escrow = validRegistry();
    escrow.approvals.escrow_refund_policy = validEntry('escrow_refund_policy', {
      gateInput: { legalApprovalRef: 'pending-legal' },
    });
    expect(validateRegistry(escrow).blockers).toContain(
      'GATE_escrow_refund_policy:LEGAL_APPROVAL_REF_INVALID:PLACEHOLDER',
    );

    const recon = validRegistry();
    recon.approvals.settlement_reconciliation = validEntry('settlement_reconciliation', {
      gateInput: { dailyCadence: false, varianceEscalationRef: undefined },
    });
    expect(validateRegistry(recon).blockers).toEqual(
      expect.arrayContaining([
        'GATE_settlement_reconciliation:VARIANCE_ESCALATION_REF_MISSING',
        'GATE_settlement_reconciliation:DAILY_CADENCE_NOT_CONFIRMED',
      ]),
    );

    const cashMismatch = validRegistry({}, true);
    cashMismatch.approvals.cash_pilot_exception = validEntry('cash_pilot_exception', {
      gateInput: { refundPolicyRef: 'refund-policy-different-2026-12-18' },
    });
    expect(validateRegistry(cashMismatch).blockers).toContain(
      'CROSS_DOMAIN_REFUND_POLICY_REF_MISMATCH',
    );

    const manual = validRegistry({}, true);
    manual.approvals.manual_payout_exception = validEntry('manual_payout_exception', {
      gateInput: { manualPayoutFinanceApprovalRef: undefined },
    });
    expect(validateRegistry(manual).blockers).toContain(
      'GATE_manual_payout_exception:MANUAL_PAYOUT_FINANCE_APPROVAL_REF_MISSING',
    );

    const wrongCompany = validateRegistry(validRegistry(), { expectedCompanyId: 'comp_other' });
    expect(wrongCompany.blockers).toContain('FINANCE_REGISTRY_COMPANY_MISMATCH');
    const wrongEnv = validateRegistry(validRegistry(), { expectedEnvironment: 'staging' });
    expect(wrongEnv.blockers).toContain('FINANCE_REGISTRY_ENVIRONMENT_MISMATCH');
    expect(
      validateRideProductionFinanceRefEntry('gst_tax', validEntry('finance_signoff'), {
        now: NOW,
        env: {},
      }).blockers,
    ).toContain('FINANCE_DOMAIN_MISMATCH');
  });

  it('builds a blank finance refs packet with required/optional checklists and rejects invalid context', () => {
    const built = buildRideProductionFinanceRefsPacket({
      companyId: COMPANY_ID,
      zoneId: ZONE_ID,
      environment: ENVIRONMENT,
      now: NOW,
    });
    expect(built.ok).toBe(true);
    expect(built.packet).toMatchObject({
      gate: 'RIDES-PRODUCTION-FINANCE-REFS-PACKET',
      companyId: COMPANY_ID,
      zoneId: ZONE_ID,
      environment: ENVIRONMENT,
      requiredDomains: [...RIDE_PRODUCTION_FINANCE_REQUIRED_DOMAINS],
    });
    expect(built.packet!.checklists).toHaveLength(RIDE_PRODUCTION_FINANCE_DOMAINS.length);
    expect(built.packet!.checklists.filter((entry) => entry.required)).toHaveLength(5);
    expect(built.packet!.checklists.filter((entry) => !entry.required)).toHaveLength(3);
    for (const entry of Object.values(built.packet!.template.approvals) as any[]) {
      expect(entry.status).toBe('');
      expect(entry.approvalRef).toBe('');
      expect(entry.evidenceRefs).toEqual([]);
      expect(entry.authority).toMatchObject({ organisation: '', name: '', title: '', role: '' });
    }
    const invalid = buildRideProductionFinanceRefsPacket({
      companyId: '',
      zoneId: '',
      environment: 'local',
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.blockers).toEqual(
      expect.arrayContaining([
        'PACKET_COMPANY_ID_INVALID',
        'PACKET_ZONE_ID_INVALID',
        'PACKET_ENVIRONMENT_INVALID',
      ]),
    );
  });
});
