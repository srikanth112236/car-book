import {
  NOTIFICATION_LIVE_OPTIONAL_PROBE_IDS,
  NOTIFICATION_LIVE_REQUIRED_PROBE_IDS,
  NOTIFICATION_RELEASE_EXTERNAL_GATES,
  evaluateNotificationLiveProbes,
  evaluateNotificationReleaseVerification,
  type NotificationLiveProbe,
  type NotificationReleaseLocalCheck,
} from './notification-release.rules';

const NOW = new Date('2026-12-24T12:00:00.000Z');

function requiredProbes(overrides: Record<string, Partial<NotificationLiveProbe>> = {}) {
  return NOTIFICATION_LIVE_REQUIRED_PROBE_IDS.map((id) => ({
    id,
    ok: true,
    status: 200,
    durationMs: 50,
    ...(overrides[id] ?? {}),
  }));
}

function passingChecks(): NotificationReleaseLocalCheck[] {
  return [
    { id: 'catalog_contract', required: true, ok: true, detail: 'ok' },
    { id: 'app_push_policy_parity', required: true, ok: true, detail: 'ok' },
    { id: 'backend_admin_ops_routes', required: true, ok: true, detail: 'ok' },
  ];
}

function requiredExternalEvidence() {
  return NOTIFICATION_RELEASE_EXTERNAL_GATES.filter(
    (gate) => gate.requiredForProduction && !gate.conditionalFlag,
  ).map((gate) => ({
    id: gate.id,
    satisfied: true,
    evidenceRef: `backups/${gate.id}.json`,
  }));
}

describe('notification release verification rules (Phase 7)', () => {
  it('keeps productionReady false until every required external gate has evidence, and gates SMS sign-off on its flag', () => {
    const localOnly = evaluateNotificationReleaseVerification({
      checks: passingChecks(),
      env: {},
      now: NOW,
    });
    expect(localOnly).toMatchObject({
      schemaVersion: 'notifications-release-verification/v1',
      generatedAt: NOW.toISOString(),
      ok: true,
      releaseCandidateReady: true,
      productionReady: false,
      blockers: [],
      local: { ok: true, total: 3, passed: 3, failed: 0 },
      deployedEnvironmentVerified: false,
    });
    expect(localOnly.external.productionExternalReady).toBe(false);
    const smsGate = localOnly.external.gates.find(
      (gate) => gate.id === 'sms_fallback_provider_signoff',
    );
    expect(smsGate).toMatchObject({
      required: false,
      status: 'not_required',
    });
    expect(localOnly.external.openBlockers).toEqual(
      expect.arrayContaining([
        'EXTERNAL_GATE_OPEN:fcm_live_credentials',
        'EXTERNAL_GATE_OPEN:android_device_e2e',
        'EXTERNAL_GATE_OPEN:ios_device_e2e',
      ]),
    );
    expect(
      localOnly.external.openBlockers.includes(
        'EXTERNAL_GATE_OPEN:sms_fallback_provider_signoff',
      ),
    ).toBe(false);
    const optionalGate = localOnly.external.gates.find(
      (gate) => gate.id === 'admin_pwa_ops_panels',
    );
    expect(optionalGate).toMatchObject({ required: false, status: 'not_required' });
    expect(localOnly.notes.some((note) => note.includes('External production gates'))).toBe(true);

    const allEvidence = evaluateNotificationReleaseVerification({
      checks: passingChecks(),
      externalGates: requiredExternalEvidence(),
      env: {},
      now: NOW,
    });
    expect(allEvidence).toMatchObject({
      ok: true,
      releaseCandidateReady: true,
      productionReady: true,
      external: { productionExternalReady: true, openBlockers: [] },
    });

    const smsEnabledMissing = evaluateNotificationReleaseVerification({
      checks: passingChecks(),
      externalGates: requiredExternalEvidence(),
      env: { ENGAGEMENT_SMS_FALLBACK_ENABLED: 'true' },
      now: NOW,
    });
    expect(smsEnabledMissing.productionReady).toBe(false);
    expect(smsEnabledMissing.external.openBlockers).toEqual([
      'EXTERNAL_GATE_OPEN:sms_fallback_provider_signoff',
    ]);
    expect(
      smsEnabledMissing.external.gates.find(
        (gate) => gate.id === 'sms_fallback_provider_signoff',
      ),
    ).toMatchObject({ required: true, status: 'open' });

    const smsSatisfied = evaluateNotificationReleaseVerification({
      checks: passingChecks(),
      externalGates: [
        ...requiredExternalEvidence(),
        {
          id: 'sms_fallback_provider_signoff',
          satisfied: true,
          evidenceRef: 'backups/sms-signoff.pdf',
        },
      ],
      env: { ENGAGEMENT_SMS_FALLBACK_ENABLED: 'true' },
      now: NOW,
    });
    expect(smsSatisfied.productionReady).toBe(true);
  });

  it('fails closed on failed/duplicate checks, unknown/duplicate gates and satisfied gates without evidenceRefs', () => {
    const failed = evaluateNotificationReleaseVerification({
      checks: [
        ...passingChecks(),
        { id: 'app_unified_inbox_cleanup', required: true, ok: false, detail: 'legacy endpoint found' },
        { id: 'advisory_check', required: false, ok: false, detail: 'optional' },
        { id: 'catalog_contract', required: true, ok: true, detail: 'duplicate' },
      ],
      now: NOW,
    });
    expect(failed.ok).toBe(false);
    expect(failed.releaseCandidateReady).toBe(false);
    expect(failed.blockers).toEqual(
      expect.arrayContaining([
        'CHECK_FAILED:app_unified_inbox_cleanup',
        'CHECK_DUPLICATE:catalog_contract',
      ]),
    );
    expect(failed.blockers).not.toContain('CHECK_FAILED:advisory_check');
    expect(failed.local).toMatchObject({ ok: false, total: 5, failed: 1 });

    const badEvidence = evaluateNotificationReleaseVerification({
      checks: passingChecks(),
      externalGates: [
        ...requiredExternalEvidence().filter((entry) => entry.id !== 'fcm_live_credentials'),
        { id: 'fcm_live_credentials', satisfied: true, evidenceRef: '   ' },
        { id: 'oncall_release_signoff', satisfied: true, evidenceRef: 'dup' },
        { id: 'unknown_gate', satisfied: true, evidenceRef: 'x' },
      ],
      now: NOW,
    });
    expect(badEvidence.productionReady).toBe(false);
    expect(badEvidence.blockers).toEqual(
      expect.arrayContaining([
        'EXTERNAL_GATE_UNKNOWN:unknown_gate',
        'EXTERNAL_GATE_DUPLICATE:oncall_release_signoff',
      ]),
    );
    expect(badEvidence.external.openBlockers).toEqual([
      'EXTERNAL_GATE_UNVERIFIED:fcm_live_credentials',
    ]);
    expect(
      badEvidence.external.gates.find((gate) => gate.id === 'fcm_live_credentials'),
    ).toMatchObject({ status: 'open', satisfied: false });
  });

  it('requires all required live probes exactly once, rejects unknown/failed/slow probes and never treats local fixtures as deployed verification', () => {
    const valid = evaluateNotificationLiveProbes({
      probes: [
        ...requiredProbes(),
        ...NOTIFICATION_LIVE_OPTIONAL_PROBE_IDS.map((id) => ({
          id,
          ok: true,
          status: 200,
          durationMs: 40,
        })),
      ],
      baseUrl: 'https://api.staging.example.com',
      environment: 'staging',
    });
    expect(valid).toMatchObject({
      ok: true,
      localFixtureOnly: false,
      deployedEnvironmentVerified: true,
      blockers: [],
      summary: {
        requiredTotal: NOTIFICATION_LIVE_REQUIRED_PROBE_IDS.length,
        requiredPassed: NOTIFICATION_LIVE_REQUIRED_PROBE_IDS.length,
        optionalChecked: NOTIFICATION_LIVE_OPTIONAL_PROBE_IDS.length,
        optionalPassed: NOTIFICATION_LIVE_OPTIONAL_PROBE_IDS.length,
        maxLatencyMs: 5000,
      },
    });

    const fixture = evaluateNotificationLiveProbes({
      probes: requiredProbes(),
      baseUrl: 'http://127.0.0.1:4010',
      environment: 'staging',
      localFixture: true,
    });
    expect(fixture).toMatchObject({
      ok: true,
      localFixtureOnly: true,
      deployedEnvironmentVerified: false,
    });

    const unsafe = evaluateNotificationLiveProbes({
      probes: requiredProbes(),
      baseUrl: 'http://127.0.0.1:4010',
      environment: 'staging',
    });
    expect(unsafe.ok).toBe(false);
    expect(unsafe.deployedEnvironmentVerified).toBe(false);
    expect(unsafe.blockers).toEqual(
      expect.arrayContaining(['BASE_URL_INSECURE', 'BASE_URL_LOCAL_NOT_ALLOWED']),
    );

    const invalid = evaluateNotificationLiveProbes({
      probes: requiredProbes(),
      baseUrl: 'not-a-url',
      environment: 'qa',
    });
    expect(invalid.blockers).toEqual(
      expect.arrayContaining(['ENVIRONMENT_INVALID', 'BASE_URL_INVALID']),
    );

    const broken = evaluateNotificationLiveProbes({
      probes: [
        ...requiredProbes({
          health_live: { ok: false, status: 500 },
          health_ready: { durationMs: 6000 },
        }).filter((probe) => probe.id !== 'admin_rollout_unauthorized'),
        { id: 'admin_rollout_unauthorized', ok: true, durationMs: 20 },
        { id: 'admin_rollout_unauthorized', ok: true, durationMs: 20 },
        { id: 'admin_health_authenticated', ok: false, status: 401 },
        { id: 'surprise_probe', ok: true, durationMs: 10 },
      ],
      baseUrl: 'https://api.staging.example.com',
      environment: 'staging',
    });
    expect(broken.ok).toBe(false);
    expect(broken.deployedEnvironmentVerified).toBe(false);
    expect(broken.blockers).toEqual(
      expect.arrayContaining([
        'PROBE_DUPLICATE:admin_rollout_unauthorized',
        'PROBE_UNKNOWN:surprise_probe',
        'PROBE_FAILED:health_live',
        'PROBE_FAILED:health_ready:LATENCY',
        'PROBE_FAILED:admin_health_authenticated',
      ]),
    );
    expect(broken.blockers).not.toContain('PROBE_MISSING:admin_rollout_unauthorized');
  });

  it('merges live probe failures into release blockers and records deployedEnvironmentVerified', () => {
    const live = evaluateNotificationLiveProbes({
      probes: requiredProbes({ health_live: { ok: false, status: 500 } }),
      baseUrl: 'https://api.staging.example.com',
      environment: 'staging',
    });
    const result = evaluateNotificationReleaseVerification({
      checks: passingChecks(),
      live,
      now: NOW,
    });
    expect(result.ok).toBe(false);
    expect(result.releaseCandidateReady).toBe(false);
    expect(result.deployedEnvironmentVerified).toBe(false);
    expect(result.blockers).toEqual(['LIVE:PROBE_FAILED:health_live']);

    const fixtureLive = evaluateNotificationLiveProbes({
      probes: requiredProbes(),
      baseUrl: 'http://127.0.0.1:4010',
      environment: 'staging',
      localFixture: true,
    });
    const fixtureResult = evaluateNotificationReleaseVerification({
      checks: passingChecks(),
      live: fixtureLive,
      now: NOW,
    });
    expect(fixtureResult.ok).toBe(true);
    expect(fixtureResult.deployedEnvironmentVerified).toBe(false);
    expect(fixtureResult.notes).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Local fixture probes are disclosed'),
      ]),
    );
  });
});
