import { buildDeliveryLaunchGatesReadiness } from './launch-gates.rules';

const NOW = new Date('2026-12-20T10:00:00.000Z');

const OPERATIONAL_REFS = {
  DELIVERY_HA_DR_PLAN_REF: 'ops:ha-dr-plan-v1',
  DELIVERY_BACKUP_RESTORE_REHEARSAL_REF: 'backups/provider-restore-2026-12-20.json',
  DELIVERY_PENTEST_CLOSURE_REF: 'security:pentest-closure-2026-12',
  DELIVERY_UAT_SIGN_OFF_REF: 'uat:pilot-signoff-2026-12-20',
  DELIVERY_ONCALL_RUNBOOK_REF: 'ops:oncall-rota-2026-12',
  DELIVERY_ROLLBACK_REHEARSAL_REF: 'ops:rollback-drill-2026-12-19',
  DELIVERY_STAGING_LOAD_SOAK_REF: 'backups/delivery-load-soak-staging-2026-12.json',
  DELIVERY_LAUNCH_GATE_SIGN_OFF_REF: 'launch:checklist-signed-2026-12-20',
} as NodeJS.ProcessEnv;

const FULL_ENV = {
  NODE_ENV: 'production',
  DELIVERY_ENABLED: 'true',
  DELIVERY_COD_ENABLED: 'false',
  // 8.1 payments / payouts / finance refs
  DELIVERY_PAYMENT_PROVIDER: 'razorpay',
  RAZORPAY_KEY_ID: 'rzp_live_testkey123',
  RAZORPAY_KEY_SECRET: 'razorpay-key-secret-test',
  RAZORPAY_WEBHOOK_SECRET: 'razorpay-webhook-secret-test',
  DELIVERY_PAYOUT_PROVIDER: 'http',
  DELIVERY_PAYOUT_BASE_URL: 'https://payouts.example.test/v1',
  DELIVERY_PAYOUT_API_KEY: 'payout-api-key-test',
  DELIVERY_FINANCE_SIGNOFF_REF: 'finance:signoff',
  DELIVERY_GST_APPROVAL_REF: 'ca:gst-approval',
  DELIVERY_FINANCE_RECON_REF: 'finance:recon',
  DELIVERY_ESCROW_POLICY_REF: 'finance:escrow-policy',
  DELIVERY_REFUND_POLICY_REF: 'finance:refund-policy',
  // 8.2 KYC provider
  DELIVERY_KYC_PROVIDER: 'provider',
  DELIVERY_KYC_API_KEY: 'kyc-api-key-test',
  DELIVERY_KYC_BASE_URL: 'https://kyc.example.test/v1',
  DELIVERY_KYC_WEBHOOK_SECRET: 'kyc-webhook-secret-test',
  DELIVERY_KYC_PROVIDER_ACCOUNT_REF: 'kyc:account',
  DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF: 'ops:kyc-manual-sla',
  // 8.3 maps/routing/geocoding
  DELIVERY_ROUTING_PROVIDER: 'osrm',
  DELIVERY_OSRM_BASE_URL: 'https://osrm.example.test',
  DELIVERY_MAP_PROVIDER: 'osm',
  DELIVERY_MAP_TILE_URL: 'https://tiles.example.test/{z}/{x}/{y}.png',
  DELIVERY_GEOCODING_PROVIDER: 'osm',
  DELIVERY_GEOCODING_BASE_URL: 'https://nominatim.example.test',
  DELIVERY_ROUTING_DAILY_CALL_BUDGET: '1000',
  DELIVERY_GEOCODING_DAILY_CALL_BUDGET: '1000',
  DELIVERY_MAPS_BUDGET_APPROVAL_REF: 'finance:maps-budget',
  // 8.4 push / OTP / messaging fallback
  DELIVERY_OTP_PROVIDER: 'msg91',
  DELIVERY_OTP_API_KEY: 'msg91-auth-key-test',
  DELIVERY_OTP_SENDER_ID: 'WHEELH',
  DELIVERY_OTP_DLT_TEMPLATE_ID: 'dlt-template-test',
  DELIVERY_OTP_WHATSAPP_TEMPLATE_ID: 'wa-template-test',
  DELIVERY_PUSH_PROVIDER: 'webpush',
  WEB_PUSH_VAPID_PUBLIC_KEY: 'vapid-public-test',
  WEB_PUSH_VAPID_PRIVATE_KEY: 'vapid-private-test',
  DELIVERY_MESSAGING_PROVIDER: 'http',
  DELIVERY_MESSAGING_BASE_URL: 'https://messaging.example.test/v1',
  DELIVERY_MESSAGING_API_KEY: 'messaging-api-key-test',
  DELIVERY_MESSAGING_SMS_TEMPLATE_ID: 'sms-template-test',
  DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID: 'wa-fallback-template-test',
  DELIVERY_DLT_TEMPLATE_APPROVAL_REF: 'dlt:approval',
  DELIVERY_PUSH_PROVIDER_ACCOUNT_REF: 'push:account',
  // 8.6 legal/compliance
  DELIVERY_INSURANCE_POLICY_REF: 'policy:git',
  DELIVERY_PROHIBITED_ITEMS_POLICY_REF: 'legal:prohibited-items',
  DELIVERY_LIABILITY_TERMS_REF: 'legal:liability',
  DELIVERY_DPDP_RETENTION_POLICY_REF: 'legal:dpdp-retention',
  DELIVERY_CONTRACTOR_TERMS_REF: 'legal:contractor',
  DELIVERY_LEGAL_SIGNOFF_REF: 'legal:signoff',
  // 8.7 operational evidence
  ...OPERATIONAL_REFS,
} as NodeJS.ProcessEnv;

describe('delivery production launch-gates readiness (Chunk 8.7)', () => {
  it('reports non-production warnings with launchReady=false and no fabricated evidence', () => {
    const report = buildDeliveryLaunchGatesReadiness({ env: {}, now: NOW });
    expect(report).toMatchObject({
      production: false,
      ok: true,
      launchReady: false,
      deliveryEnabled: false,
      blockers: [],
    });
    expect(report.checkedAt).toBe('2026-12-20T10:00:00.000Z');
    expect(report.checks.map((check) => check.id)).toEqual([
      'delivery_enabled',
      'track_8_1_payments',
      'track_8_2_kyc',
      'track_8_3_maps',
      'track_8_4_messaging',
      'track_8_6_compliance',
      'ha_dr_plan',
      'backup_restore_rehearsal',
      'pentest_closure',
      'uat_sign_off',
      'oncall_runbook',
      'rollback_rehearsal',
      'staging_load_soak',
      'launch_gate_signoff',
    ]);
    expect(report.checks).toHaveLength(14);
    expect(report.checks.every((check) => check.ok === false && check.required === false)).toBe(true);
    expect(report.warnings).toHaveLength(14);
    expect(report.sections).toEqual({
      payments: { ok: true, ready: false, blockers: 0 },
      kyc: { ok: true, ready: false, blockers: 0 },
      maps: { ok: true, ready: false, blockers: 0 },
      messaging: { ok: true, ready: false, blockers: 0 },
      compliance: { ok: true, ready: false, blockers: 0 },
    });
    expect(Object.values(report.externalEvidence).every((value) => value === false)).toBe(true);
    expect(report.note).toContain('not HA/DR, backup/restore, pen-test closure, UAT');
  });

  it('blocks production launch until provider tracks and every operational ref are ready', () => {
    const report = buildDeliveryLaunchGatesReadiness({
      env: { NODE_ENV: 'production' },
      now: NOW,
    });
    expect(report.production).toBe(true);
    expect(report.ok).toBe(false);
    expect(report.launchReady).toBe(false);
    expect(report.blockers).toHaveLength(14);
    expect(report.warnings).toEqual([]);
    expect(report.sections.payments).toMatchObject({ ok: false, ready: false });
    expect(report.sections.compliance).toMatchObject({ ok: false, ready: false });
    for (const id of [
      'ha_dr_plan',
      'backup_restore_rehearsal',
      'pentest_closure',
      'uat_sign_off',
      'oncall_runbook',
      'rollback_rehearsal',
      'staging_load_soak',
      'launch_gate_signoff',
    ]) {
      const check = report.checks.find((entry) => entry.id === id);
      expect(check?.missingEnv).toHaveLength(1);
      expect(check?.missingEnv?.[0]).toMatch(/^DELIVERY_/);
    }
  });

  it('keeps track blockers visible even when all operational refs are supplied', () => {
    const report = buildDeliveryLaunchGatesReadiness({
      env: {
        NODE_ENV: 'production',
        DELIVERY_ENABLED: 'true',
        ...OPERATIONAL_REFS,
      },
      now: NOW,
    });
    expect(report.ok).toBe(false);
    expect(report.launchReady).toBe(false);
    expect(Object.values(report.externalEvidence).every(Boolean)).toBe(true);
    expect(report.blockers).toHaveLength(5);
    expect(report.blockers.map((line) => line.split(':')[0])).toEqual([
      'track_8_1_payments',
      'track_8_2_kyc',
      'track_8_3_maps',
      'track_8_4_messaging',
      'track_8_6_compliance',
    ]);
    expect(report.checks.find((check) => check.id === 'track_8_1_payments')?.detail).toContain(
      'first blocker:',
    );
  });

  it('rejects placeholder operational refs and trims valid ones', () => {
    const report = buildDeliveryLaunchGatesReadiness({
      env: {
        ...FULL_ENV,
        DELIVERY_HA_DR_PLAN_REF: ' pending ',
        DELIVERY_PENTEST_CLOSURE_REF: 'placeholder',
        DELIVERY_UAT_SIGN_OFF_REF: 'tbd',
        DELIVERY_ONCALL_RUNBOOK_REF: 'n/a',
        DELIVERY_ROLLBACK_REHEARSAL_REF: 'change-me',
        DELIVERY_LAUNCH_GATE_SIGN_OFF_REF: '  launch:signed  ',
      },
      now: NOW,
    });
    expect(report.ok).toBe(false);
    expect(report.launchReady).toBe(false);
    expect(report.externalEvidence).toEqual({
      haDrPlan: false,
      backupRestoreRehearsal: true,
      pentestClosure: false,
      uatSignOff: false,
      oncallRunbook: false,
      rollbackRehearsal: false,
      stagingLoadSoak: true,
      launchGateSignOff: true,
    });
    expect(report.blockers).toHaveLength(5);
    expect(report.blockers.map((line) => line.split(':')[0])).toEqual([
      'ha_dr_plan',
      'pentest_closure',
      'uat_sign_off',
      'oncall_runbook',
      'rollback_rehearsal',
    ]);
  });

  it('reports launchReady in production when all tracks and operational refs are satisfied', () => {
    const report = buildDeliveryLaunchGatesReadiness({ env: FULL_ENV, now: NOW });
    expect(report).toMatchObject({
      production: true,
      ok: true,
      launchReady: true,
      deliveryEnabled: true,
      blockers: [],
      warnings: [],
    });
    expect(report.checks.every((check) => check.ok && check.required)).toBe(true);
    expect(report.sections).toEqual({
      payments: { ok: true, ready: true, blockers: 0 },
      kyc: { ok: true, ready: true, blockers: 0 },
      maps: { ok: true, ready: true, blockers: 0 },
      messaging: { ok: true, ready: true, blockers: 0 },
      compliance: { ok: true, ready: true, blockers: 0 },
    });
    expect(Object.values(report.externalEvidence).every(Boolean)).toBe(true);
  });

  it('keeps launchReady false when delivery is disabled despite full refs', () => {
    const report = buildDeliveryLaunchGatesReadiness({
      env: { ...FULL_ENV, DELIVERY_ENABLED: 'false' },
      now: NOW,
    });
    expect(report.ok).toBe(false);
    expect(report.launchReady).toBe(false);
    expect(report.deliveryEnabled).toBe(false);
    expect(report.blockers[0]).toContain('delivery_enabled');
    expect(report.sections.compliance).toMatchObject({ ok: false, ready: false });
  });
});
