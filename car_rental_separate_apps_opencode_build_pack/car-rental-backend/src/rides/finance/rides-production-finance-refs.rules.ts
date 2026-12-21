import { createHash } from 'node:crypto';
import { classifyRideEvidenceRef } from '../security/rides-security-legal-gate.rules';
import { normalizeRideZoneLaunchConfig } from './ride-launch-gating.rules';

/**
 * Controlled production finance reference registry (pure rules).
 *
 * Captures REAL finance/CA/GST/Route/escrow/refund/reconciliation (and
 * optional manual-payout/cash-pilot/legal-aggregator exception) approval
 * references and metadata, validates them, and builds the env-ref + per-zone
 * launchConfig approval maps consumed by the existing finance launch gates.
 *
 * This module never invents approvals, tax advice, Route activation, escrow
 * policy or credentials. Actual external finance/CA/GST/TDS/Route/escrow/
 * refund/manual-payout approvals remain OPEN until supplied by authorized humans.
 */

export const RIDE_PRODUCTION_FINANCE_REFS_SCHEMA_VERSION = 'rides-production-finance-refs/v1';
export const RIDE_PRODUCTION_FINANCE_REQUIRED_DOMAINS = [
  'finance_signoff',
  'gst_tax',
  'route_pa',
  'escrow_refund_policy',
  'settlement_reconciliation',
] as const;
export const RIDE_PRODUCTION_FINANCE_OPTIONAL_DOMAINS = [
  'manual_payout_exception',
  'cash_pilot_exception',
  'legal_aggregator_approval',
] as const;
export const RIDE_PRODUCTION_FINANCE_DOMAINS = [
  ...RIDE_PRODUCTION_FINANCE_REQUIRED_DOMAINS,
  ...RIDE_PRODUCTION_FINANCE_OPTIONAL_DOMAINS,
] as const;
export type RideProductionFinanceDomain =
  (typeof RIDE_PRODUCTION_FINANCE_DOMAINS)[number];
export type RideProductionFinanceRequiredDomain =
  (typeof RIDE_PRODUCTION_FINANCE_REQUIRED_DOMAINS)[number];
export const RIDE_PRODUCTION_FINANCE_STATUSES = [
  'approved',
  'approved_with_conditions',
] as const;
export type RideProductionFinanceStatus = (typeof RIDE_PRODUCTION_FINANCE_STATUSES)[number];
export const RIDE_PRODUCTION_FINANCE_MAX_AGE_DAYS = 365;
export const RIDE_PRODUCTION_FINANCE_MAX_REFS = 12;
export const RIDE_PRODUCTION_FINANCE_MAX_LAUNCH_REF_LENGTH = 160;
export const RIDE_PRODUCTION_FINANCE_PLACEHOLDER_RE =
  /^(?:pending|tbd|todo|test|testing|placeholder|change[-_ ]?me|n\/?a|none|unsigned|sample|example|dummy|fake|mock|unknown)$/i;

export const RIDE_PRODUCTION_FINANCE_ALLOWED_ROLES: Record<
  RideProductionFinanceDomain,
  readonly string[]
> = {
  finance_signoff: ['finance_controller', 'finance_lead', 'cfo', 'chartered_accountant'],
  gst_tax: ['chartered_accountant', 'tax_advisor', 'gst_consultant', 'finance_controller'],
  route_pa: ['payment_provider', 'razorpay_route', 'finance_lead', 'finance_controller'],
  escrow_refund_policy: [
    'legal_counsel',
    'external_legal_advisor',
    'finance_controller',
    'finance_lead',
  ],
  settlement_reconciliation: ['finance_controller', 'finance_lead', 'ops_lead'],
  manual_payout_exception: [
    'legal_counsel',
    'external_legal_advisor',
    'finance_controller',
    'cfo',
  ],
  cash_pilot_exception: ['owner', 'finance_controller', 'legal_counsel'],
  legal_aggregator_approval: [
    'legal_counsel',
    'external_legal_advisor',
    'aggregator_counsel',
  ],
};

export interface RideProductionFinanceChecklist {
  domain: RideProductionFinanceDomain;
  required: boolean;
  title: string;
  owner: string;
  requiredEvidence: string[];
  notes: string[];
}

export const RIDE_PRODUCTION_FINANCE_CHECKLISTS: Record<
  RideProductionFinanceDomain,
  RideProductionFinanceChecklist
> = {
  finance_signoff: {
    domain: 'finance_signoff',
    required: true,
    title: 'Finance/CA sign-off on commission base, payout fee/instant policy and TDS/TCS/PAN compliance',
    owner: 'Finance / CA',
    requiredEvidence: [
      'Finance sign-off reference (commission base definition, platform fee, payout policy)',
      'Commission base policy reference',
      'Payout fee/instant policy reference',
      'TDS/TCS/PAN reporting policy reference',
    ],
    notes: [
      'Maps to RIDES_FINANCE_SIGNOFF_REF and zone launchConfig financeSignoffRef.',
    ],
  },
  gst_tax: {
    domain: 'gst_tax',
    required: true,
    title: 'CA/GST treatment for commission, platform fee, pass, payout fee, invoices/credit notes and e-invoice threshold',
    owner: 'CA / Tax',
    requiredEvidence: [
      'GST approval reference',
      'Invoice/credit-note policy reference',
      'E-invoice threshold/format policy reference',
    ],
    notes: ['Maps to RIDES_GST_APPROVAL_REF and zone launchConfig gstApprovalRef.'],
  },
  route_pa: {
    domain: 'route_pa',
    required: true,
    title: 'Razorpay Route eligibility/activation, live provider mode, credentials attestation and webhook configuration',
    owner: 'Finance / Payment Provider',
    requiredEvidence: [
      'Route eligibility/activation approval reference',
      'Provider activation evidence reference',
      'Webhook configuration evidence reference',
      'Provider name (razorpay/razorpay_route), providerMode=live and liveCredentialsAttested=true',
    ],
    notes: [
      'No credentials are stored; refs/attestation only. Maps to RIDES_ROUTE_ELIGIBILITY_REF and zone launchConfig routePaApprovalRef.',
    ],
  },
  escrow_refund_policy: {
    domain: 'escrow_refund_policy',
    required: true,
    title: 'Escrow/nodal fund-flow, refund/dispute reserve and launch legal approval',
    owner: 'Legal / Finance',
    requiredEvidence: [
      'Escrow/nodal policy reference',
      'Refund policy reference',
      'Dispute reserve policy reference',
      'Launch legal approval reference',
    ],
    notes: [
      'Maps to RIDES_ESCROW_POLICY_REF, RIDES_REFUND_POLICY_REF and zone launchConfig escrowPolicyRef/refundPolicyRef/legalApprovalRef.',
    ],
  },
  settlement_reconciliation: {
    domain: 'settlement_reconciliation',
    required: true,
    title: 'Daily settlement reconciliation process owner, variance escalation and zero-variance evidence',
    owner: 'Finance / Ops',
    requiredEvidence: [
      'Reconciliation evidence/process reference',
      'Reconciliation process owner/SOP reference',
      'Variance escalation reference',
      'dailyCadence=true confirmation',
    ],
    notes: ['Maps to RIDES_RECON_REF and zone launchConfig reconRef.'],
  },
  manual_payout_exception: {
    domain: 'manual_payout_exception',
    required: false,
    title: 'Optional manual batch payout legal + finance approval exception',
    owner: 'Legal / Finance',
    requiredEvidence: [
      'Manual payout legal approval reference',
      'Manual payout finance approval reference',
      'Optional manual payout process reference',
    ],
    notes: [
      'Only needed when enabling the manualBatchPayout feature; maps to RIDES_MANUAL_PAYOUT_*_APPROVAL_REF. Zone launchConfig also requires legalApprovalRef + financeSignoffRef + manualBatchPayout=true.',
    ],
  },
  cash_pilot_exception: {
    domain: 'cash_pilot_exception',
    required: false,
    title: 'Optional cash pilot exception outside route_split',
    owner: 'Owner / Finance / Legal',
    requiredEvidence: [
      'Cash pilot approval reference',
      'Cash pilot scope/cap policy reference',
      'Refund policy reference (must match escrow/refund policy when provided)',
    ],
    notes: ['Only needed for a signed cash exception; maps to RIDES_CASH_PILOT_APPROVAL_REF and zone launchConfig cashPilotApprovalRef.'],
  },
  legal_aggregator_approval: {
    domain: 'legal_aggregator_approval',
    required: false,
    title: 'Optional legal aggregator/state guidelines approval for zone launchConfig',
    owner: 'Legal / State Compliance',
    requiredEvidence: [
      'Legal aggregator approval reference',
      'State aggregator guidelines reference',
    ],
    notes: ['Maps to RIDES_LEGAL_AGGREGATOR_APPROVAL_REF and zone launchConfig legalAggregatorApprovalRef.'],
  },
};

export interface RideProductionFinanceAuthority {
  organisation: string;
  name: string;
  title: string;
  role: string;
  email?: string;
}

export interface RideProductionFinanceEntry {
  domain: RideProductionFinanceDomain;
  status: RideProductionFinanceStatus;
  approvalRef: string;
  authority: RideProductionFinanceAuthority;
  issuedAt: string;
  expiresAt?: string;
  conditions: string[];
  evidenceRefs: string[];
  gateInput: Record<string, unknown>;
}

export interface RideProductionFinanceRegistry {
  schemaVersion: string;
  companyId: string;
  zoneId: string;
  environment: string;
  approvals: Partial<Record<RideProductionFinanceDomain, RideProductionFinanceEntry>>;
  updatedAt?: string;
}

export interface RideProductionFinanceValidationOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  companyId?: string;
  zoneId?: string;
  environment?: string;
  maxAgeDays?: number;
}

export interface RideProductionFinanceDomainEvaluation {
  domain: RideProductionFinanceDomain;
  status: 'pass' | 'open' | 'fail';
  blockers: string[];
  refs: Record<string, string>;
}

export interface RideProductionFinanceEntryValidationResult {
  ok: boolean;
  blockers: string[];
  domain?: RideProductionFinanceDomain;
  normalized?: RideProductionFinanceEntry;
  gate?: RideProductionFinanceDomainEvaluation;
}

export interface RideProductionFinanceRegistryValidationResult {
  ok: boolean;
  blockers: string[];
  registryHash: string;
  missingRequiredDomains: RideProductionFinanceRequiredDomain[];
  presentDomains: RideProductionFinanceDomain[];
  domains: Array<{
    domain: RideProductionFinanceDomain;
    required: boolean;
    ok: boolean;
    status: string | null;
    approvalRef: string | null;
    authorityRole: string | null;
    authorityOrganisation: string | null;
    issuedAt: string | null;
    expiresAt: string | null;
    gateStatus: string | null;
    gateBlockers: string[];
    blockers: string[];
  }>;
  envRefs?: Record<string, string>;
  zoneLaunchApprovals?: Record<string, string>;
}

export interface RideProductionFinanceExport {
  ok: boolean;
  blockers: string[];
  registryHash: string;
  envRefs?: Record<string, string>;
  zoneLaunchApprovals?: Record<string, string>;
}

export interface RideProductionFinancePacket {
  gate: 'RIDES-PRODUCTION-FINANCE-REFS-PACKET';
  generatedAt: string;
  companyId: string;
  zoneId: string;
  environment: string;
  requiredDomains: RideProductionFinanceRequiredDomain[];
  optionalDomains: RideProductionFinanceDomain[];
  allowedStatuses: RideProductionFinanceStatus[];
  checklists: RideProductionFinanceChecklist[];
  template: {
    schemaVersion: string;
    companyId: string;
    zoneId: string;
    environment: string;
    approvals: Record<string, Record<string, unknown>>;
  };
  disclosure: string;
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clean(value: unknown): string {
  return typeof value === 'string'
    ? value.trim()
    : value === undefined || value === null
      ? ''
      : String(value).trim();
}

function isPlaceholder(value: unknown): boolean {
  const text = clean(value);
  return !text || RIDE_PRODUCTION_FINANCE_PLACEHOLDER_RE.test(text);
}

function parseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function isNotFuture(date: Date, now: Date, toleranceMs = 5 * 60 * 1000): boolean {
  return date.getTime() <= now.getTime() + toleranceMs;
}

function isRequiredDomain(value: string): value is RideProductionFinanceRequiredDomain {
  return (RIDE_PRODUCTION_FINANCE_REQUIRED_DOMAINS as readonly string[]).includes(value);
}

function isDomain(value: unknown): value is RideProductionFinanceDomain {
  return (RIDE_PRODUCTION_FINANCE_DOMAINS as readonly string[]).includes(
    clean(value).toLowerCase(),
  );
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((entry) => stableJson(entry)).join(',')}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`)
    .join(',')}}`;
}

export function computeRideProductionFinanceRefsRegistryHash(input: unknown): string {
  const src = isPlainObject(input) ? input : {};
  const core = {
    schemaVersion: clean(src.schemaVersion),
    companyId: clean(src.companyId),
    zoneId: clean(src.zoneId),
    environment: clean(src.environment).toLowerCase(),
    approvals: isPlainObject(src.approvals) ? src.approvals : {},
  };
  return createHash('sha256').update(stableJson(core)).digest('hex');
}

function validateAuthority(
  raw: unknown,
  domain: RideProductionFinanceDomain,
  add: (code: string) => void,
): RideProductionFinanceAuthority {
  if (!isPlainObject(raw)) {
    add('FINANCE_AUTHORITY_REQUIRED');
    return { organisation: '', name: '', title: '', role: '' };
  }
  const organisation = clean(raw.organisation ?? raw.organization);
  const name = clean(raw.name);
  const title = clean(raw.title);
  const role = clean(raw.role).toLowerCase();
  const email = raw.email === undefined || raw.email === null ? '' : clean(raw.email);
  if (organisation.length < 2 || organisation.length > 160 || isPlaceholder(organisation)) {
    add('FINANCE_AUTHORITY_ORGANISATION_INVALID');
  }
  if (name.length < 2 || name.length > 120 || isPlaceholder(name)) {
    add('FINANCE_AUTHORITY_NAME_INVALID');
  }
  if (title.length < 2 || title.length > 120 || isPlaceholder(title)) {
    add('FINANCE_AUTHORITY_TITLE_INVALID');
  }
  const allowed = RIDE_PRODUCTION_FINANCE_ALLOWED_ROLES[domain] ?? [];
  if (!role || !allowed.includes(role)) {
    add(`FINANCE_AUTHORITY_ROLE_INVALID:${domain}`);
  }
  if (email && (email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    add('FINANCE_AUTHORITY_EMAIL_INVALID');
  }
  return { organisation, name, title, role, ...(email ? { email } : {}) };
}

function requireFinanceRef(
  value: unknown,
  label: string,
  blockers: string[],
  refs: Record<string, string>,
  options: { field: string; maxLength?: number },
): string | undefined {
  const check = classifyRideEvidenceRef(value);
  if (!check.present) {
    blockers.push(`${label}_MISSING`);
    return undefined;
  }
  if (!check.valid || !check.value) {
    blockers.push(`${label}_INVALID:${check.reason ?? 'INVALID'}`);
    return undefined;
  }
  const maxLength = options.maxLength ?? RIDE_PRODUCTION_FINANCE_MAX_LAUNCH_REF_LENGTH;
  if (check.value.length > maxLength) {
    blockers.push(`${label}_TOO_LONG:${maxLength}`);
    return undefined;
  }
  refs[options.field] = check.value;
  return check.value;
}

function evaluateFinanceDomain(
  domain: RideProductionFinanceDomain,
  gateInput: Record<string, unknown>,
): RideProductionFinanceDomainEvaluation {
  const blockers: string[] = [];
  const refs: Record<string, string> = {};
  const ref = (field: string, label: string, options: { required?: boolean; maxLength?: number } = {}) => {
    if (
      options.required === false &&
      (gateInput[field] === undefined || gateInput[field] === null || clean(gateInput[field]) === '')
    ) {
      return undefined;
    }
    return requireFinanceRef(gateInput[field], label, blockers, refs, {
      field,
      maxLength: options.maxLength,
    });
  };
  if (domain === 'finance_signoff') {
    ref('financeSignoffRef', 'FINANCE_SIGNOFF_REF');
    ref('commissionBasePolicyRef', 'COMMISSION_BASE_POLICY_REF');
    ref('payoutFeePolicyRef', 'PAYOUT_FEE_POLICY_REF');
    ref('tdsTcsPolicyRef', 'TDS_TCS_POLICY_REF');
  } else if (domain === 'gst_tax') {
    ref('gstApprovalRef', 'GST_APPROVAL_REF');
    ref('invoiceCreditNotePolicyRef', 'INVOICE_CREDIT_NOTE_POLICY_REF');
    ref('eInvoiceThresholdPolicyRef', 'E_INVOICE_THRESHOLD_POLICY_REF');
  } else if (domain === 'route_pa') {
    ref('routePaApprovalRef', 'ROUTE_PA_APPROVAL_REF');
    ref('providerActivationRef', 'PROVIDER_ACTIVATION_REF');
    ref('webhookConfigurationRef', 'WEBHOOK_CONFIGURATION_REF');
    const providerName = clean(gateInput.providerName).toLowerCase();
    if (!['razorpay', 'razorpay_route'].includes(providerName)) {
      blockers.push('PROVIDER_NAME_INVALID');
    }
    if (clean(gateInput.providerMode).toLowerCase() !== 'live') {
      blockers.push('PROVIDER_MODE_NOT_LIVE');
    }
    if (gateInput.liveCredentialsAttested !== true) {
      blockers.push('LIVE_CREDENTIALS_NOT_ATTESTED');
    }
  } else if (domain === 'escrow_refund_policy') {
    ref('escrowPolicyRef', 'ESCROW_POLICY_REF');
    ref('refundPolicyRef', 'REFUND_POLICY_REF');
    ref('disputeReservePolicyRef', 'DISPUTE_RESERVE_POLICY_REF');
    ref('legalApprovalRef', 'LEGAL_APPROVAL_REF');
  } else if (domain === 'settlement_reconciliation') {
    ref('reconRef', 'RECON_REF');
    ref('reconciliationProcessRef', 'RECONCILIATION_PROCESS_REF');
    ref('varianceEscalationRef', 'VARIANCE_ESCALATION_REF');
    if (gateInput.dailyCadence !== true) blockers.push('DAILY_CADENCE_NOT_CONFIRMED');
  } else if (domain === 'manual_payout_exception') {
    ref('manualPayoutLegalApprovalRef', 'MANUAL_PAYOUT_LEGAL_APPROVAL_REF');
    ref('manualPayoutFinanceApprovalRef', 'MANUAL_PAYOUT_FINANCE_APPROVAL_REF');
    ref('manualPayoutProcessRef', 'MANUAL_PAYOUT_PROCESS_REF', { required: false });
  } else if (domain === 'cash_pilot_exception') {
    ref('cashPilotApprovalRef', 'CASH_PILOT_APPROVAL_REF');
    ref('cashScopeRef', 'CASH_SCOPE_REF');
    ref('refundPolicyRef', 'CASH_REFUND_POLICY_REF');
  } else if (domain === 'legal_aggregator_approval') {
    ref('legalAggregatorApprovalRef', 'LEGAL_AGGREGATOR_APPROVAL_REF');
    ref('stateGuidelinesRef', 'STATE_AGGREGATOR_GUIDELINES_REF');
  }
  const unique = [...new Set(blockers)];
  return {
    domain,
    status: unique.length === 0 ? 'pass' : 'fail',
    blockers: unique,
    refs,
  };
}

export function validateRideProductionFinanceRefEntry(
  domainInput: unknown,
  entryInput: unknown,
  options: RideProductionFinanceValidationOptions = {},
): RideProductionFinanceEntryValidationResult {
  const now =
    options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const blockers: string[] = [];
  const add = (code: string) => {
    if (code && !blockers.includes(code)) blockers.push(code);
  };
  const contextDomain = clean(domainInput).toLowerCase();
  if (!isDomain(contextDomain)) {
    add('FINANCE_DOMAIN_INVALID');
    return { ok: false, blockers };
  }
  const domain = contextDomain as RideProductionFinanceDomain;
  if (!isPlainObject(entryInput)) {
    add('FINANCE_ENTRY_INVALID');
    return { ok: false, blockers, domain };
  }
  const entry = entryInput;
  const entryDomain = clean(entry.domain).toLowerCase();
  if (entryDomain && entryDomain !== domain) add('FINANCE_DOMAIN_MISMATCH');
  const statusRaw = clean(entry.status).toLowerCase();
  if (!(RIDE_PRODUCTION_FINANCE_STATUSES as readonly string[]).includes(statusRaw)) {
    add('FINANCE_STATUS_INVALID');
  }
  const status = statusRaw as RideProductionFinanceStatus;

  const approvalCheck = classifyRideEvidenceRef(entry.approvalRef);
  if (!approvalCheck.present) add('FINANCE_APPROVAL_REF_MISSING');
  else if (!approvalCheck.valid) add(`FINANCE_APPROVAL_REF_INVALID:${approvalCheck.reason ?? 'INVALID'}`);
  else if ((approvalCheck.value ?? '').length > RIDE_PRODUCTION_FINANCE_MAX_LAUNCH_REF_LENGTH) {
    add(`FINANCE_APPROVAL_REF_TOO_LONG:${RIDE_PRODUCTION_FINANCE_MAX_LAUNCH_REF_LENGTH}`);
  }
  const approvalRef = approvalCheck.valid ? approvalCheck.value ?? '' : '';

  const authority = validateAuthority(entry.authority, domain, add);

  const issuedAt = parseDate(entry.issuedAt);
  if (!issuedAt) add('FINANCE_ISSUED_AT_INVALID');
  else if (!isNotFuture(issuedAt, now)) add('FINANCE_ISSUED_AT_FUTURE');
  let expiresAt: Date | null = null;
  if (entry.expiresAt !== undefined && entry.expiresAt !== null && clean(entry.expiresAt) !== '') {
    expiresAt = parseDate(entry.expiresAt);
    if (!expiresAt) add('FINANCE_EXPIRES_AT_INVALID');
    else if (issuedAt && expiresAt.getTime() <= issuedAt.getTime()) {
      add('FINANCE_EXPIRES_BEFORE_ISSUED');
    } else if (expiresAt.getTime() <= now.getTime()) {
      add('FINANCE_APPROVAL_EXPIRED');
    }
  }
  const maxAgeDays =
    Number.isFinite(Number(options.maxAgeDays)) && Number(options.maxAgeDays) > 0
      ? Math.trunc(Number(options.maxAgeDays))
      : RIDE_PRODUCTION_FINANCE_MAX_AGE_DAYS;
  if (issuedAt && !expiresAt) {
    const ageDays = Math.floor((now.getTime() - issuedAt.getTime()) / 86_400_000);
    if (ageDays > maxAgeDays) add('FINANCE_APPROVAL_STALE');
  }

  let conditions: string[] = [];
  if (entry.conditions !== undefined && entry.conditions !== null) {
    if (!Array.isArray(entry.conditions)) add('FINANCE_CONDITIONS_INVALID');
    else {
      if (entry.conditions.length > 10) add('FINANCE_CONDITIONS_TOO_MANY');
      entry.conditions.forEach((condition, index) => {
        const text = clean(condition);
        if (text.length < 3 || text.length > 240 || isPlaceholder(text) || /[\r\n]/.test(text)) {
          add(`FINANCE_CONDITION_INVALID:${index}`);
        } else conditions.push(text);
      });
    }
  }
  if (status === 'approved_with_conditions' && conditions.length === 0) {
    add('FINANCE_CONDITIONS_REQUIRED');
  }

  const evidenceRefs: string[] = [];
  if (!Array.isArray(entry.evidenceRefs) || entry.evidenceRefs.length === 0) {
    add('FINANCE_EVIDENCE_REFS_REQUIRED');
  } else {
    if (entry.evidenceRefs.length > RIDE_PRODUCTION_FINANCE_MAX_REFS) {
      add('FINANCE_EVIDENCE_REFS_TOO_MANY');
    }
    entry.evidenceRefs.forEach((rawRef, index) => {
      const check = classifyRideEvidenceRef(rawRef);
      if (!check.valid || !check.value) {
        add(`FINANCE_EVIDENCE_REF_INVALID:${index}:${check.reason ?? 'INVALID'}`);
      } else if (evidenceRefs.includes(check.value)) {
        add(`FINANCE_EVIDENCE_REF_DUPLICATE:${index}`);
      } else evidenceRefs.push(check.value);
    });
    if (approvalRef && !evidenceRefs.includes(approvalRef)) {
      add('FINANCE_APPROVAL_REF_NOT_IN_EVIDENCE_REFS');
    }
  }

  let gateInputNormalized: Record<string, unknown> = {};
  let gate: RideProductionFinanceDomainEvaluation | undefined;
  if (!isPlainObject(entry.gateInput)) {
    add('FINANCE_GATE_INPUT_INVALID');
  } else {
    gateInputNormalized = { ...entry.gateInput };
    gate = evaluateFinanceDomain(domain, gateInputNormalized);
    for (const blocker of gate.blockers) add(`GATE_${domain}:${blocker}`);
  }
  const unique = [...new Set(blockers)];
  const normalized: RideProductionFinanceEntry | undefined =
    unique.length === 0
      ? {
          domain,
          status,
          approvalRef,
          authority,
          issuedAt: issuedAt!.toISOString(),
          ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}),
          conditions,
          evidenceRefs,
          gateInput: gateInputNormalized,
        }
      : undefined;
  return {
    ok: unique.length === 0,
    blockers: unique,
    domain,
    ...(normalized ? { normalized } : {}),
    ...(gate ? { gate } : {}),
  };
}

function buildProductionFinanceExport(
  registry: Record<string, any>,
  normalizedApprovals: Partial<Record<RideProductionFinanceDomain, RideProductionFinanceEntry>>,
  registryHash: string,
): { ok: boolean; blockers: string[]; envRefs?: Record<string, string>; zoneLaunchApprovals?: Record<string, string> } {
  const blockers: string[] = [];
  const add = (code: string) => {
    if (code && !blockers.includes(code)) blockers.push(code);
  };
  const envRefs: Record<string, string> = {};
  const zoneLaunchApprovals: Record<string, string> = {};
  const input = (domain: RideProductionFinanceDomain): Record<string, any> =>
    normalizedApprovals[domain]?.gateInput ?? {};
  const requireDomain = (domain: RideProductionFinanceRequiredDomain) => {
    if (!normalizedApprovals[domain]) add(`EXPORT_DOMAIN_MISSING:${domain}`);
  };
  for (const required of RIDE_PRODUCTION_FINANCE_REQUIRED_DOMAINS) requireDomain(required);
  const finance = input('finance_signoff');
  if (normalizedApprovals.finance_signoff) {
    envRefs.RIDES_FINANCE_SIGNOFF_REF = clean(finance.financeSignoffRef);
    zoneLaunchApprovals.financeSignoffRef = clean(finance.financeSignoffRef);
  }
  const gst = input('gst_tax');
  if (normalizedApprovals.gst_tax) {
    envRefs.RIDES_GST_APPROVAL_REF = clean(gst.gstApprovalRef);
    zoneLaunchApprovals.gstApprovalRef = clean(gst.gstApprovalRef);
  }
  const route = input('route_pa');
  if (normalizedApprovals.route_pa) {
    envRefs.RIDES_ROUTE_ELIGIBILITY_REF = clean(route.routePaApprovalRef);
    zoneLaunchApprovals.routePaApprovalRef = clean(route.routePaApprovalRef);
  }
  const escrow = input('escrow_refund_policy');
  if (normalizedApprovals.escrow_refund_policy) {
    envRefs.RIDES_ESCROW_POLICY_REF = clean(escrow.escrowPolicyRef);
    envRefs.RIDES_REFUND_POLICY_REF = clean(escrow.refundPolicyRef);
    zoneLaunchApprovals.escrowPolicyRef = clean(escrow.escrowPolicyRef);
    zoneLaunchApprovals.refundPolicyRef = clean(escrow.refundPolicyRef);
    zoneLaunchApprovals.legalApprovalRef = clean(escrow.legalApprovalRef);
  }
  const recon = input('settlement_reconciliation');
  if (normalizedApprovals.settlement_reconciliation) {
    envRefs.RIDES_RECON_REF = clean(recon.reconRef);
    zoneLaunchApprovals.reconRef = clean(recon.reconRef);
  }
  if (normalizedApprovals.manual_payout_exception) {
    const manual = input('manual_payout_exception');
    envRefs.RIDES_MANUAL_PAYOUT_LEGAL_APPROVAL_REF = clean(manual.manualPayoutLegalApprovalRef);
    envRefs.RIDES_MANUAL_PAYOUT_FINANCE_APPROVAL_REF = clean(manual.manualPayoutFinanceApprovalRef);
  }
  if (normalizedApprovals.cash_pilot_exception) {
    const cash = input('cash_pilot_exception');
    envRefs.RIDES_CASH_PILOT_APPROVAL_REF = clean(cash.cashPilotApprovalRef);
    zoneLaunchApprovals.cashPilotApprovalRef = clean(cash.cashPilotApprovalRef);
  }
  if (normalizedApprovals.legal_aggregator_approval) {
    const aggregator = input('legal_aggregator_approval');
    envRefs.RIDES_LEGAL_AGGREGATOR_APPROVAL_REF = clean(aggregator.legalAggregatorApprovalRef);
    zoneLaunchApprovals.legalAggregatorApprovalRef = clean(aggregator.legalAggregatorApprovalRef);
  }
  if (!blockers.length) {
    try {
      normalizeRideZoneLaunchConfig({
        launchMode: 'route_split_instant',
        cashAndPersonalQrEnabled: false,
        settlementFeatures: {
          splitSettlement: false,
          instantPayout: false,
          manualBatchPayout: false,
        },
        approvals: zoneLaunchApprovals,
      });
    } catch (error: any) {
      const reason = error?.getResponse?.()?.reasonCode ?? 'INVALID';
      add(`EXPORT_ZONE_LAUNCH_APPROVALS_INVALID:${reason}`);
    }
  }
  if (blockers.length) return { ok: false, blockers };
  return {
    ok: true,
    blockers: [],
    envRefs,
    zoneLaunchApprovals,
  };
}

export function validateRideProductionFinanceRefsRegistry(
  registryInput: unknown,
  options: RideProductionFinanceValidationOptions & {
    expectedCompanyId?: string;
    expectedZoneId?: string;
    expectedEnvironment?: string;
    requireAll?: boolean;
  } = {},
): RideProductionFinanceRegistryValidationResult {
  const now =
    options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const env = options.env ?? {};
  const blockers: string[] = [];
  const add = (code: string) => {
    if (code && !blockers.includes(code)) blockers.push(code);
  };
  const registryHash = computeRideProductionFinanceRefsRegistryHash(registryInput);
  if (!isPlainObject(registryInput)) {
    add('FINANCE_REGISTRY_INVALID');
    return {
      ok: false,
      blockers,
      registryHash,
      missingRequiredDomains: [...RIDE_PRODUCTION_FINANCE_REQUIRED_DOMAINS],
      presentDomains: [],
      domains: [],
    };
  }
  const registry = registryInput;
  if (clean(registry.schemaVersion) !== RIDE_PRODUCTION_FINANCE_REFS_SCHEMA_VERSION) {
    add('FINANCE_REGISTRY_SCHEMA_UNSUPPORTED');
  }
  const companyId = clean(registry.companyId);
  const zoneId = clean(registry.zoneId);
  const environment = clean(registry.environment).toLowerCase();
  if (!companyId || companyId.length > 120) add('FINANCE_REGISTRY_COMPANY_INVALID');
  if (!zoneId || zoneId.length > 120) add('FINANCE_REGISTRY_ZONE_INVALID');
  if (!['staging', 'production'].includes(environment)) {
    add('FINANCE_REGISTRY_ENVIRONMENT_INVALID');
  }
  if (options.expectedCompanyId && companyId && companyId !== clean(options.expectedCompanyId)) {
    add('FINANCE_REGISTRY_COMPANY_MISMATCH');
  }
  if (options.expectedZoneId && zoneId && zoneId !== clean(options.expectedZoneId)) {
    add('FINANCE_REGISTRY_ZONE_MISMATCH');
  }
  if (
    options.expectedEnvironment &&
    environment &&
    environment !== clean(options.expectedEnvironment).toLowerCase()
  ) {
    add('FINANCE_REGISTRY_ENVIRONMENT_MISMATCH');
  }
  const approvals = isPlainObject(registry.approvals) ? registry.approvals : {};
  if (!isPlainObject(registry.approvals)) add('FINANCE_REGISTRY_APPROVALS_INVALID');
  for (const key of Object.keys(approvals)) {
    if (!isDomain(key)) add(`FINANCE_DOMAIN_UNKNOWN:${key}`);
  }
  const requireAll = options.requireAll !== false;
  const presentDomains: RideProductionFinanceDomain[] = [];
  const missingRequiredDomains: RideProductionFinanceRequiredDomain[] = [];
  const domains: RideProductionFinanceRegistryValidationResult['domains'] = [];
  const normalizedApprovals: Partial<Record<RideProductionFinanceDomain, RideProductionFinanceEntry>> = {};
  for (const domain of RIDE_PRODUCTION_FINANCE_DOMAINS) {
    const rawEntry = approvals[domain];
    const required = isRequiredDomain(domain);
    if (rawEntry === undefined || rawEntry === null) {
      if (required) {
        missingRequiredDomains.push(domain as RideProductionFinanceRequiredDomain);
        if (requireAll) add(`FINANCE_APPROVAL_MISSING:${domain}`);
      }
      continue;
    }
    presentDomains.push(domain);
    const result = validateRideProductionFinanceRefEntry(domain, rawEntry, {
      now,
      env,
      companyId,
      zoneId,
      environment,
      maxAgeDays: options.maxAgeDays,
    });
    for (const blocker of result.blockers) add(blocker);
    if (result.normalized) normalizedApprovals[domain] = result.normalized;
    const rawObj = isPlainObject(rawEntry) ? rawEntry : {};
    const authority = isPlainObject(rawObj.authority) ? rawObj.authority : {};
    domains.push({
      domain,
      required,
      ok: result.ok,
      status: clean(rawObj.status).toLowerCase() || null,
      approvalRef: clean(rawObj.approvalRef) || null,
      authorityRole: clean(authority.role).toLowerCase() || null,
      authorityOrganisation: clean(authority.organisation ?? authority.organization) || null,
      issuedAt: result.normalized?.issuedAt ?? (parseDate(rawObj.issuedAt)?.toISOString() ?? null),
      expiresAt: result.normalized?.expiresAt ?? (parseDate(rawObj.expiresAt)?.toISOString() ?? null),
      gateStatus: result.gate?.status ?? null,
      gateBlockers: result.gate?.blockers ?? [],
      blockers: result.blockers,
    });
  }
  const escrowInput =
    normalizedApprovals.escrow_refund_policy?.gateInput ??
    (isPlainObject(approvals.escrow_refund_policy) && isPlainObject(approvals.escrow_refund_policy.gateInput)
      ? approvals.escrow_refund_policy.gateInput
      : undefined);
  const cashInput =
    normalizedApprovals.cash_pilot_exception?.gateInput ??
    (isPlainObject(approvals.cash_pilot_exception) && isPlainObject(approvals.cash_pilot_exception.gateInput)
      ? approvals.cash_pilot_exception.gateInput
      : undefined);
  const escrowRefund = clean(escrowInput?.refundPolicyRef);
  const cashRefund = clean(cashInput?.refundPolicyRef);
  if (escrowRefund && cashRefund && escrowRefund !== cashRefund) {
    add('CROSS_DOMAIN_REFUND_POLICY_REF_MISMATCH');
  }
  const unique = [...new Set(blockers)];
  let envRefs: Record<string, string> | undefined;
  let zoneLaunchApprovals: Record<string, string> | undefined;
  if (unique.length === 0 && missingRequiredDomains.length === 0) {
    const exported = buildProductionFinanceExport(registry, normalizedApprovals, registryHash);
    for (const blocker of exported.blockers) add(blocker);
    if (!exported.blockers.length) {
      envRefs = exported.envRefs;
      zoneLaunchApprovals = exported.zoneLaunchApprovals;
    }
  }
  const finalBlockers = [...new Set(blockers)];
  const ok = finalBlockers.length === 0 && (!requireAll || missingRequiredDomains.length === 0);
  return {
    ok,
    blockers: finalBlockers,
    registryHash,
    missingRequiredDomains,
    presentDomains,
    domains,
    ...(ok && envRefs && zoneLaunchApprovals ? { envRefs, zoneLaunchApprovals } : {}),
  };
}

export function buildRideProductionFinanceRefsExport(
  registryInput: unknown,
  options: RideProductionFinanceValidationOptions & {
    expectedCompanyId?: string;
    expectedZoneId?: string;
    expectedEnvironment?: string;
  } = {},
): RideProductionFinanceExport {
  const validation = validateRideProductionFinanceRefsRegistry(registryInput, options);
  if (!validation.ok || !validation.envRefs || !validation.zoneLaunchApprovals) {
    return {
      ok: false,
      blockers: validation.blockers,
      registryHash: validation.registryHash,
    };
  }
  return {
    ok: true,
    blockers: [],
    registryHash: validation.registryHash,
    envRefs: validation.envRefs,
    zoneLaunchApprovals: validation.zoneLaunchApprovals,
  };
}

export function buildRideProductionFinanceRefsPacket(input: {
  companyId?: unknown;
  zoneId?: unknown;
  environment?: unknown;
  now?: Date;
}): { ok: boolean; blockers: string[]; packet?: RideProductionFinancePacket } {
  const now =
    input?.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const companyId = clean(input?.companyId);
  const zoneId = clean(input?.zoneId);
  const environment = clean(input?.environment).toLowerCase();
  const blockers: string[] = [];
  if (!companyId || isPlaceholder(companyId)) blockers.push('PACKET_COMPANY_ID_INVALID');
  if (!zoneId || isPlaceholder(zoneId)) blockers.push('PACKET_ZONE_ID_INVALID');
  if (!['staging', 'production'].includes(environment)) blockers.push('PACKET_ENVIRONMENT_INVALID');
  if (blockers.length) return { ok: false, blockers };
  const approvals: Record<string, Record<string, unknown>> = {};
  for (const domain of RIDE_PRODUCTION_FINANCE_DOMAINS) {
    approvals[domain] = {
      domain,
      status: '',
      approvalRef: '',
      authority: { organisation: '', name: '', title: '', role: '' },
      issuedAt: '',
      expiresAt: '',
      conditions: [],
      evidenceRefs: [],
      gateInput: {},
    };
  }
  const packet: RideProductionFinancePacket = {
    gate: 'RIDES-PRODUCTION-FINANCE-REFS-PACKET',
    generatedAt: now.toISOString(),
    companyId,
    zoneId,
    environment,
    requiredDomains: [...RIDE_PRODUCTION_FINANCE_REQUIRED_DOMAINS],
    optionalDomains: [...RIDE_PRODUCTION_FINANCE_OPTIONAL_DOMAINS],
    allowedStatuses: [...RIDE_PRODUCTION_FINANCE_STATUSES],
    checklists: RIDE_PRODUCTION_FINANCE_DOMAINS.map((domain) => {
      const checklist = RIDE_PRODUCTION_FINANCE_CHECKLISTS[domain];
      return {
        ...checklist,
        requiredEvidence: [...checklist.requiredEvidence],
        notes: [...checklist.notes],
      };
    }),
    template: {
      schemaVersion: RIDE_PRODUCTION_FINANCE_REFS_SCHEMA_VERSION,
      companyId,
      zoneId,
      environment,
      approvals,
    },
    disclosure:
      'Production finance references packet only; blank template entries are not approvals/advice/activation. Real finance/CA/GST/TDS/Route/escrow/refund/reconciliation approvals and optional exception refs must be supplied by authorized humans; live money remains disabled until recorded.',
  };
  return { ok: true, blockers: [], packet };
}
