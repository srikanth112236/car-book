import { buildDeliveryPaymentsReadiness } from '../payments/delivery-payments-readiness.rules';
import { buildDeliveryKycReadiness } from '../kyc/kyc-readiness.rules';
import { buildDeliveryMapsReadiness } from '../providers/maps-readiness.rules';
import { buildDeliveryMessagingReadiness } from '../providers/messaging-readiness.rules';
import { buildDeliveryComplianceReadiness } from '../compliance/compliance-readiness.rules';

/**
 * Delivery production launch-gates readiness (Chunk 8.7).
 *
 * Aggregates the Chunk 8.1-8.6 env/reference readiness reports (payments,
 * KYC, maps/routing/geocoding, push/OTP/messaging, compliance) with external
 * operational evidence references for HA/DR, backup/restore rehearsal,
 * pen-test closure, UAT sign-off, on-call runbook, rollback rehearsal,
 * staging load/soak and the signed launch gate checklist.
 *
 * Env/reference-only: never fabricates credentials, drills, pen-test closure,
 * UAT approvals, runbooks or launch sign-off. It supplements (does not
 * replace) the existing production gates/UAT/restore checks and owner-audited
 * launch checklist in docs/MARKETPLACE-LAUNCH-GATES.md.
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

export interface DeliveryLaunchGateCheck {
  id: string;
  ok: boolean;
  required: boolean;
  detail: string;
  missingEnv?: string[];
}

export interface DeliveryLaunchSectionSummary {
  ok: boolean;
  ready: boolean;
  blockers: number;
}

export interface DeliveryLaunchGatesReport {
  checkedAt: string;
  production: boolean;
  ok: boolean;
  launchReady: boolean;
  deliveryEnabled: boolean;
  sections: {
    payments: DeliveryLaunchSectionSummary;
    kyc: DeliveryLaunchSectionSummary;
    maps: DeliveryLaunchSectionSummary;
    messaging: DeliveryLaunchSectionSummary;
    compliance: DeliveryLaunchSectionSummary;
  };
  checks: DeliveryLaunchGateCheck[];
  blockers: string[];
  warnings: string[];
  externalEvidence: {
    haDrPlan: boolean;
    backupRestoreRehearsal: boolean;
    pentestClosure: boolean;
    uatSignOff: boolean;
    oncallRunbook: boolean;
    rollbackRehearsal: boolean;
    stagingLoadSoak: boolean;
    launchGateSignOff: boolean;
  };
  note: string;
}

export interface DeliveryLaunchGatesInput {
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

function firstBlocker(blockers: string[]): string {
  if (!blockers.length) return '';
  const text = blockers[0].replace(/\s+/g, ' ');
  return ` (first blocker: ${text.slice(0, 180)})`;
}

export function buildDeliveryLaunchGatesReadiness(
  input: DeliveryLaunchGatesInput = {},
): DeliveryLaunchGatesReport {
  const env = input.env ?? process.env;
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const production = clean(env?.NODE_ENV).toLowerCase() === 'production';
  const checks: DeliveryLaunchGateCheck[] = [];

  const payments = buildDeliveryPaymentsReadiness({ env, now });
  const kyc = buildDeliveryKycReadiness({ env, now });
  const maps = buildDeliveryMapsReadiness({ env, now });
  const messaging = buildDeliveryMessagingReadiness({ env, now });
  const compliance = buildDeliveryComplianceReadiness({ env, now });
  const deliveryEnabled = payments.deliveryEnabled;

  const trackCheck = (
    id: string,
    label: string,
    reportOk: boolean,
    ready: boolean,
    blockers: string[],
  ): void => {
    checks.push({
      id,
      ok: ready,
      required: production,
      detail: `${label}: reportOk=${reportOk}; ready=${ready}; blockers=${blockers.length}${firstBlocker(blockers)}`,
    });
  };

  checks.push({
    id: 'delivery_enabled',
    ok: deliveryEnabled,
    required: production,
    detail: deliveryEnabled ? 'DELIVERY_ENABLED=true' : 'DELIVERY_ENABLED is false',
  });
  trackCheck('track_8_1_payments', 'payments/escrow/payouts/COD', payments.ok, payments.liveReady, payments.blockers);
  trackCheck('track_8_2_kyc', 'KYC/KYB provider', kyc.ok, kyc.liveVerificationReady, kyc.blockers);
  trackCheck('track_8_3_maps', 'maps/routing/geocoding', maps.ok, maps.liveReady, maps.blockers);
  trackCheck('track_8_4_messaging', 'push/OTP/SMS-WhatsApp DLT', messaging.ok, messaging.liveReady, messaging.blockers);
  trackCheck('track_8_6_compliance', 'legal/compliance/insurance refs', compliance.ok, compliance.legalReady, compliance.blockers);

  const refCheck = (
    id: string,
    envKey: string,
    suppliedDetail: string,
  ): boolean => {
    const value = clean(env?.[envKey]);
    const ok = validRef(value);
    checks.push({
      id,
      ok,
      required: production,
      detail: ok ? suppliedDetail : `${envKey} missing/placeholder`,
      ...(!ok ? { missingEnv: [envKey] } : {}),
    });
    return ok;
  };

  const haDrPlan = refCheck(
    'ha_dr_plan',
    'DELIVERY_HA_DR_PLAN_REF',
    'DELIVERY_HA_DR_PLAN_REF supplied (reference only; HA/failover/DR topology, RPO/RTO and owner must be verified)',
  );
  const backupRestoreRehearsal = refCheck(
    'backup_restore_rehearsal',
    'DELIVERY_BACKUP_RESTORE_REHEARSAL_REF',
    'DELIVERY_BACKUP_RESTORE_REHEARSAL_REF supplied (reference only; backup/restore drill evidence incl. DB + private media must be verified)',
  );
  const pentestClosure = refCheck(
    'pentest_closure',
    'DELIVERY_PENTEST_CLOSURE_REF',
    'DELIVERY_PENTEST_CLOSURE_REF supplied (reference only; pen-test report and finding disposition/closure must be verified)',
  );
  const uatSignOff = refCheck(
    'uat_sign_off',
    'DELIVERY_UAT_SIGN_OFF_REF',
    'DELIVERY_UAT_SIGN_OFF_REF supplied (reference only; pilot UAT owner sign-off and evidence must be verified)',
  );
  const oncallRunbook = refCheck(
    'oncall_runbook',
    'DELIVERY_ONCALL_RUNBOOK_REF',
    'DELIVERY_ONCALL_RUNBOOK_REF supplied (reference only; on-call rota, escalation and runbook publication must be verified)',
  );
  const rollbackRehearsal = refCheck(
    'rollback_rehearsal',
    'DELIVERY_ROLLBACK_REHEARSAL_REF',
    'DELIVERY_ROLLBACK_REHEARSAL_REF supplied (reference only; feature-flag/application/schema rollback rehearsal evidence must be verified)',
  );
  const stagingLoadSoak = refCheck(
    'staging_load_soak',
    'DELIVERY_STAGING_LOAD_SOAK_REF',
    'DELIVERY_STAGING_LOAD_SOAK_REF supplied (reference only; staging 5,000-job / 30m soak + benchmark report must be verified)',
  );
  const launchGateSignOff = refCheck(
    'launch_gate_signoff',
    'DELIVERY_LAUNCH_GATE_SIGN_OFF_REF',
    'DELIVERY_LAUNCH_GATE_SIGN_OFF_REF supplied (reference only; signed launch gate checklist must be verified by owner)',
  );

  const blockers = checks
    .filter((check) => check.required && !check.ok)
    .map((check) => `${check.id}: ${check.detail}`);
  const warnings = checks
    .filter((check) => !check.required && !check.ok)
    .map((check) => `${check.id}: ${check.detail}`);
  const allChecksOk = checks.every((check) => check.ok);
  const section = (ok: boolean, ready: boolean, blockerList: string[]): DeliveryLaunchSectionSummary => ({
    ok,
    ready,
    blockers: blockerList.length,
  });

  return {
    checkedAt: now.toISOString(),
    production,
    ok: blockers.length === 0,
    launchReady: deliveryEnabled && allChecksOk,
    deliveryEnabled,
    sections: {
      payments: section(payments.ok, payments.liveReady, payments.blockers),
      kyc: section(kyc.ok, kyc.liveVerificationReady, kyc.blockers),
      maps: section(maps.ok, maps.liveReady, maps.blockers),
      messaging: section(messaging.ok, messaging.liveReady, messaging.blockers),
      compliance: section(compliance.ok, compliance.legalReady, compliance.blockers),
    },
    checks,
    blockers,
    warnings,
    externalEvidence: {
      haDrPlan,
      backupRestoreRehearsal,
      pentestClosure,
      uatSignOff,
      oncallRunbook,
      rollbackRehearsal,
      stagingLoadSoak,
      launchGateSignOff,
    },
    note: 'This report checks code/env readiness references only. It is not HA/DR, backup/restore, pen-test closure, UAT, on-call, rollback, staging soak or launch sign-off evidence; owner-audited evidence files, rota/runbooks and the signed launch gate checklist must still be attached. Track 8.5 native app/store approval remains separately tracked; existing production gates and pilot sign-off still apply.',
  };
}
