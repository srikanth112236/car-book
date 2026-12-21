import {
  RIDE_DEPLOYED_VERIFICATION_REQUIRED_PROBES,
  RIDE_DEPLOYED_VERIFICATION_SCHEMA_VERSION,
  evaluateRideDeployedProbe,
  evaluateRideDeployedVerification,
} from './rides-deployed-verification.rules';

const NOW = new Date('2026-12-21T12:00:00.000Z');
const CHECKED_AT = '2026-12-21T11:59:55.000Z';
const ENVIRONMENT = 'staging';
const BASE_URL = 'https://api.staging.pilot.invalid';
const EXPECTED_COMMIT = 'a1b2c3d4e5f6';
const EXPECTED_VERSION = '1.4.0-staging';

function validProbes() {
  return [
    {
      id: 'health_live',
      method: 'GET',
      status: 200,
      durationMs: 24,
      headers: { 'content-type': 'application/json' },
      json: {
        success: true,
        status: 'ok',
        timestamp: '2026-12-21T11:59:50.000Z',
      },
    },
    {
      id: 'health_ready',
      method: 'GET',
      status: 200,
      durationMs: 35,
      json: {
        success: true,
        ready: true,
        environment: ENVIRONMENT,
        failedRequired: [],
      },
    },
    {
      id: 'health_release',
      method: 'GET',
      status: 200,
      durationMs: 30,
      json: {
        version: EXPECTED_VERSION,
        commit: EXPECTED_COMMIT,
        environment: ENVIRONMENT,
        ready: true,
      },
    },
    {
      id: 'health_slo',
      method: 'GET',
      status: 200,
      durationMs: 32,
      json: {
        ready: true,
        rides: {
          generatedAt: '2026-12-21T11:59:50.000Z',
          instance: 'rides-pod-1',
          counters: [],
          gauges: [],
          timings: [],
        },
      },
    },
    {
      id: 'health_metrics',
      method: 'GET',
      status: 200,
      durationMs: 40,
      headers: {
        'content-type': 'text/plain; version=0.0.4; charset=utf-8',
        'cache-control': 'no-store',
      },
      text: '# TYPE rides_metrics_uptime_seconds gauge\nrides_metrics_uptime_seconds{instance="rides-pod-1"} 42\n',
    },
    {
      id: 'public_rides_serviceability',
      method: 'POST',
      status: 200,
      durationMs: 55,
      headers: { 'x-api-version': '1', 'x-correlation-id': 'corr-123' },
      json: {
        serviceable: true,
        distanceSource: 'haversine_approx',
        approximate: true,
        enabledVehicleClasses: ['BIKE'],
      },
    },
    {
      id: 'portal_rides_unauthorized',
      method: 'GET',
      status: 401,
      durationMs: 12,
    },
    {
      id: 'rider_me_unauthorized',
      method: 'GET',
      status: 401,
      durationMs: 11,
    },
    {
      id: 'admin_rides_live_unauthorized',
      method: 'GET',
      status: 403,
      durationMs: 13,
    },
  ];
}

function makeInput(overrides: Record<string, any> = {}) {
  return {
    environment: ENVIRONMENT,
    baseUrl: BASE_URL,
    checkedAt: CHECKED_AT,
    expectedCommit: EXPECTED_COMMIT,
    expectedVersion: EXPECTED_VERSION,
    probes: validProbes(),
    ...overrides,
  };
}

function evaluate(input: Record<string, any> = makeInput(), options: Record<string, any> = {}) {
  return evaluateRideDeployedVerification(input, { now: NOW, ...options });
}

function replaceProbe(probes: any[], id: string, updates: Record<string, any>) {
  return probes.map((probe) => (probe.id === id ? { ...probe, ...updates } : probe));
}

describe('deployed-environment verification rules (read-only probes)', () => {
  it('passes a complete staging probe set and records optional authenticated checks', () => {
    const result = evaluate();
    expect(result.schemaVersion).toBe(RIDE_DEPLOYED_VERIFICATION_SCHEMA_VERSION);
    expect(result.ok).toBe(true);
    expect(result.deployedEnvironmentVerified).toBe(true);
    expect(result.localFixtureOnly).toBe(false);
    expect(result.blockers).toEqual([]);
    expect(result.checks.filter((check) => check.required)).toHaveLength(
      RIDE_DEPLOYED_VERIFICATION_REQUIRED_PROBES.length,
    );
    expect(
      result.checks.filter((check) => check.required).every((check) => check.ok),
    ).toBe(true);
    expect(result.summary).toMatchObject({
      environment: ENVIRONMENT,
      baseUrl: BASE_URL,
      expectedCommit: EXPECTED_COMMIT,
      expectedVersion: EXPECTED_VERSION,
      reportedCommit: EXPECTED_COMMIT,
      reportedVersion: EXPECTED_VERSION,
      requiredProbes: RIDE_DEPLOYED_VERIFICATION_REQUIRED_PROBES.length,
      requiredPassed: RIDE_DEPLOYED_VERIFICATION_REQUIRED_PROBES.length,
      optionalChecked: 0,
      localFixtureOnly: false,
    });

    const withOptional = makeInput({
      probes: [
        ...validProbes(),
        {
          id: 'rider_me_authenticated',
          status: 200,
          durationMs: 20,
          json: { riderId: 'rider_1', phoneMasked: '98******10' },
        },
        {
          id: 'admin_rides_live_authenticated',
          status: 200,
          durationMs: 30,
          json: { rides: [] },
        },
      ],
    });
    const optionalResult = evaluate(withOptional);
    expect(optionalResult.ok).toBe(true);
    expect(optionalResult.summary.optionalChecked).toBe(2);
    expect(optionalResult.checks.filter((check) => !check.required).every((check) => check.ok && !check.skipped)).toBe(
      true,
    );
  });

  it('fails closed on insecure/local URLs, missing expectations/context, stale reports, missing/duplicate probes and latency', () => {
    expect(evaluate(makeInput({ baseUrl: 'http://api.staging.pilot.invalid' })).blockers).toContain(
      'BASE_URL_INSECURE',
    );
    expect(evaluate(makeInput({ baseUrl: 'https://localhost:4000' })).blockers).toContain(
      'BASE_URL_LOCAL_NOT_ALLOWED',
    );
    expect(evaluate(makeInput({ baseUrl: 'not-a-url' })).blockers).toContain('BASE_URL_INVALID');
    expect(evaluate(makeInput({ environment: 'development' })).blockers).toContain('ENVIRONMENT_INVALID');
    expect(evaluate(makeInput({ expectedCommit: '' })).blockers).toContain('EXPECTED_COMMIT_REQUIRED');
    expect(evaluate(makeInput({ expectedVersion: 'unknown' })).blockers).toContain(
      'EXPECTED_VERSION_REQUIRED',
    );
    expect(evaluate(makeInput({ checkedAt: 'not-a-date' })).blockers).toContain('CHECKED_AT_INVALID');
    expect(evaluate(makeInput({ checkedAt: '2026-12-21T12:10:00.000Z' })).blockers).toContain(
      'CHECKED_AT_FUTURE',
    );
    expect(evaluate(makeInput({ checkedAt: '2026-12-21T11:30:00.000Z' })).blockers).toContain(
      'VERIFICATION_REPORT_STALE',
    );

    const missing = evaluate(
      makeInput({ probes: validProbes().filter((probe) => probe.id !== 'health_slo') }),
    );
    expect(missing.ok).toBe(false);
    expect(missing.blockers).toContain('PROBE_MISSING:health_slo');

    const duplicate = evaluate(
      makeInput({ probes: [...validProbes(), { ...validProbes()[0] }] }),
    );
    expect(duplicate.blockers).toContain('PROBE_DUPLICATE:health_live');

    const unknown = evaluate(
      makeInput({ probes: [...validProbes(), { id: 'unknown_probe', status: 200 }] }),
    );
    expect(unknown.blockers).toContain('PROBE_UNKNOWN:unknown_probe');

    const slow = evaluate(
      makeInput({ probes: replaceProbe(validProbes(), 'health_live', { durationMs: 6000 }) }),
    );
    expect(slow.blockers).toContain('PROBE:health_live:LATENCY_EXCEEDED:6000>5000');

    const failed = evaluate(
      makeInput({ probes: replaceProbe(validProbes(), 'health_metrics', { status: 503 }) }),
    );
    expect(failed.blockers).toEqual(
      expect.arrayContaining(['PROBE:health_metrics:STATUS:503']),
    );

    expect(
      evaluateRideDeployedProbe(
        { id: 'health_live', status: 0, durationMs: 10, error: 'ECONNREFUSED' },
        { now: NOW },
      ).issues,
    ).toEqual(expect.arrayContaining(['ERROR', 'STATUS_MISSING']));
  });

  it('validates health/release/SLO/metrics/serviceability/auth probe bodies and expected release identity', () => {
    const liveBad = evaluate(
      makeInput({
        probes: replaceProbe(validProbes(), 'health_live', {
          json: { success: false, status: 'degraded', timestamp: '2026-12-21T11:40:00.000Z' },
        }),
      }),
    );
    expect(liveBad.blockers).toEqual(
      expect.arrayContaining([
        'PROBE:health_live:NOT_OK',
        'PROBE:health_live:TIMESTAMP_INVALID',
      ]),
    );

    const readyBad = evaluate(
      makeInput({
        probes: replaceProbe(validProbes(), 'health_ready', {
          json: { success: false, ready: false, failedRequired: ['mongo', 'redis'] },
        }),
      }),
    );
    expect(readyBad.blockers).toEqual(
      expect.arrayContaining([
        'PROBE:health_ready:NOT_READY',
        'PROBE:health_ready:FAILED_REQUIRED',
        'PROBE:health_ready:ENVIRONMENT_MISSING',
      ]),
    );

    const readyEnvMismatch = evaluate(
      makeInput({
        probes: replaceProbe(validProbes(), 'health_ready', {
          json: { success: true, ready: true, environment: 'production', failedRequired: [] },
        }),
      }),
    );
    expect(readyEnvMismatch.blockers).toContain('PROBE:health_ready:ENVIRONMENT_MISMATCH');

    const releaseBad = evaluate(
      makeInput({
        probes: replaceProbe(validProbes(), 'health_release', {
          json: {
            version: '1.3.0-staging',
            commit: 'unknown',
            environment: 'production',
            ready: false,
          },
        }),
      }),
    );
    expect(releaseBad.blockers).toEqual(
      expect.arrayContaining([
        'PROBE:health_release:NOT_READY',
        'PROBE:health_release:ENVIRONMENT_MISMATCH',
        'PROBE:health_release:VERSION_MISMATCH',
        'PROBE:health_release:COMMIT_UNKNOWN',
      ]),
    );

    const commitMismatch = evaluate(
      makeInput({
        probes: replaceProbe(validProbes(), 'health_release', {
          json: {
            version: EXPECTED_VERSION,
            commit: 'ffffffffffff',
            environment: ENVIRONMENT,
            ready: true,
          },
        }),
      }),
    );
    expect(commitMismatch.blockers).toContain('PROBE:health_release:COMMIT_MISMATCH');

    const sloBad = evaluate(
      makeInput({
        probes: replaceProbe(validProbes(), 'health_slo', {
          json: { ready: false },
        }),
      }),
    );
    expect(sloBad.blockers).toEqual(
      expect.arrayContaining([
        'PROBE:health_slo:NOT_READY',
        'PROBE:health_slo:RIDES_SNAPSHOT_MISSING',
      ]),
    );

    const metricsBad = evaluate(
      makeInput({
        probes: replaceProbe(validProbes(), 'health_metrics', {
          headers: { 'content-type': 'application/json', 'cache-control': 'public' },
          text: '{"ok":true}',
        }),
      }),
    );
    expect(metricsBad.blockers).toEqual(
      expect.arrayContaining([
        'PROBE:health_metrics:CONTENT_TYPE_INVALID',
        'PROBE:health_metrics:CACHE_CONTROL_INVALID',
        'PROBE:health_metrics:RIDES_SERIES_MISSING',
      ]),
    );

    const serviceabilityBad = evaluate(
      makeInput({
        probes: replaceProbe(validProbes(), 'public_rides_serviceability', {
          headers: {},
          json: { serviceable: 'yes' },
        }),
      }),
    );
    expect(serviceabilityBad.blockers).toEqual(
      expect.arrayContaining([
        'PROBE:public_rides_serviceability:API_VERSION_MISSING',
        'PROBE:public_rides_serviceability:CORRELATION_ID_MISSING',
        'PROBE:public_rides_serviceability:BODY_INVALID',
      ]),
    );

    const unauthBad = evaluate(
      makeInput({
        probes: replaceProbe(validProbes(), 'portal_rides_unauthorized', { status: 200 }),
      }),
    );
    expect(unauthBad.blockers).toContain('PROBE:portal_rides_unauthorized:NOT_DENIED:200');

    const authOptionalBad = evaluate(
      makeInput({
        probes: [
          ...validProbes(),
          {
            id: 'rider_me_authenticated',
            status: 200,
            json: { riderId: '', phoneMasked: '9876543210' },
          },
          { id: 'admin_rides_live_authenticated', status: 503, json: {} },
        ],
      }),
    );
    expect(authOptionalBad.blockers).toEqual(
      expect.arrayContaining([
        'PROBE:rider_me_authenticated:RIDER_ID_MISSING',
        'PROBE:rider_me_authenticated:PHONE_NOT_MASKED',
        'PROBE:admin_rides_live_authenticated:STATUS:503',
      ]),
    );
  });

  it('marks local fixture runs explicitly and never counts them as deployed-environment verification', () => {
    const localBase = 'http://127.0.0.1:4010';
    const fixtureResult = evaluate(makeInput({ baseUrl: localBase }), { localFixtureOnly: true });
    expect(fixtureResult.ok).toBe(true);
    expect(fixtureResult.blockers).toEqual([]);
    expect(fixtureResult.localFixtureOnly).toBe(true);
    expect(fixtureResult.deployedEnvironmentVerified).toBe(false);
    expect(fixtureResult.summary.localFixtureOnly).toBe(true);

    const localWithoutFlag = evaluate(makeInput({ baseUrl: localBase }));
    expect(localWithoutFlag.ok).toBe(false);
    expect(localWithoutFlag.blockers).toEqual(
      expect.arrayContaining(['BASE_URL_INSECURE', 'BASE_URL_LOCAL_NOT_ALLOWED']),
    );

    const publicAsFixture = evaluate(makeInput({ baseUrl: BASE_URL }), { localFixtureOnly: true });
    expect(publicAsFixture.ok).toBe(false);
    expect(publicAsFixture.blockers).toContain('LOCAL_FIXTURE_REQUIRES_LOCAL_BASE_URL');
    expect(publicAsFixture.deployedEnvironmentVerified).toBe(false);
  });
});
