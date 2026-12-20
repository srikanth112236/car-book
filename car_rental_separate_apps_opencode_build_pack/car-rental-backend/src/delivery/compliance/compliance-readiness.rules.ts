import { createDeliveryProviders } from '../providers/delivery-provider-config';

/**
 * Legal / compliance / insurance readiness rules (Chunk 8.6).
 *
 * Env-only checks for external policy and sign-off references:
 * goods-in-transit insurance policy, prohibited-items policy, liability terms,
 * DPDP/data-retention policy, rider contractor terms, GST invoicing approval
 * (shared with Chunk 8.1) and overall legal sign-off. Never fabricates lawyer /
 * insurer / CA approvals, policy documents or cover notes; missing external
 * items are blockers and legalReady stays false until all pass.
 */

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function looksPlaceholder(value: unknown): boolean {
  const text = clean(value).toLowerCase();
  return (
    !text ||
    text === 'pending' ||
    text === 'tbd' ||
    text === 'none' ||
    text === 'n/a' ||
    text.includes('change-me') ||
    text.includes('change_me') ||
    text.includes('placeholder')
  );
}

function validRef(value: unknown): boolean {
  return !looksPlaceholder(value);
}

export interface DeliveryComplianceReadinessCheck {
  id: string;
  ok: boolean;
  required: boolean;
  detail: string;
  missingEnv?: string[];
}

export interface DeliveryComplianceReadinessReport {
  checkedAt: string;
  production: boolean;
  ok: boolean;
  legalReady: boolean;
  deliveryEnabled: boolean;
  checks: DeliveryComplianceReadinessCheck[];
  blockers: string[];
  warnings: string[];
  externalEvidence: {
    insurancePolicy: boolean;
    prohibitedItemsPolicy: boolean;
    liabilityTerms: boolean;
    dpdpRetentionPolicy: boolean;
    contractorTerms: boolean;
    gstApproval: boolean;
    legalSignoff: boolean;
  };
  note: string;
}

export interface DeliveryComplianceReadinessInput {
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export function buildDeliveryComplianceReadiness(
  input: DeliveryComplianceReadinessInput = {},
): DeliveryComplianceReadinessReport {
  const env = input.env ?? process.env;
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const production = clean(env?.NODE_ENV).toLowerCase() === 'production';
  const bundle = createDeliveryProviders(env);
  const deliveryEnabled = bundle.flags.deliveryEnabled;
  const checks: DeliveryComplianceReadinessCheck[] = [];

  checks.push({
    id: 'delivery_enabled',
    ok: deliveryEnabled,
    required: production,
    detail: deliveryEnabled ? 'DELIVERY_ENABLED=true' : 'DELIVERY_ENABLED is false',
  });

  const refCheck = (
    id: string,
    envKey: string,
    suppliedDetail: string,
    missingDetail: string,
  ): boolean => {
    const value = clean(env?.[envKey]);
    const ok = validRef(value);
    checks.push({
      id,
      ok,
      required: production,
      detail: ok ? suppliedDetail : `${envKey} missing/placeholder (${missingDetail})`,
      ...(!ok ? { missingEnv: [envKey] } : {}),
    });
    return ok;
  };

  const insurancePolicy = refCheck(
    'goods_in_transit_insurance',
    'DELIVERY_INSURANCE_POLICY_REF',
    'DELIVERY_INSURANCE_POLICY_REF supplied (reference only; goods-in-transit policy/cover note must be verified by Legal/Finance)',
    'goods-in-transit insurance policy or cover note required',
  );
  const prohibitedItemsPolicy = refCheck(
    'prohibited_items_policy',
    'DELIVERY_PROHIBITED_ITEMS_POLICY_REF',
    'DELIVERY_PROHIBITED_ITEMS_POLICY_REF supplied (reference only; final prohibited-items list + customer attestation terms must be verified by Legal/Ops)',
    'final prohibited-items policy required',
  );
  const liabilityTerms = refCheck(
    'liability_terms',
    'DELIVERY_LIABILITY_TERMS_REF',
    'DELIVERY_LIABILITY_TERMS_REF supplied (reference only; liability/claims terms must be verified by Legal)',
    'liability terms required',
  );
  const dpdpRetentionPolicy = refCheck(
    'dpdp_retention_policy',
    'DELIVERY_DPDP_RETENTION_POLICY_REF',
    'DELIVERY_DPDP_RETENTION_POLICY_REF supplied (reference only; DPDP consent/data-retention policy must be verified by Legal/Ops)',
    'DPDP/data-retention policy required',
  );
  const contractorTerms = refCheck(
    'contractor_terms',
    'DELIVERY_CONTRACTOR_TERMS_REF',
    'DELIVERY_CONTRACTOR_TERMS_REF supplied (reference only; independent-contractor agreement/tax terms must be verified by Legal/Finance)',
    'rider contractor terms required',
  );
  const gstApproval = refCheck(
    'gst_approval',
    'DELIVERY_GST_APPROVAL_REF',
    'DELIVERY_GST_APPROVAL_REF supplied (reference only; GST invoicing treatment approval shared with Chunk 8.1 must be verified by CA/Finance)',
    'GST invoicing approval required',
  );
  const legalSignoff = refCheck(
    'legal_signoff',
    'DELIVERY_LEGAL_SIGNOFF_REF',
    'DELIVERY_LEGAL_SIGNOFF_REF supplied (reference only; consolidated Legal/insurance sign-off must be verified and attached)',
    'consolidated Legal/insurance sign-off required',
  );

  const blockers = checks
    .filter((check) => check.required && !check.ok)
    .map((check) => `${check.id}: ${check.detail}`);
  const warnings = checks
    .filter((check) => !check.required && !check.ok)
    .map((check) => `${check.id}: ${check.detail}`);
  const allChecksOk = checks.every((check) => check.ok);

  return {
    checkedAt: now.toISOString(),
    production,
    ok: blockers.length === 0,
    legalReady: deliveryEnabled && allChecksOk,
    deliveryEnabled,
    checks,
    blockers,
    warnings,
    externalEvidence: {
      insurancePolicy,
      prohibitedItemsPolicy,
      liabilityTerms,
      dpdpRetentionPolicy,
      contractorTerms,
      gstApproval,
      legalSignoff,
    },
    note: 'This report checks code/env readiness only. It is not legal, insurer, CA or DPDP sign-off and does not prove policies are issued, reviewed or attached; owner references and signed documents/cover notes must still be verified by Legal/Finance/Ops before launch.',
  };
}
