import { createHash } from 'node:crypto';
import {
  classifyRideEvidenceRef,
  evaluateRidePenTestGate,
  resolveRidesSecurityLegalPolicy,
  type RidePenTestInput,
  type RideSecretsGateInput,
  type RideSecurityGateEvaluation,
} from './rides-security-legal-gate.rules';
import { resolveRideHardeningPolicy } from '../hardening/rides-hardening.rules';

/**
 * Controlled security & operations evidence registry (pure rules).
 *
 * Captures REAL external/operations evidence references and attestation
 * metadata for the security/ops launch gates: independent penetration test,
 * production secret-manager/rotation, production WAF/edge/APM/monitoring,
 * on-call rota/paging, and deployed staging/production verification
 * (E2E/24h soak/backup+restore/RTO/RPO/rollback/fault injection/support staffing).
 *
 * Validates evidence refs with the existing Phase 8.7 classifier and maps
 * pen-test/secret evidence into the existing security/legal gate input.
 * Never fabricates tests, credentials, dashboards, paging, drills or approvals.
 */

export const RIDE_SECURITY_OPS_EVIDENCE_SCHEMA_VERSION = 'rides-security-ops-evidence/v1';
export const RIDE_SECURITY_OPS_EVIDENCE_DOMAINS = [
  'pen_test',
  'secrets_management',
  'production_edge_monitoring',
  'oncall_rota',
  'deployed_verification',
] as const;
export type RideSecurityOpsEvidenceDomain = (typeof RIDE_SECURITY_OPS_EVIDENCE_DOMAINS)[number];
export const RIDE_SECURITY_OPS_EVIDENCE_STATUSES = [
  'verified',
  'verified_with_conditions',
] as const;
export type RideSecurityOpsEvidenceStatus =
  (typeof RIDE_SECURITY_OPS_EVIDENCE_STATUSES)[number];
export const RIDE_SECURITY_OPS_EVIDENCE_MAX_AGE_DAYS: Record<
  RideSecurityOpsEvidenceDomain,
  number
> = {
  pen_test: 365,
  secrets_management: 90,
  production_edge_monitoring: 180,
  oncall_rota: 90,
  deployed_verification: 180,
};
export const RIDE_SECURITY_OPS_EVIDENCE_MAX_REFS = 12;
export const RIDE_SECURITY_OPS_EVIDENCE_PLACEHOLDER_RE =
  /^(?:pending|tbd|todo|test|testing|placeholder|change[-_ ]?me|n\/?a|none|unsigned|sample|example|dummy|fake|mock|unknown)$/i;

export const RIDE_SECURITY_OPS_EVIDENCE_ALLOWED_ATTESTOR_ROLES: Record<
  RideSecurityOpsEvidenceDomain,
  readonly string[]
> = {
  pen_test: ['pen_test_vendor', 'security_lead', 'external_security_advisor'],
  secrets_management: ['security_lead', 'devops_lead', 'platform_lead'],
  production_edge_monitoring: ['security_lead', 'devops_lead', 'platform_lead', 'sre_lead'],
  oncall_rota: ['ops_lead', 'support_lead', 'sre_lead', 'incident_commander'],
  deployed_verification: ['ops_lead', 'qa_lead', 'release_manager', 'sre_lead'],
};

export interface RideSecurityOpsEvidenceChecklist {
  domain: RideSecurityOpsEvidenceDomain;
  title: string;
  owner: string;
  requiredEvidence: string[];
  notes: string[];
}

export const RIDE_SECURITY_OPS_EVIDENCE_CHECKLISTS: Record<
  RideSecurityOpsEvidenceDomain,
  RideSecurityOpsEvidenceChecklist
> = {
  pen_test: {
    domain: 'pen_test',
    title: 'Independent rides penetration test and remediation closure',
    owner: 'Security / External Pen-Test Vendor',
    requiredEvidence: [
      'Real independent pen-test report reference and completion date within policy max age',
      'Scope covering auth, payments, webhooks, tracking, realtime, admin',
      'Open findings counts; critical/high must be zero, residual medium/low needs risk acceptance ref',
      'Optional retest completion date not before report',
    ],
    notes: [
      'Validated by the existing Phase 8.7 evaluateRidePenTestGate rule and exported to security gate input.',
    ],
  },
  secrets_management: {
    domain: 'secrets_management',
    title: 'Production secret manager, rotation policy and production secret hygiene',
    owner: 'Security / DevOps',
    requiredEvidence: [
      'Real secret manager reference and rotation policy reference',
      'Last rotation timestamp within policy max age and not future',
      'Production secret groups/scans are evaluated separately by scripts/rides-security-legal-gate.js (never stored in registry)',
    ],
    notes: [
      'Registry validates evidence refs/rotation only; the security gate CLI still checks actual deployment secret env groups, placeholders/test gateway keys and source scans.',
    ],
  },
  production_edge_monitoring: {
    domain: 'production_edge_monitoring',
    title: 'Production WAF/edge rate limits, shared throttler store, dashboards/APM and alert routing',
    owner: 'Security / Platform / DevOps',
    requiredEvidence: [
      'WAF config and edge rate-limit config references',
      'Shared throttler store reference and observability dashboard/APM alert-route references',
      'Incident runbook publication reference and explicit evidence booleans',
    ],
    notes: ['Actual deployed config/monitoring evidence must come from the deployment platform.'],
  },
  oncall_rota: {
    domain: 'oncall_rota',
    title: 'Staffed on-call rota, paging provider integration, paging test and escalation policy',
    owner: 'Ops / Support / SRE',
    requiredEvidence: [
      'Primary, secondary and incident-commander rota references',
      'Paging provider reference and passing paging-test reference/timestamp within 90 days',
      'Acknowledgement target 1-60 min and escalation >= ack target <=120 min',
      'Staffed coverage and escalation policy acknowledgement booleans true',
    ],
    notes: ['No names/phone numbers required; refs only, no contacts fabricated.'],
  },
  deployed_verification: {
    domain: 'deployed_verification',
    title: 'Deployed staging/production E2E, 24h target-peak soak, backup/restore+PITR, rollback and fault injection',
    owner: 'Ops / QA / Release / SRE',
    requiredEvidence: [
      'Deployed E2E, load/soak, backup/restore, PITR, rollback drill and fault-injection evidence refs',
      'Soak duration >= hardening policy target (default 86400s / 24h) and target-peak verified',
      'Measured RTO/RPO within hardening policy targets (default 3600s / 300s)',
      'Deployed E2E/backup/PITR/rollback/fault injection/support staffing booleans true',
    ],
    notes: ['Local quick drills/harnesses do not satisfy this evidence by themselves.'],
  },
};

export interface RideSecurityOpsAttestor {
  organisation: string;
  name: string;
  title: string;
  role: string;
  email?: string;
}

export interface RideSecurityOpsEvidenceEntry {
  domain: RideSecurityOpsEvidenceDomain;
  status: RideSecurityOpsEvidenceStatus;
  evidenceRef: string;
  attestedBy: RideSecurityOpsAttestor;
  verifiedAt: string;
  expiresAt?: string;
  conditions: string[];
  evidenceRefs: string[];
  gateInput: Record<string, unknown>;
}

export interface RideSecurityOpsEvidenceRegistry {
  schemaVersion: string;
  companyId: string;
  zoneId: string;
  environment: string;
  evidence: Partial<Record<RideSecurityOpsEvidenceDomain, RideSecurityOpsEvidenceEntry>>;
  updatedAt?: string;
}

export interface RideSecurityOpsEvidenceValidationOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  companyId?: string;
  zoneId?: string;
  environment?: string;
  maxAgeDays?: number;
}

export interface RideSecurityOpsEntryValidationResult {
  ok: boolean;
  blockers: string[];
  domain?: RideSecurityOpsEvidenceDomain;
  normalized?: RideSecurityOpsEvidenceEntry;
  gate?: RideSecurityGateEvaluation;
}

export interface RideSecurityOpsRegistryValidationResult {
  ok: boolean;
  blockers: string[];
  registryHash: string;
  missingDomains: RideSecurityOpsEvidenceDomain[];
  presentDomains: RideSecurityOpsEvidenceDomain[];
  domains: Array<{
    domain: RideSecurityOpsEvidenceDomain;
    ok: boolean;
    status: string | null;
    evidenceRef: string | null;
    attestorRole: string | null;
    attestorOrganisation: string | null;
    verifiedAt: string | null;
    expiresAt: string | null;
    gateStatus: string | null;
    gateBlockers: string[];
    blockers: string[];
  }>;
  gateInput?: {
    penTest?: RidePenTestInput;
    secrets?: RideSecretsGateInput;
  };
}

export interface RideSecurityOpsEvidencePacket {
  gate: 'RIDES-SECURITY-OPS-EVIDENCE-PACKET';
  generatedAt: string;
  companyId: string;
  zoneId: string;
  environment: string;
  requiredDomains: RideSecurityOpsEvidenceDomain[];
  allowedStatuses: RideSecurityOpsEvidenceStatus[];
  checklists: RideSecurityOpsEvidenceChecklist[];
  template: {
    schemaVersion: string;
    companyId: string;
    zoneId: string;
    environment: string;
    evidence: Record<string, Record<string, unknown>>;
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
  return !text || RIDE_SECURITY_OPS_EVIDENCE_PLACEHOLDER_RE.test(text);
}

function parseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function isNotFuture(date: Date, now: Date, toleranceMs = 5 * 60 * 1000): boolean {
  return date.getTime() <= now.getTime() + toleranceMs;
}

function isDomain(value: unknown): value is RideSecurityOpsEvidenceDomain {
  return (RIDE_SECURITY_OPS_EVIDENCE_DOMAINS as readonly string[]).includes(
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

export function computeRideSecurityOpsEvidenceRegistryHash(input: unknown): string {
  const src = isPlainObject(input) ? input : {};
  const core = {
    schemaVersion: clean(src.schemaVersion),
    companyId: clean(src.companyId),
    zoneId: clean(src.zoneId),
    environment: clean(src.environment).toLowerCase(),
    evidence: isPlainObject(src.evidence) ? src.evidence : {},
  };
  return createHash('sha256').update(stableJson(core)).digest('hex');
}

function buildLocalGate(
  id: string,
  title: string,
  owner: string,
  missingEvidence: string[],
  policyFailures: string[],
  evidenceRefs: string[],
  details: Record<string, unknown>,
): RideSecurityGateEvaluation {
  const missing = [...new Set(missingEvidence)];
  const failures = [...new Set(policyFailures)];
  const blockers = [...new Set([...failures, ...missing])];
  const status = failures.length ? 'fail' : missing.length ? 'open' : 'pass';
  return {
    id,
    title,
    owner,
    requiresExternalSignoff: true,
    status,
    blockers,
    missingEvidence: missing,
    policyFailures: failures,
    evidenceRefs: [...new Set(evidenceRefs.filter(Boolean))],
    details,
  };
}

function requireRef(
  value: unknown,
  label: string,
  missing: string[],
  failures: string[],
  refs: string[],
): string | undefined {
  const check = classifyRideEvidenceRef(value);
  if (!check.present) {
    missing.push(`${label}_MISSING`);
    return undefined;
  }
  if (!check.valid) {
    failures.push(`${label}_INVALID:${check.reason ?? 'INVALID'}`);
    return undefined;
  }
  if (check.value) refs.push(check.value);
  return check.value;
}

function validateAttestor(
  raw: unknown,
  domain: RideSecurityOpsEvidenceDomain,
  add: (code: string) => void,
): RideSecurityOpsAttestor {
  if (!isPlainObject(raw)) {
    add('OPS_ATTESTOR_REQUIRED');
    return { organisation: '', name: '', title: '', role: '' };
  }
  const organisation = clean(raw.organisation ?? raw.organization);
  const name = clean(raw.name);
  const title = clean(raw.title);
  const role = clean(raw.role).toLowerCase();
  const email = raw.email === undefined || raw.email === null ? '' : clean(raw.email);
  if (organisation.length < 2 || organisation.length > 160 || isPlaceholder(organisation)) {
    add('OPS_ATTESTOR_ORGANISATION_INVALID');
  }
  if (name.length < 2 || name.length > 120 || isPlaceholder(name)) {
    add('OPS_ATTESTOR_NAME_INVALID');
  }
  if (title.length < 2 || title.length > 120 || isPlaceholder(title)) {
    add('OPS_ATTESTOR_TITLE_INVALID');
  }
  const allowed = RIDE_SECURITY_OPS_EVIDENCE_ALLOWED_ATTESTOR_ROLES[domain] ?? [];
  if (!role || !allowed.includes(role)) {
    add(`OPS_ATTESTOR_ROLE_INVALID:${domain}`);
  }
  if (email && (email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    add('OPS_ATTESTOR_EMAIL_INVALID');
  }
  return { organisation, name, title, role, ...(email ? { email } : {}) };
}

function validateDomainGate(
  domain: RideSecurityOpsEvidenceDomain,
  gateInput: Record<string, unknown>,
  env: NodeJS.ProcessEnv,
  now: Date,
): RideSecurityGateEvaluation {
  const policy = resolveRidesSecurityLegalPolicy(env);
  if (domain === 'pen_test') {
    return evaluateRidePenTestGate(gateInput as RidePenTestInput, policy, now);
  }
  if (domain === 'secrets_management') {
    const missing: string[] = [];
    const failures: string[] = [];
    const refs: string[] = [];
    requireRef(gateInput.secretManagerRef, 'SECRET_MANAGER_REF', missing, failures, refs);
    requireRef(gateInput.rotationPolicyRef, 'SECRET_ROTATION_POLICY_REF', missing, failures, refs);
    const rotatedAt = parseDate(gateInput.lastRotatedAt);
    if (gateInput.lastRotatedAt === undefined || gateInput.lastRotatedAt === null || clean(gateInput.lastRotatedAt) === '') {
      missing.push('SECRET_ROTATED_AT_MISSING');
    } else if (!rotatedAt || !isNotFuture(rotatedAt, now)) {
      failures.push('SECRET_ROTATED_AT_INVALID');
    } else {
      const ageDays = Math.floor((now.getTime() - rotatedAt.getTime()) / 86_400_000);
      if (ageDays > policy.secretRotationMaxAgeDays) {
        failures.push(`SECRET_ROTATION_OVERDUE:${ageDays}>${policy.secretRotationMaxAgeDays}`);
      }
    }
    return buildLocalGate(
      'secrets_management',
      'Secret manager, rotation policy and production secret hygiene evidence',
      'Security / DevOps',
      missing,
      failures,
      refs,
      { maxRotationAgeDays: policy.secretRotationMaxAgeDays },
    );
  }
  if (domain === 'production_edge_monitoring') {
    const missing: string[] = [];
    const failures: string[] = [];
    const refs: string[] = [];
    const fields: Array<[string, string]> = [
      ['wafConfigRef', 'WAF_CONFIG_REF'],
      ['edgeRateLimitRef', 'EDGE_RATE_LIMIT_REF'],
      ['sharedThrottleStoreRef', 'SHARED_THROTTLE_STORE_REF'],
      ['observabilityDashboardRef', 'OBSERVABILITY_DASHBOARD_REF'],
      ['apmAlertRouteRef', 'APM_ALERT_ROUTE_REF'],
      ['incidentRunbookRef', 'INCIDENT_RUNBOOK_REF'],
    ];
    for (const [field, label] of fields) {
      requireRef(gateInput[field], label, missing, failures, refs);
    }
    const requiredTrue: Array<[string, string]> = [
      ['wafEnabled', 'PRODUCTION_WAF_NOT_CONFIRMED'],
      ['edgeRateLimitEnabled', 'EDGE_RATE_LIMIT_NOT_CONFIRMED'],
      ['sharedThrottleStoreEnabled', 'SHARED_THROTTLE_STORE_NOT_CONFIRMED'],
      ['dashboardsProvisioned', 'OBSERVABILITY_DASHBOARDS_NOT_CONFIRMED'],
      ['alertsRouted', 'ALERT_ROUTING_NOT_CONFIRMED'],
      ['incidentRunbookPublished', 'INCIDENT_RUNBOOK_NOT_CONFIRMED'],
    ];
    for (const [field, failure] of requiredTrue) {
      if (gateInput[field] !== true) failures.push(failure);
    }
    return buildLocalGate(
      'production_edge_monitoring',
      'Production WAF/edge rate limits, shared throttler store, dashboards/APM and alert routing evidence',
      'Security / Platform / DevOps',
      missing,
      failures,
      refs,
      {},
    );
  }
  if (domain === 'oncall_rota') {
    const missing: string[] = [];
    const failures: string[] = [];
    const refs: string[] = [];
    const fields: Array<[string, string]> = [
      ['primaryRotaRef', 'PRIMARY_ROTA_REF'],
      ['secondaryRotaRef', 'SECONDARY_ROTA_REF'],
      ['incidentCommanderRef', 'INCIDENT_COMMANDER_REF'],
      ['pagingProviderRef', 'PAGING_PROVIDER_REF'],
      ['pagingTestRef', 'PAGING_TEST_REF'],
    ];
    for (const [field, label] of fields) {
      requireRef(gateInput[field], label, missing, failures, refs);
    }
    const testAt = parseDate(gateInput.lastPagingTestAt);
    if (!testAt || !isNotFuture(testAt, now)) {
      failures.push('PAGING_TEST_TIMESTAMP_INVALID');
    } else {
      const ageDays = Math.floor((now.getTime() - testAt.getTime()) / 86_400_000);
      if (ageDays > 90) failures.push(`PAGING_TEST_STALE:${ageDays}>90`);
    }
    const ack = Number(gateInput.ackTargetMinutes);
    if (!Number.isInteger(ack) || ack < 1 || ack > 60) {
      failures.push('ACK_TARGET_MINUTES_INVALID');
    }
    const escalation = Number(gateInput.escalationMinutes);
    if (!Number.isInteger(escalation) || escalation < 1 || escalation > 120) {
      failures.push('ESCALATION_MINUTES_INVALID');
    } else if (Number.isInteger(ack) && escalation < ack) {
      failures.push('ESCALATION_BEFORE_ACK_TARGET');
    }
    if (gateInput.staffedCoverageConfirmed !== true) failures.push('ONCALL_STAFFING_NOT_CONFIRMED');
    if (gateInput.escalationPolicyAcknowledged !== true) {
      failures.push('ONCALL_ESCALATION_POLICY_NOT_ACKNOWLEDGED');
    }
    return buildLocalGate(
      'oncall_rota',
      'Staffed on-call rota, paging provider integration and escalation policy evidence',
      'Ops / Support / SRE',
      missing,
      failures,
      refs,
      { ackTargetMinutes: Number.isInteger(ack) ? ack : null, escalationMinutes: Number.isInteger(escalation) ? escalation : null },
    );
  }
  if (domain === 'deployed_verification') {
    const missing: string[] = [];
    const failures: string[] = [];
    const refs: string[] = [];
    const hardening = resolveRideHardeningPolicy(env);
    const fields: Array<[string, string]> = [
      ['deployedE2eRef', 'DEPLOYED_E2E_REF'],
      ['loadSoakRef', 'LOAD_SOAK_REF'],
      ['backupRestoreRef', 'BACKUP_RESTORE_REF'],
      ['pitrEvidenceRef', 'PITR_EVIDENCE_REF'],
      ['rollbackDrillRef', 'ROLLBACK_DRILL_REF'],
      ['faultInjectionRef', 'FAULT_INJECTION_REF'],
    ];
    for (const [field, label] of fields) {
      requireRef(gateInput[field], label, missing, failures, refs);
    }
    const soakDuration = Number(gateInput.soakDurationSec);
    if (!Number.isFinite(soakDuration) || soakDuration < 0) {
      failures.push('SOAK_DURATION_INVALID');
    } else if (soakDuration < hardening.soakTargetSec) {
      failures.push(`SOAK_DURATION_BELOW_TARGET:${Math.trunc(soakDuration)}<${hardening.soakTargetSec}`);
    }
    const rto = Number(gateInput.measuredRtoSec);
    if (!Number.isFinite(rto) || rto < 0) failures.push('RTO_INVALID');
    else if (rto > hardening.rtoTargetSec) failures.push(`RTO_EXCEEDS_TARGET:${Math.trunc(rto)}>${hardening.rtoTargetSec}`);
    const rpo = Number(gateInput.measuredRpoSec);
    if (!Number.isFinite(rpo) || rpo < 0) failures.push('RPO_INVALID');
    else if (rpo > hardening.rpoTargetSec) failures.push(`RPO_EXCEEDS_TARGET:${Math.trunc(rpo)}>${hardening.rpoTargetSec}`);
    const requiredTrue: Array<[string, string]> = [
      ['deployedE2ePassed', 'DEPLOYED_E2E_NOT_CONFIRMED'],
      ['targetPeakSoakCompleted', 'TARGET_PEAK_SOAK_NOT_CONFIRMED'],
      ['backupRestoreVerified', 'BACKUP_RESTORE_NOT_CONFIRMED'],
      ['pitrVerified', 'PITR_NOT_CONFIRMED'],
      ['rollbackRehearsed', 'ROLLBACK_NOT_REHEARSED'],
      ['faultInjectionVerified', 'FAULT_INJECTION_NOT_CONFIRMED'],
      ['supportStaffingConfirmed', 'SUPPORT_STAFFING_NOT_CONFIRMED'],
    ];
    for (const [field, failure] of requiredTrue) {
      if (gateInput[field] !== true) failures.push(failure);
    }
    return buildLocalGate(
      'deployed_verification',
      'Deployed E2E, target-peak soak, backup/restore+PITR, rollback, fault injection and support staffing evidence',
      'Ops / QA / Release / SRE',
      missing,
      failures,
      refs,
      {
        soakTargetSec: hardening.soakTargetSec,
        rtoTargetSec: hardening.rtoTargetSec,
        rpoTargetSec: hardening.rpoTargetSec,
      },
    );
  }
  throw new Error(`Unsupported security/ops evidence domain: ${String(domain)}`);
}

export function validateRideSecurityOpsEvidenceEntry(
  domainInput: unknown,
  entryInput: unknown,
  options: RideSecurityOpsEvidenceValidationOptions = {},
): RideSecurityOpsEntryValidationResult {
  const now =
    options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const env = options.env ?? {};
  const blockers: string[] = [];
  const add = (code: string) => {
    if (code && !blockers.includes(code)) blockers.push(code);
  };
  const contextDomain = clean(domainInput).toLowerCase();
  if (!isDomain(contextDomain)) {
    add('OPS_EVIDENCE_DOMAIN_INVALID');
    return { ok: false, blockers };
  }
  const domain = contextDomain as RideSecurityOpsEvidenceDomain;
  if (!isPlainObject(entryInput)) {
    add('OPS_EVIDENCE_ENTRY_INVALID');
    return { ok: false, blockers, domain };
  }
  const entry = entryInput;
  const entryDomain = clean(entry.domain).toLowerCase();
  if (entryDomain && entryDomain !== domain) add('OPS_EVIDENCE_DOMAIN_MISMATCH');
  const statusRaw = clean(entry.status).toLowerCase();
  if (!(RIDE_SECURITY_OPS_EVIDENCE_STATUSES as readonly string[]).includes(statusRaw)) {
    add('OPS_EVIDENCE_STATUS_INVALID');
  }
  const status = statusRaw as RideSecurityOpsEvidenceStatus;

  const primaryCheck = classifyRideEvidenceRef(entry.evidenceRef);
  if (!primaryCheck.present) add('OPS_EVIDENCE_REF_MISSING');
  else if (!primaryCheck.valid) add(`OPS_EVIDENCE_REF_INVALID:${primaryCheck.reason ?? 'INVALID'}`);
  const evidenceRef = primaryCheck.valid ? primaryCheck.value ?? '' : '';

  const attestedBy = validateAttestor(entry.attestedBy, domain, add);

  const verifiedAt = parseDate(entry.verifiedAt);
  if (!verifiedAt) add('OPS_EVIDENCE_VERIFIED_AT_INVALID');
  else if (!isNotFuture(verifiedAt, now)) add('OPS_EVIDENCE_VERIFIED_AT_FUTURE');
  let expiresAt: Date | null = null;
  if (entry.expiresAt !== undefined && entry.expiresAt !== null && clean(entry.expiresAt) !== '') {
    expiresAt = parseDate(entry.expiresAt);
    if (!expiresAt) add('OPS_EVIDENCE_EXPIRES_AT_INVALID');
    else if (verifiedAt && expiresAt.getTime() <= verifiedAt.getTime()) {
      add('OPS_EVIDENCE_EXPIRES_BEFORE_VERIFIED');
    } else if (expiresAt.getTime() <= now.getTime()) {
      add('OPS_EVIDENCE_EXPIRED');
    }
  }
  const maxAgeDays =
    Number.isFinite(Number(options.maxAgeDays)) && Number(options.maxAgeDays) > 0
      ? Math.trunc(Number(options.maxAgeDays))
      : RIDE_SECURITY_OPS_EVIDENCE_MAX_AGE_DAYS[domain];
  if (verifiedAt && !expiresAt) {
    const ageDays = Math.floor((now.getTime() - verifiedAt.getTime()) / 86_400_000);
    if (ageDays > maxAgeDays) add('OPS_EVIDENCE_STALE');
  }

  let conditions: string[] = [];
  if (entry.conditions !== undefined && entry.conditions !== null) {
    if (!Array.isArray(entry.conditions)) add('OPS_EVIDENCE_CONDITIONS_INVALID');
    else {
      if (entry.conditions.length > 10) add('OPS_EVIDENCE_CONDITIONS_TOO_MANY');
      entry.conditions.forEach((condition, index) => {
        const text = clean(condition);
        if (text.length < 3 || text.length > 240 || isPlaceholder(text) || /[\r\n]/.test(text)) {
          add(`OPS_EVIDENCE_CONDITION_INVALID:${index}`);
        } else conditions.push(text);
      });
    }
  }
  if (status === 'verified_with_conditions' && conditions.length === 0) {
    add('OPS_EVIDENCE_CONDITIONS_REQUIRED');
  }

  const evidenceRefs: string[] = [];
  if (!Array.isArray(entry.evidenceRefs) || entry.evidenceRefs.length === 0) {
    add('OPS_EVIDENCE_REFS_REQUIRED');
  } else {
    if (entry.evidenceRefs.length > RIDE_SECURITY_OPS_EVIDENCE_MAX_REFS) {
      add('OPS_EVIDENCE_REFS_TOO_MANY');
    }
    entry.evidenceRefs.forEach((rawRef, index) => {
      const check = classifyRideEvidenceRef(rawRef);
      if (!check.valid || !check.value) {
        add(`OPS_EVIDENCE_REFS_INVALID:${index}:${check.reason ?? 'INVALID'}`);
      } else if (evidenceRefs.includes(check.value)) {
        add(`OPS_EVIDENCE_REF_DUPLICATE:${index}`);
      } else evidenceRefs.push(check.value);
    });
    if (evidenceRef && !evidenceRefs.includes(evidenceRef)) {
      add('OPS_PRIMARY_REF_NOT_IN_EVIDENCE_REFS');
    }
  }

  let gateInputNormalized: Record<string, unknown> = {};
  let gate: RideSecurityGateEvaluation | undefined;
  if (!isPlainObject(entry.gateInput)) {
    add('OPS_EVIDENCE_GATE_INPUT_INVALID');
  } else {
    gateInputNormalized = { ...entry.gateInput };
    gate = validateDomainGate(domain, gateInputNormalized, env, now);
    for (const blocker of gate.blockers) add(`GATE_${domain}:${blocker}`);
  }
  const unique = [...new Set(blockers)];
  const normalized: RideSecurityOpsEvidenceEntry | undefined =
    unique.length === 0
      ? {
          domain,
          status,
          evidenceRef,
          attestedBy,
          verifiedAt: verifiedAt!.toISOString(),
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

export function validateRideSecurityOpsEvidenceRegistry(
  registryInput: unknown,
  options: RideSecurityOpsEvidenceValidationOptions & {
    requireAll?: boolean;
    expectedCompanyId?: string;
    expectedZoneId?: string;
    expectedEnvironment?: string;
  } = {},
): RideSecurityOpsRegistryValidationResult {
  const now =
    options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const env = options.env ?? {};
  const blockers: string[] = [];
  const add = (code: string) => {
    if (code && !blockers.includes(code)) blockers.push(code);
  };
  const registryHash = computeRideSecurityOpsEvidenceRegistryHash(registryInput);
  if (!isPlainObject(registryInput)) {
    add('OPS_EVIDENCE_REGISTRY_INVALID');
    return {
      ok: false,
      blockers,
      registryHash,
      missingDomains: [...RIDE_SECURITY_OPS_EVIDENCE_DOMAINS],
      presentDomains: [],
      domains: [],
    };
  }
  const registry = registryInput;
  if (clean(registry.schemaVersion) !== RIDE_SECURITY_OPS_EVIDENCE_SCHEMA_VERSION) {
    add('OPS_EVIDENCE_REGISTRY_SCHEMA_UNSUPPORTED');
  }
  const companyId = clean(registry.companyId);
  const zoneId = clean(registry.zoneId);
  const environment = clean(registry.environment).toLowerCase();
  if (!companyId || companyId.length > 120) add('OPS_EVIDENCE_REGISTRY_COMPANY_INVALID');
  if (!zoneId || zoneId.length > 120) add('OPS_EVIDENCE_REGISTRY_ZONE_INVALID');
  if (!['staging', 'production'].includes(environment)) {
    add('OPS_EVIDENCE_REGISTRY_ENVIRONMENT_INVALID');
  }
  if (options.expectedCompanyId && companyId && companyId !== clean(options.expectedCompanyId)) {
    add('OPS_EVIDENCE_REGISTRY_COMPANY_MISMATCH');
  }
  if (options.expectedZoneId && zoneId && zoneId !== clean(options.expectedZoneId)) {
    add('OPS_EVIDENCE_REGISTRY_ZONE_MISMATCH');
  }
  if (options.expectedEnvironment && environment && environment !== clean(options.expectedEnvironment).toLowerCase()) {
    add('OPS_EVIDENCE_REGISTRY_ENVIRONMENT_MISMATCH');
  }
  const evidence = isPlainObject(registry.evidence) ? registry.evidence : {};
  if (!isPlainObject(registry.evidence)) add('OPS_EVIDENCE_REGISTRY_EVIDENCE_INVALID');
  for (const key of Object.keys(evidence)) {
    if (!isDomain(key)) add(`OPS_EVIDENCE_DOMAIN_UNKNOWN:${key}`);
  }
  const requireAll = options.requireAll !== false;
  const presentDomains: RideSecurityOpsEvidenceDomain[] = [];
  const missingDomains: RideSecurityOpsEvidenceDomain[] = [];
  const domains: RideSecurityOpsRegistryValidationResult['domains'] = [];
  const normalizedEvidence: Partial<Record<RideSecurityOpsEvidenceDomain, RideSecurityOpsEvidenceEntry>> = {};
  for (const domain of RIDE_SECURITY_OPS_EVIDENCE_DOMAINS) {
    const rawEntry = evidence[domain];
    if (rawEntry === undefined || rawEntry === null) {
      missingDomains.push(domain);
      if (requireAll) add(`OPS_EVIDENCE_MISSING:${domain}`);
      continue;
    }
    presentDomains.push(domain);
    const result = validateRideSecurityOpsEvidenceEntry(domain, rawEntry, {
      now,
      env,
      companyId,
      zoneId,
      environment,
      maxAgeDays: options.maxAgeDays,
    });
    for (const blocker of result.blockers) add(blocker);
    if (result.normalized) normalizedEvidence[domain] = result.normalized;
    const rawObj = isPlainObject(rawEntry) ? rawEntry : {};
    const attestor = isPlainObject(rawObj.attestedBy) ? rawObj.attestedBy : {};
    domains.push({
      domain,
      ok: result.ok,
      status: clean(rawObj.status).toLowerCase() || null,
      evidenceRef: clean(rawObj.evidenceRef) || null,
      attestorRole: clean(attestor.role).toLowerCase() || null,
      attestorOrganisation: clean(attestor.organisation ?? attestor.organization) || null,
      verifiedAt: result.normalized?.verifiedAt ?? (parseDate(rawObj.verifiedAt)?.toISOString() ?? null),
      expiresAt: result.normalized?.expiresAt ?? (parseDate(rawObj.expiresAt)?.toISOString() ?? null),
      gateStatus: result.gate?.status ?? null,
      gateBlockers: result.gate?.blockers ?? [],
      blockers: result.blockers,
    });
  }
  const gateInput: { penTest?: RidePenTestInput; secrets?: RideSecretsGateInput } = {};
  if (normalizedEvidence.pen_test) {
    gateInput.penTest = normalizedEvidence.pen_test.gateInput as RidePenTestInput;
  }
  if (normalizedEvidence.secrets_management) {
    gateInput.secrets = normalizedEvidence.secrets_management.gateInput as RideSecretsGateInput;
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

export function buildRideSecurityOpsEvidencePacket(input: {
  companyId?: unknown;
  zoneId?: unknown;
  environment?: unknown;
  now?: Date;
}): { ok: boolean; blockers: string[]; packet?: RideSecurityOpsEvidencePacket } {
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
  const evidence: Record<string, Record<string, unknown>> = {};
  for (const domain of RIDE_SECURITY_OPS_EVIDENCE_DOMAINS) {
    evidence[domain] = {
      domain,
      status: '',
      evidenceRef: '',
      attestedBy: { organisation: '', name: '', title: '', role: '' },
      verifiedAt: '',
      expiresAt: '',
      conditions: [],
      evidenceRefs: [],
      gateInput: {},
    };
  }
  const packet: RideSecurityOpsEvidencePacket = {
    gate: 'RIDES-SECURITY-OPS-EVIDENCE-PACKET',
    generatedAt: now.toISOString(),
    companyId,
    zoneId,
    environment,
    requiredDomains: [...RIDE_SECURITY_OPS_EVIDENCE_DOMAINS],
    allowedStatuses: [...RIDE_SECURITY_OPS_EVIDENCE_STATUSES],
    checklists: RIDE_SECURITY_OPS_EVIDENCE_DOMAINS.map((domain) => {
      const checklist = RIDE_SECURITY_OPS_EVIDENCE_CHECKLISTS[domain];
      return {
        ...checklist,
        requiredEvidence: [...checklist.requiredEvidence],
        notes: [...checklist.notes],
      };
    }),
    template: {
      schemaVersion: RIDE_SECURITY_OPS_EVIDENCE_SCHEMA_VERSION,
      companyId,
      zoneId,
      environment,
      evidence,
    },
    disclosure:
      'Security/operations evidence packet only; blank template entries are not evidence/approvals. Real evidence refs and attestor metadata must be supplied by authorized humans; pen-test/secrets/WAF/on-call/deployed drills remain OPEN until then.',
  };
  return { ok: true, blockers: [], packet };
}
