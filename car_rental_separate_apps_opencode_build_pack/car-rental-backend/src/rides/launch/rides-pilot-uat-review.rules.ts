import {
  RIDE_PILOT_UAT_ALLOWED_DECISIONS,
  RIDE_PILOT_UAT_EVIDENCE_MAX_AGE_DAYS,
  RIDE_PILOT_UAT_REQUIRED_ROLES,
  evaluateRidePilotUatEvidence,
} from './rides-pilot-launch.rules';

/**
 * Human UAT review packet + role checklist rules (pure, no I/O).
 *
 * Builds a hash-bound review packet from technical UAT evidence so real
 * humans can review the checks and record independent role sign-offs with
 * `scripts/rides-pilot-uat-signoff-record.js`. This module never fills in a
 * signer, decision or signature; blank template entries are rejected by the
 * verifier until a real person records their own declaration.
 */

export interface RidePilotUatRoleChecklist {
  role: string;
  title: string;
  responsibilities: string[];
  confirmations: string[];
}

export const RIDE_PILOT_UAT_ROLE_CHECKLISTS: Record<string, RidePilotUatRoleChecklist> = {
  owner: {
    role: 'owner',
    title: 'Business owner / launch accountable executive',
    responsibilities: [
      'Confirm the pilot company, anchor city/zone, pincode footprint, enabled vehicle classes and payment modes match the approved business scope.',
      'Confirm launch/ramp stage thresholds, supply commitment, support window, rollback authority and go/no-go decision.',
      'Confirm external legal/DPDP/insurance/state/finance approvals have separate owner-tracked evidence; do not sign on behalf of other roles.',
    ],
    confirmations: [
      'I reviewed the hash-bound technical UAT evidence and understand any conditions listed.',
      'I confirm the limited pilot scope and accept launch accountability for my role.',
    ],
  },
  ops_lead: {
    role: 'ops_lead',
    title: 'Operations lead',
    responsibilities: [
      'Confirm real non-synthetic supply counts per pincode, dispatch-eligible supply, zone active/config, rate cards and permit flags.',
      'Confirm the operational runbook, on-call/support window coverage, incident escalation, rollback/disable steps and supply fallback plan.',
      'Confirm any synthetic rows are excluded from live-supply claims and real supply evidence exists.',
    ],
    confirmations: [
      'I verified the operational readiness evidence and any exceptions/conditions.',
      'I confirm operations can run and disable the pilot safely.',
    ],
  },
  support_lead: {
    role: 'support_lead',
    title: 'Customer/rider support lead',
    responsibilities: [
      'Confirm support hours, staffing, contact/communication paths and escalation scripts for customer and rider issues.',
      'Confirm cancellation/refund/dispute/SOS/safety escalation handling and user-facing disclosures are ready.',
      'Confirm accessibility/communication limitations and escalation back to ops/security are understood.',
    ],
    confirmations: [
      'I reviewed the technical/support readiness evidence and any conditions.',
      'I confirm support coverage and escalation readiness for the pilot window.',
    ],
  },
  finance: {
    role: 'finance',
    title: 'Finance / accounts owner',
    responsibilities: [
      'Confirm fare/commission/platform-fee/penalty/settlement/reconciliation behavior, integer-paise handling and refund/cancellation treatment.',
      'Confirm payment mode gating, cash/dues handling, payout/settlement controls and finance/CA/GST/TDS references tracked separately.',
      'Confirm no dev adapter/payment evidence is being treated as live money or live settlement.',
    ],
    confirmations: [
      'I reviewed the financial evidence and any conditions relevant to launch.',
      'I confirm finance controls and reconciliation readiness for my role.',
    ],
  },
  security_lead: {
    role: 'security_lead',
    title: 'Security / privacy lead',
    responsibilities: [
      'Confirm RBAC/tenant isolation, rider/customer/admin auth, idempotency/abuse controls, audit hash chain and PII masking/redaction.',
      'Confirm secret management, WAF/rate-limit, penetration-test, incident/breach and DPDP/DPIA evidence status is honestly tracked (external gates remain OPEN until real evidence exists).',
      'Confirm no fabricated security/legal approval or dev bypass is enabled in production.',
    ],
    confirmations: [
      'I reviewed the security/privacy evidence and any conditions.',
      'I confirm security/privacy readiness for my role or explicitly record conditions/rejection.',
    ],
  },
};

export interface RidePilotUatReviewPacket {
  gate: 'RIDES-PILOT-UAT-REVIEW-PACKET';
  generatedAt: string;
  pilotId: string;
  companyId: string;
  zoneId: string;
  technicalEvidenceHash: string;
  evidenceGeneratedAt: string;
  evidenceMaxAgeDays: number;
  technicalOk: boolean;
  passed: number;
  failed: number;
  liveSupplyReady: boolean;
  syntheticSupplyIncluded: boolean;
  checks: Array<Record<string, any>>;
  requiredRoles: RidePilotUatRoleChecklist[];
  signoffRequirements: {
    allowedDecisions: string[];
    fields: string[];
    signedAtRule: string;
    conditionsRule: string;
    distinctSigners: boolean;
  };
  signoffTemplate: {
    technicalEvidenceHash: string;
    signoffs: Array<{
      role: string;
      decision: '';
      signerName: '';
      signerTitle: '';
      signedAt: '';
      technicalEvidenceHash: string;
      conditions: string[];
    }>;
  };
  disclosure: string;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim();
}

export function buildRidePilotUatReviewPacket(
  evidence: Record<string, any> | null | undefined,
  now: Date = new Date(),
  options: { maxEvidenceAgeDays?: number } = {},
): { ok: boolean; blockers: string[]; packet?: RidePilotUatReviewPacket } {
  const at = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  const evidenceEval = evaluateRidePilotUatEvidence(evidence, at, {
    maxAgeDays: options.maxEvidenceAgeDays ?? RIDE_PILOT_UAT_EVIDENCE_MAX_AGE_DAYS,
  });
  if (!evidenceEval.ok || !evidence) {
    return { ok: false, blockers: evidenceEval.blockers };
  }
  const src = evidence;
  const hash = evidenceEval.expectedTechnicalEvidenceHash!;
  const requiredRoles = RIDE_PILOT_UAT_REQUIRED_ROLES.map((role) => {
    const checklist = RIDE_PILOT_UAT_ROLE_CHECKLISTS[role];
    if (!checklist) {
      throw new Error(`Missing role checklist for ${role}`);
    }
    return {
      role: checklist.role,
      title: checklist.title,
      responsibilities: [...checklist.responsibilities],
      confirmations: [...checklist.confirmations],
    };
  });
  const packet: RidePilotUatReviewPacket = {
    gate: 'RIDES-PILOT-UAT-REVIEW-PACKET',
    generatedAt: at.toISOString(),
    pilotId: clean(src.pilotId),
    companyId: clean(src.companyId),
    zoneId: clean(src.zoneId),
    technicalEvidenceHash: hash,
    evidenceGeneratedAt: evidenceEval.generatedAt!,
    evidenceMaxAgeDays: evidenceEval.maxAgeDays,
    technicalOk: src.technicalOk === true,
    passed: Math.trunc(Number(src.passed) || 0),
    failed: Math.trunc(Number(src.failed) || 0),
    liveSupplyReady: src.liveSupplyReady === true,
    syntheticSupplyIncluded: src.syntheticSupplyIncluded === true,
    checks: Array.isArray(src.checks) ? src.checks.map((entry: any) => ({ ...entry })) : [],
    requiredRoles,
    signoffRequirements: {
      allowedDecisions: [...RIDE_PILOT_UAT_ALLOWED_DECISIONS],
      fields: [
        'role',
        'decision',
        'signerName',
        'signerTitle',
        'signedAt',
        'technicalEvidenceHash',
        'conditions',
      ],
      signedAtRule: `MUST be at or after evidenceGeneratedAt (${evidenceEval.generatedAt}) and not in the future relative to verification time`,
      conditionsRule: 'approved_with_conditions requires at least one non-empty condition',
      distinctSigners: true,
    },
    signoffTemplate: {
      technicalEvidenceHash: hash,
      signoffs: requiredRoles.map((role) => ({
        role: role.role,
        decision: '',
        signerName: '',
        signerTitle: '',
        signedAt: '',
        technicalEvidenceHash: hash,
        conditions: [],
      })),
    },
    disclosure:
      'Review packet only; it contains blank sign-offs and is not an approval. Every role must be signed by the named real human after reviewing the technical evidence; technical evidence older than ' +
      `${evidenceEval.maxAgeDays} days is stale and must be regenerated.`,
  };
  return { ok: true, blockers: [], packet };
}
