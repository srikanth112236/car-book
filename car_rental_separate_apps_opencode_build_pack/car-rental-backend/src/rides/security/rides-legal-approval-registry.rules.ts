import { createHash } from 'node:crypto';
import {
  classifyRideEvidenceRef,
  evaluateRideConsentTermsGate,
  evaluateRideDpdpPiiReviewGate,
  evaluateRideDpiaLocationGate,
  evaluateRideInsuranceDeclaredValueGate,
  evaluateRideStateAvsAggregatorGate,
  resolveRidesSecurityLegalPolicy,
  type RideConsentTermsInput,
  type RideDpdpPiiReviewInput,
  type RideDpiaLocationInput,
  type RideInsuranceDeclaredValueInput,
  type RideSecurityGateEvaluation,
  type RideStateAvsAggregatorInput,
  type RidesSecurityLegalGateInput,
} from './rides-security-legal-gate.rules';

/**
 * Controlled external legal/DPDP/insurance/state approval registry (pure rules).
 *
 * Captures REAL external approval evidence references and issuer metadata from
 * legal/DPO/insurer/state advisors into a hashable registry, validates each
 * domain against the existing Phase 8.7 gate rules, checks cross-domain
 * consistency (insurance policy/erasure/breach/consent version), and builds
 * the gate input for `scripts/rides-security-legal-gate.js --input=<file>`.
 *
 * This module never creates, authenticates or fabricates an external approval,
 * advisor identity, signature or legal opinion. Actual external approvals stay
 * OPEN until real evidence references are supplied by authorized humans.
 */

export const RIDE_LEGAL_APPROVAL_REGISTRY_SCHEMA_VERSION = 'rides-external-approvals/v1';
export const RIDE_LEGAL_APPROVAL_DOMAINS = [
  'dpdp_pii',
  'consent_terms',
  'dpia_location',
  'insurance_declared_value',
  'state_avs_aggregator',
] as const;
export type RideLegalApprovalDomain = (typeof RIDE_LEGAL_APPROVAL_DOMAINS)[number];
export const RIDE_LEGAL_APPROVAL_ALLOWED_STATUSES = [
  'approved',
  'approved_with_conditions',
] as const;
export type RideLegalApprovalStatus = (typeof RIDE_LEGAL_APPROVAL_ALLOWED_STATUSES)[number];
export const RIDE_LEGAL_APPROVAL_MAX_AGE_DAYS = 365;
export const RIDE_LEGAL_APPROVAL_MAX_EVIDENCE_REFS = 10;
export const RIDE_LEGAL_APPROVAL_PLACEHOLDER_RE =
  /^(?:pending|tbd|todo|test|testing|placeholder|change[-_ ]?me|n\/?a|none|unsigned|sample|example|dummy|fake|mock|unknown)$/i;

export const RIDE_LEGAL_APPROVAL_ALLOWED_ISSUER_ROLES: Record<
  RideLegalApprovalDomain,
  readonly string[]
> = {
  dpdp_pii: [
    'legal_counsel',
    'external_legal_advisor',
    'dpo',
    'data_protection_officer',
  ],
  consent_terms: [
    'legal_counsel',
    'external_legal_advisor',
    'advocate',
    'general_counsel',
  ],
  dpia_location: [
    'legal_counsel',
    'external_legal_advisor',
    'dpo',
    'data_protection_officer',
    'security_advisor',
  ],
  insurance_declared_value: [
    'insurer',
    'insurance_broker',
    'legal_counsel',
    'external_legal_advisor',
  ],
  state_avs_aggregator: [
    'state_authority',
    'transport_authority',
    'legal_counsel',
    'external_legal_advisor',
    'aggregator_counsel',
  ],
};

export interface RideLegalApprovalDomainChecklist {
  domain: RideLegalApprovalDomain;
  title: string;
  owner: string;
  requiredEvidence: string[];
  notes: string[];
}

export const RIDE_LEGAL_APPROVAL_DOMAIN_CHECKLISTS: Record<
  RideLegalApprovalDomain,
  RideLegalApprovalDomainChecklist
> = {
  dpdp_pii: {
    domain: 'dpdp_pii',
    title: 'DPDP Act / PII review and grievance/breach/erasure process',
    owner: 'Legal / DPO / Security',
    requiredEvidence: [
      'External DPDP approval reference',
      'PII data-category review reference covering every PII category',
      'Breach notification process reference',
      'Erasure process reference',
      'Grievance officer reference',
      'Retention schedule reference',
    ],
    notes: [
      'Supply real legal/DPO-approved refs and issuer metadata; do not invent references.',
      'No approval is granted by this tool; a human captures existing external evidence.',
    ],
  },
  consent_terms: {
    domain: 'consent_terms',
    title: 'Consent, passenger terms and privacy policy legal approval/publication',
    owner: 'Legal / Product / DPO',
    requiredEvidence: [
      'Consent legal approval reference',
      'Passenger terms legal approval reference',
      'Privacy policy approval reference',
      'Consent acceptance storage reference',
      'Consent withdrawal process reference',
      'Published consent/terms/privacy versions matching configured policy',
    ],
    notes: [
      'Published versions must match configured policy versions at gate evaluation time.',
    ],
  },
  dpia_location: {
    domain: 'dpia_location',
    title: 'DPIA for location storage, retention, access and erasure',
    owner: 'Legal / DPO / Security',
    requiredEvidence: [
      'DPIA report reference',
      'DPIA legal approval reference',
      'Allowed location purposes and retention/access/security controls',
      'Erasure and breach notification process references',
      'India data-localization confirmation and consent version match',
    ],
    notes: [
      'Location purposes are restricted to ride booking/tracking/SOS plus allowed dispute/pickup ETA purposes.',
    ],
  },
  insurance_declared_value: {
    domain: 'insurance_declared_value',
    title: 'Passenger/driver/vehicle insurance policy and declared-value terms',
    owner: 'Legal / Finance / Insurer',
    requiredEvidence: [
      'Real insurance policy reference and legal approval reference',
      'Policy active status and positive coverage amount in paise',
      'Declared-value threshold/max/terms as configured',
      'Optional declared-value declaration fact/timestamp for trip samples',
    ],
    notes: [
      'Coverage is integer paise; policy wording/exclusions/claims require real insurer/legal approval.',
    ],
  },
  state_avs_aggregator: {
    domain: 'state_avs_aggregator',
    title: 'State AVS / Motor Vehicle Aggregator Guidelines and permits',
    owner: 'State Legal / Ops',
    requiredEvidence: [
      'State code and pilot zone id',
      'Legal aggregator approval reference',
      'State AVS guidelines reference',
      'State grievance officer reference and insurance policy reference',
      'Permit flags for enabled vehicle classes',
      'State base-fare cap/sample fare, commission cap/payout share and optional surge cap',
    ],
    notes: [
      'Dedicated state approvals/permits/AVS base-fare or vehicle legality remain external legal gates.',
    ],
  },
};

export interface RideLegalApprovalAuthority {
  organisation: string;
  name: string;
  title: string;
  role: string;
  email?: string;
}

export interface RideLegalApprovalEntry {
  domain: RideLegalApprovalDomain;
  status: RideLegalApprovalStatus;
  approvalRef: string;
  authority: RideLegalApprovalAuthority;
  issuedAt: string;
  expiresAt?: string;
  conditions: string[];
  evidenceRefs: string[];
  gateInput: Record<string, unknown>;
}

export interface RideLegalApprovalRegistry {
  schemaVersion: string;
  companyId: string;
  zoneId: string;
  stateCode: string;
  approvals: Partial<Record<RideLegalApprovalDomain, RideLegalApprovalEntry>>;
  updatedAt?: string;
}

export interface RideLegalApprovalValidationOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  companyId?: string;
  zoneId?: string;
  stateCode?: string;
  maxAgeDays?: number;
}

export interface RideLegalApprovalEntryValidationResult {
  ok: boolean;
  blockers: string[];
  domain?: RideLegalApprovalDomain;
  normalized?: RideLegalApprovalEntry;
  gate?: RideSecurityGateEvaluation;
}

export interface RideLegalApprovalRegistryValidationResult {
  ok: boolean;
  blockers: string[];
  registryHash: string;
  missingDomains: RideLegalApprovalDomain[];
  presentDomains: RideLegalApprovalDomain[];
  domains: Array<{
    domain: RideLegalApprovalDomain;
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
  gateInput?: RidesSecurityLegalGateInput;
}

export interface RideLegalApprovalPacket {
  gate: 'RIDES-LEGAL-APPROVALS-PACKET';
  generatedAt: string;
  companyId: string;
  zoneId: string;
  stateCode: string;
  requiredDomains: RideLegalApprovalDomain[];
  allowedStatuses: RideLegalApprovalStatus[];
  checklists: RideLegalApprovalDomainChecklist[];
  template: {
    schemaVersion: string;
    companyId: string;
    zoneId: string;
    stateCode: string;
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
  return !text || RIDE_LEGAL_APPROVAL_PLACEHOLDER_RE.test(text);
}

function parseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function isNotFuture(date: Date, now: Date, toleranceMs = 5 * 60 * 1000): boolean {
  return date.getTime() <= now.getTime() + toleranceMs;
}

function isDomain(value: unknown): value is RideLegalApprovalDomain {
  return (RIDE_LEGAL_APPROVAL_DOMAINS as readonly string[]).includes(clean(value).toLowerCase() as string);
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((entry) => stableJson(entry)).join(',')}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`)
    .join(',')}}`;
}

export function computeRidesLegalApprovalRegistryHash(input: unknown): string {
  const src = isPlainObject(input) ? input : {};
  const core = {
    schemaVersion: clean(src.schemaVersion),
    companyId: clean(src.companyId),
    zoneId: clean(src.zoneId),
    stateCode: clean(src.stateCode).toUpperCase(),
    approvals: isPlainObject(src.approvals) ? src.approvals : {},
  };
  return createHash('sha256').update(stableJson(core)).digest('hex');
}

function validateAuthority(
  raw: unknown,
  domain: RideLegalApprovalDomain,
  add: (code: string) => void,
): RideLegalApprovalAuthority {
  if (!isPlainObject(raw)) {
    add('APPROVAL_AUTHORITY_REQUIRED');
    return { organisation: '', name: '', title: '', role: '' };
  }
  const organisation = clean(raw.organisation ?? raw.organization);
  const name = clean(raw.name);
  const title = clean(raw.title);
  const role = clean(raw.role).toLowerCase();
  const email = raw.email === undefined || raw.email === null ? '' : clean(raw.email);
  if (organisation.length < 2 || organisation.length > 160 || isPlaceholder(organisation)) {
    add('APPROVAL_AUTHORITY_ORGANISATION_INVALID');
  }
  if (name.length < 2 || name.length > 120 || isPlaceholder(name)) {
    add('APPROVAL_AUTHORITY_NAME_INVALID');
  }
  if (title.length < 2 || title.length > 120 || isPlaceholder(title)) {
    add('APPROVAL_AUTHORITY_TITLE_INVALID');
  }
  const allowedRoles = RIDE_LEGAL_APPROVAL_ALLOWED_ISSUER_ROLES[domain] ?? [];
  if (!role || !allowedRoles.includes(role)) {
    add(`APPROVAL_AUTHORITY_ROLE_INVALID:${domain}`);
  }
  if (email && (email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    add('APPROVAL_AUTHORITY_EMAIL_INVALID');
  }
  return {
    organisation,
    name,
    title,
    role,
    ...(email ? { email } : {}),
  };
}

function domainGate(
  domain: RideLegalApprovalDomain,
  gateInput: Record<string, unknown>,
  env: NodeJS.ProcessEnv,
  now: Date,
): RideSecurityGateEvaluation {
  const policy = resolveRidesSecurityLegalPolicy(env);
  switch (domain) {
    case 'dpdp_pii':
      return evaluateRideDpdpPiiReviewGate(gateInput as RideDpdpPiiReviewInput);
    case 'consent_terms':
      return evaluateRideConsentTermsGate(gateInput as RideConsentTermsInput, policy, now);
    case 'dpia_location':
      return evaluateRideDpiaLocationGate(gateInput as RideDpiaLocationInput, policy);
    case 'insurance_declared_value':
      return evaluateRideInsuranceDeclaredValueGate(
        gateInput as RideInsuranceDeclaredValueInput,
        policy,
        now,
      );
    case 'state_avs_aggregator':
      return evaluateRideStateAvsAggregatorGate(
        gateInput as RideStateAvsAggregatorInput,
        policy,
      );
    default:
      throw new Error(`Unsupported legal approval domain: ${String(domain)}`);
  }
}

export function validateRideLegalApprovalEntry(
  domainInput: unknown,
  entryInput: unknown,
  options: RideLegalApprovalValidationOptions = {},
): RideLegalApprovalEntryValidationResult {
  const now =
    options.now instanceof Date && Number.isFinite(options.now.getTime())
      ? options.now
      : new Date();
  const env = options.env ?? {};
  const blockers: string[] = [];
  const add = (code: string) => {
    if (code && !blockers.includes(code)) blockers.push(code);
  };
  const contextDomain = clean(domainInput).toLowerCase();
  if (!isDomain(contextDomain)) {
    add('APPROVAL_DOMAIN_INVALID');
    return { ok: false, blockers };
  }
  const domain = contextDomain as RideLegalApprovalDomain;
  if (!isPlainObject(entryInput)) {
    add('APPROVAL_ENTRY_INVALID');
    return { ok: false, blockers, domain };
  }
  const entry = entryInput;
  const entryDomain = clean(entry.domain).toLowerCase();
  if (entryDomain && entryDomain !== domain) add('APPROVAL_DOMAIN_MISMATCH');
  const statusRaw = clean(entry.status).toLowerCase();
  if (!(RIDE_LEGAL_APPROVAL_ALLOWED_STATUSES as readonly string[]).includes(statusRaw)) {
    add('APPROVAL_STATUS_INVALID');
  }
  const status = statusRaw as RideLegalApprovalStatus;

  const approvalCheck = classifyRideEvidenceRef(entry.approvalRef);
  if (!approvalCheck.present) add('APPROVAL_REF_MISSING');
  else if (!approvalCheck.valid) add(`APPROVAL_REF_INVALID:${approvalCheck.reason ?? 'INVALID'}`);
  const approvalRef = approvalCheck.valid ? approvalCheck.value ?? '' : '';

  const authority = validateAuthority(entry.authority, domain, add);

  const issuedAt = parseDate(entry.issuedAt);
  if (!issuedAt) add('APPROVAL_ISSUED_AT_INVALID');
  else if (!isNotFuture(issuedAt, now)) add('APPROVAL_ISSUED_AT_FUTURE');
  let expiresAt: Date | null = null;
  if (entry.expiresAt !== undefined && entry.expiresAt !== null && clean(entry.expiresAt) !== '') {
    expiresAt = parseDate(entry.expiresAt);
    if (!expiresAt) add('APPROVAL_EXPIRES_AT_INVALID');
    else if (issuedAt && expiresAt.getTime() <= issuedAt.getTime()) {
      add('APPROVAL_EXPIRES_BEFORE_ISSUED');
    } else if (expiresAt.getTime() <= now.getTime()) {
      add('APPROVAL_EXPIRED');
    }
  }
  const maxAgeDays =
    Number.isFinite(Number(options.maxAgeDays)) && Number(options.maxAgeDays) > 0
      ? Math.trunc(Number(options.maxAgeDays))
      : RIDE_LEGAL_APPROVAL_MAX_AGE_DAYS;
  if (issuedAt && !expiresAt) {
    const ageDays = Math.floor((now.getTime() - issuedAt.getTime()) / 86_400_000);
    if (ageDays > maxAgeDays) add('APPROVAL_STALE');
  }

  let conditions: string[] = [];
  if (entry.conditions !== undefined && entry.conditions !== null) {
    if (!Array.isArray(entry.conditions)) {
      add('APPROVAL_CONDITIONS_INVALID');
    } else {
      if (entry.conditions.length > 10) add('APPROVAL_CONDITIONS_TOO_MANY');
      entry.conditions.forEach((condition, index) => {
        const text = clean(condition);
        if (text.length < 3 || text.length > 240 || isPlaceholder(text) || /[\r\n]/.test(text)) {
          add(`APPROVAL_CONDITION_INVALID:${index}`);
        } else {
          conditions.push(text);
        }
      });
    }
  }
  if (status === 'approved_with_conditions' && conditions.length === 0) {
    add('APPROVAL_CONDITIONS_REQUIRED');
  }

  const evidenceRefs: string[] = [];
  if (!Array.isArray(entry.evidenceRefs) || entry.evidenceRefs.length === 0) {
    add('APPROVAL_EVIDENCE_REFS_REQUIRED');
  } else {
    if (entry.evidenceRefs.length > RIDE_LEGAL_APPROVAL_MAX_EVIDENCE_REFS) {
      add('APPROVAL_EVIDENCE_REFS_TOO_MANY');
    }
    entry.evidenceRefs.forEach((rawRef, index) => {
      const check = classifyRideEvidenceRef(rawRef);
      if (!check.valid || !check.value) {
        add(`APPROVAL_EVIDENCE_REF_INVALID:${index}:${check.reason ?? 'INVALID'}`);
      } else if (evidenceRefs.includes(check.value)) {
        add(`APPROVAL_EVIDENCE_REF_DUPLICATE:${index}`);
      } else {
        evidenceRefs.push(check.value);
      }
    });
    if (approvalRef && !evidenceRefs.includes(approvalRef)) {
      add('APPROVAL_REF_NOT_IN_EVIDENCE_REFS');
    }
  }

  let gateInputNormalized: Record<string, unknown> = {};
  let gate: RideSecurityGateEvaluation | undefined;
  if (!isPlainObject(entry.gateInput)) {
    add('APPROVAL_GATE_INPUT_INVALID');
  } else {
    gateInputNormalized = { ...entry.gateInput };
    if (domain === 'state_avs_aggregator') {
      if (!clean(gateInputNormalized.zoneId)) add('APPROVAL_STATE_ZONE_REQUIRED');
      const stateCode = clean(gateInputNormalized.stateCode).toUpperCase();
      if (!stateCode) add('APPROVAL_STATE_CODE_REQUIRED');
      if (options.stateCode && stateCode && stateCode !== clean(options.stateCode).toUpperCase()) {
        add('APPROVAL_STATE_MISMATCH');
      }
      if (options.zoneId && clean(gateInputNormalized.zoneId) && clean(gateInputNormalized.zoneId) !== clean(options.zoneId)) {
        add('APPROVAL_ZONE_MISMATCH');
      }
      if (stateCode) gateInputNormalized.stateCode = stateCode;
      if (clean(gateInputNormalized.vehicleClass)) {
        gateInputNormalized.vehicleClass = clean(gateInputNormalized.vehicleClass).toUpperCase();
      }
    }
    gate = domainGate(domain, gateInputNormalized, env, now);
    for (const blocker of gate.blockers) add(`GATE_${domain}:${blocker}`);
  }

  const unique = [...new Set(blockers)];
  const normalized: RideLegalApprovalEntry | undefined =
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

export function validateRidesLegalApprovalRegistry(
  registryInput: unknown,
  options: RideLegalApprovalValidationOptions & {
    requireAll?: boolean;
    expectedCompanyId?: string;
    expectedZoneId?: string;
    expectedStateCode?: string;
  } = {},
): RideLegalApprovalRegistryValidationResult {
  const now =
    options.now instanceof Date && Number.isFinite(options.now.getTime())
      ? options.now
      : new Date();
  const env = options.env ?? {};
  const blockers: string[] = [];
  const add = (code: string) => {
    if (code && !blockers.includes(code)) blockers.push(code);
  };
  const registryHash = computeRidesLegalApprovalRegistryHash(registryInput);
  const emptyDomains: RideLegalApprovalRegistryValidationResult['domains'] = [];
  if (!isPlainObject(registryInput)) {
    add('APPROVAL_REGISTRY_INVALID');
    return {
      ok: false,
      blockers,
      registryHash,
      missingDomains: [...RIDE_LEGAL_APPROVAL_DOMAINS],
      presentDomains: [],
      domains: emptyDomains,
    };
  }
  const registry = registryInput;
  const schemaVersion = clean(registry.schemaVersion);
  if (schemaVersion !== RIDE_LEGAL_APPROVAL_REGISTRY_SCHEMA_VERSION) {
    add('APPROVAL_REGISTRY_SCHEMA_UNSUPPORTED');
  }
  const companyId = clean(registry.companyId);
  const zoneId = clean(registry.zoneId);
  const stateCode = clean(registry.stateCode).toUpperCase();
  if (!companyId || companyId.length > 120) add('APPROVAL_REGISTRY_COMPANY_INVALID');
  if (!zoneId || zoneId.length > 120) add('APPROVAL_REGISTRY_ZONE_INVALID');
  if (!/^[A-Z]{2,3}(?:-[A-Z0-9]{1,4})?$/.test(stateCode)) add('APPROVAL_REGISTRY_STATE_INVALID');
  if (options.expectedCompanyId && companyId && companyId !== clean(options.expectedCompanyId)) {
    add('APPROVAL_REGISTRY_COMPANY_MISMATCH');
  }
  if (options.expectedZoneId && zoneId && zoneId !== clean(options.expectedZoneId)) {
    add('APPROVAL_REGISTRY_ZONE_MISMATCH');
  }
  if (options.expectedStateCode && stateCode && stateCode !== clean(options.expectedStateCode).toUpperCase()) {
    add('APPROVAL_REGISTRY_STATE_MISMATCH');
  }
  const approvals = isPlainObject(registry.approvals) ? registry.approvals : {};
  if (!isPlainObject(registry.approvals)) add('APPROVAL_REGISTRY_APPROVALS_INVALID');
  for (const key of Object.keys(approvals)) {
    if (!isDomain(key)) add(`APPROVAL_DOMAIN_UNKNOWN:${key}`);
  }

  const requireAll = options.requireAll !== false;
  const presentDomains: RideLegalApprovalDomain[] = [];
  const missingDomains: RideLegalApprovalDomain[] = [];
  const domains: RideLegalApprovalRegistryValidationResult['domains'] = [];
  const normalizedApprovals: Partial<Record<RideLegalApprovalDomain, RideLegalApprovalEntry>> = {};
  for (const domain of RIDE_LEGAL_APPROVAL_DOMAINS) {
    const rawEntry = approvals[domain];
    if (rawEntry === undefined || rawEntry === null) {
      missingDomains.push(domain);
      if (requireAll) add(`APPROVAL_MISSING:${domain}`);
      continue;
    }
    presentDomains.push(domain);
    const result = validateRideLegalApprovalEntry(domain, rawEntry, {
      now,
      env,
      companyId,
      zoneId,
      stateCode,
      maxAgeDays: options.maxAgeDays,
    });
    for (const blocker of result.blockers) add(blocker);
    if (result.normalized) normalizedApprovals[domain] = result.normalized;
    const rawObj = isPlainObject(rawEntry) ? rawEntry : {};
    const authority = isPlainObject(rawObj.authority) ? rawObj.authority : {};
    domains.push({
      domain,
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

  const gateOf = (domain: RideLegalApprovalDomain): Record<string, any> | undefined => {
    const normalized = normalizedApprovals[domain];
    const raw = approvals[domain];
    if (normalized) return normalized.gateInput;
    return isPlainObject(raw) && isPlainObject(raw.gateInput) ? raw.gateInput : undefined;
  };
  const compareCrossDomain = (left: unknown, right: unknown, code: string) => {
    const a = clean(left);
    const b = clean(right);
    if (a && b && a !== b) add(code);
  };
  const dpdpInput = gateOf('dpdp_pii');
  const consentInput = gateOf('consent_terms');
  const dpiaInput = gateOf('dpia_location');
  const insuranceInput = gateOf('insurance_declared_value');
  const stateInput = gateOf('state_avs_aggregator');
  compareCrossDomain(
    insuranceInput?.policyRef,
    stateInput?.insurancePolicyRef,
    'CROSS_DOMAIN_INSURANCE_POLICY_REF_MISMATCH',
  );
  compareCrossDomain(
    dpdpInput?.erasureProcessRef,
    dpiaInput?.erasureProcessRef,
    'CROSS_DOMAIN_ERASURE_PROCESS_REF_MISMATCH',
  );
  compareCrossDomain(
    dpdpInput?.breachProcessRef,
    dpiaInput?.breachNotificationProcessRef,
    'CROSS_DOMAIN_BREACH_PROCESS_REF_MISMATCH',
  );
  compareCrossDomain(
    consentInput?.publishedConsentVersion,
    dpiaInput?.consentVersion,
    'CROSS_DOMAIN_CONSENT_VERSION_MISMATCH',
  );

  const gateInput: RidesSecurityLegalGateInput = {};
  if (normalizedApprovals.dpdp_pii) {
    gateInput.dpdpPii = normalizedApprovals.dpdp_pii.gateInput as RideDpdpPiiReviewInput;
  }
  if (normalizedApprovals.consent_terms) {
    gateInput.consentTerms = normalizedApprovals.consent_terms.gateInput as RideConsentTermsInput;
  }
  if (normalizedApprovals.dpia_location) {
    gateInput.dpiaLocation = normalizedApprovals.dpia_location.gateInput as RideDpiaLocationInput;
  }
  if (normalizedApprovals.insurance_declared_value) {
    gateInput.insurance = normalizedApprovals.insurance_declared_value
      .gateInput as RideInsuranceDeclaredValueInput;
  }
  if (normalizedApprovals.state_avs_aggregator) {
    gateInput.avsAggregator = normalizedApprovals.state_avs_aggregator
      .gateInput as RideStateAvsAggregatorInput;
  }

  const unique = [...new Set(blockers)];
  const ok = unique.length === 0 && (!requireAll || missingDomains.length === 0);
  return {
    ok,
    blockers: unique,
    registryHash,
    missingDomains,
    presentDomains,
    domains,
    ...(ok ? { gateInput } : {}),
  };
}

export function buildRidesLegalApprovalPacket(input: {
  companyId?: unknown;
  zoneId?: unknown;
  stateCode?: unknown;
  now?: Date;
}): { ok: boolean; blockers: string[]; packet?: RideLegalApprovalPacket } {
  const now =
    input?.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const companyId = clean(input?.companyId);
  const zoneId = clean(input?.zoneId);
  const stateCode = clean(input?.stateCode).toUpperCase();
  const blockers: string[] = [];
  if (!companyId || isPlaceholder(companyId)) blockers.push('PACKET_COMPANY_ID_INVALID');
  if (!zoneId || isPlaceholder(zoneId)) blockers.push('PACKET_ZONE_ID_INVALID');
  if (!/^[A-Z]{2,3}(?:-[A-Z0-9]{1,4})?$/.test(stateCode)) blockers.push('PACKET_STATE_CODE_INVALID');
  if (blockers.length) return { ok: false, blockers };
  const approvals: Record<string, Record<string, unknown>> = {};
  for (const domain of RIDE_LEGAL_APPROVAL_DOMAINS) {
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
  const packet: RideLegalApprovalPacket = {
    gate: 'RIDES-LEGAL-APPROVALS-PACKET',
    generatedAt: now.toISOString(),
    companyId,
    zoneId,
    stateCode,
    requiredDomains: [...RIDE_LEGAL_APPROVAL_DOMAINS],
    allowedStatuses: [...RIDE_LEGAL_APPROVAL_ALLOWED_STATUSES],
    checklists: RIDE_LEGAL_APPROVAL_DOMAINS.map((domain) => {
      const checklist = RIDE_LEGAL_APPROVAL_DOMAIN_CHECKLISTS[domain];
      return {
        ...checklist,
        requiredEvidence: [...checklist.requiredEvidence],
        notes: [...checklist.notes],
      };
    }),
    template: {
      schemaVersion: RIDE_LEGAL_APPROVAL_REGISTRY_SCHEMA_VERSION,
      companyId,
      zoneId,
      stateCode,
      approvals,
    },
    disclosure:
      'Approval packet/checklist only. Blank template entries are not approvals; real external legal/DPO/insurer/state evidence references and issuer metadata must be supplied by authorized humans and captured with confirmation. Actual external approvals remain OPEN until then.',
  };
  return { ok: true, blockers: [], packet };
}
