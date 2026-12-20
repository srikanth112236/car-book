import { BadRequestException } from '@nestjs/common';
import {
  RIDE_ABUSE_OVERRIDE_RATE_BPS,
  RIDE_ONLINE_POLICY_ENV,
  effectiveRidePaymentPolicyLabel,
  evaluateRideCompliancePolicy,
  evaluateRideRollingOnlinePolicy,
  isOnlineOnlyPolicy,
  normalizeRidePaymentPolicy,
  normalizeSlabOverrideRateBps,
  resolveCommissionRateBps,
  resolveEffectiveRidePaymentPolicy,
  resolveRideDuesCaps,
  resolveRideOnlinePolicyConfig,
  ridePaymentPolicyLabel,
} from './rider-compliance.rules';

function errorResponse(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('rider compliance rules (Phase 3.4)', () => {
  it('normalizes FULL/ONLINE_ONLY policy labels and resolves effective override policy', () => {
    expect(normalizeRidePaymentPolicy('FULL')).toBe('standard');
    expect(normalizeRidePaymentPolicy('full')).toBe('standard');
    expect(normalizeRidePaymentPolicy('standard')).toBe('standard');
    expect(normalizeRidePaymentPolicy('ONLINE_ONLY')).toBe('online_only');
    expect(normalizeRidePaymentPolicy('online-only')).toBe('online_only');
    expect(normalizeRidePaymentPolicy('online_only')).toBe('online_only');
    expect(normalizeRidePaymentPolicy('bogus')).toBe('standard');
    expect(ridePaymentPolicyLabel('FULL')).toBe('FULL');
    expect(ridePaymentPolicyLabel('online_only')).toBe('ONLINE_ONLY');
    expect(effectiveRidePaymentPolicyLabel({ paymentPolicy: 'standard' })).toBe('FULL');
    expect(effectiveRidePaymentPolicyLabel({ paymentPolicy: 'online_only' })).toBe('ONLINE_ONLY');

    expect(isOnlineOnlyPolicy({ paymentPolicy: 'standard' })).toBe(false);
    expect(isOnlineOnlyPolicy({ paymentPolicy: 'FULL' })).toBe(false);
    expect(isOnlineOnlyPolicy({ paymentPolicy: 'ONLINE_ONLY' })).toBe(true);
    expect(isOnlineOnlyPolicy({ paymentPolicy: 'standard', onlineOnlyOverride: true })).toBe(true);
    // Slab/abuse override keeps rider ONLINE_ONLY.
    expect(isOnlineOnlyPolicy({ paymentPolicy: 'standard', slabOverrideRateBps: 1500 })).toBe(true);
    expect(resolveEffectiveRidePaymentPolicy({ paymentPolicy: 'FULL', slabOverrideRateBps: 1500 })).toBe(
      'online_only',
    );
    expect(resolveEffectiveRidePaymentPolicy({ paymentPolicy: 'FULL' })).toBe('standard');
    expect(normalizeSlabOverrideRateBps(1500)).toBe(1500);
    expect(normalizeSlabOverrideRateBps('')).toBeUndefined();
    expect(normalizeSlabOverrideRateBps(-1)).toBeUndefined();
    expect(normalizeSlabOverrideRateBps(10001)).toBeUndefined();
    expect(normalizeSlabOverrideRateBps(1.5)).toBeUndefined();
    expect(resolveCommissionRateBps(1200, 1500)).toBe(1500);
    expect(resolveCommissionRateBps(1200, undefined)).toBe(1200);
    expect(RIDE_ABUSE_OVERRIDE_RATE_BPS).toBe(1500);
  });

  it('resolves rolling online window config from env with safe clamps', () => {
    expect(resolveRideOnlinePolicyConfig({})).toEqual({
      windowRides: 10,
      minSampleRides: 10,
      minOnlineSharePct: 40,
      recoveryHysteresisPct: 45,
    });
    expect(
      resolveRideOnlinePolicyConfig({
        [RIDE_ONLINE_POLICY_ENV.windowRides]: '5',
        [RIDE_ONLINE_POLICY_ENV.minSampleRides]: '4',
        [RIDE_ONLINE_POLICY_ENV.minOnlineSharePct]: '60',
        [RIDE_ONLINE_POLICY_ENV.recoveryHysteresisPct]: '70',
      }),
    ).toEqual({ windowRides: 5, minSampleRides: 4, minOnlineSharePct: 60, recoveryHysteresisPct: 70 });
    expect(
      resolveRideOnlinePolicyConfig({
        [RIDE_ONLINE_POLICY_ENV.windowRides]: '0',
        [RIDE_ONLINE_POLICY_ENV.minSampleRides]: '999',
        [RIDE_ONLINE_POLICY_ENV.minOnlineSharePct]: '200',
        [RIDE_ONLINE_POLICY_ENV.recoveryHysteresisPct]: '-5',
      }),
    ).toEqual({ windowRides: 1, minSampleRides: 1, minOnlineSharePct: 100, recoveryHysteresisPct: 100 });
    expect(
      resolveRideOnlinePolicyConfig({
        [RIDE_ONLINE_POLICY_ENV.windowRides]: '9999',
        [RIDE_ONLINE_POLICY_ENV.minOnlineSharePct]: 'bad',
      }),
    ).toEqual({ windowRides: 100, minSampleRides: 10, minOnlineSharePct: 40, recoveryHysteresisPct: 45 });
    // recovery cannot go below the entry threshold
    expect(
      resolveRideOnlinePolicyConfig({
        [RIDE_ONLINE_POLICY_ENV.minOnlineSharePct]: '50',
        [RIDE_ONLINE_POLICY_ENV.recoveryHysteresisPct]: '45',
      }).recoveryHysteresisPct,
    ).toBe(50);
  });

  it('evaluates rolling online ratio with min sample, window slicing and 45% hysteresis recovery', () => {
    const modes = (online: number, cash: number) => [
      ...Array.from({ length: online }, () => 'online'),
      ...Array.from({ length: cash }, () => 'cash'),
    ];
    // Below minimum sample: never enforced, remains FULL/standard.
    const belowSample = evaluateRideRollingOnlinePolicy({
      recentPaymentModes: ['cash', 'cash', 'cash', 'cash', 'online'],
      currentlyOnlineOnly: false,
    });
    expect(belowSample).toMatchObject({
      paymentPolicy: 'standard',
      onlineSharePct: 20,
      enforced: false,
      reason: 'minimum_sample_not_reached',
      rollingWindowRides: 5,
    });
    // Exactly 40% stays standard; 30% enters online_only; company_qr counts as online.
    expect(evaluateRideRollingOnlinePolicy({ recentPaymentModes: modes(4, 6) }).paymentPolicy).toBe('standard');
    const enter = evaluateRideRollingOnlinePolicy({ recentPaymentModes: modes(3, 7) });
    expect(enter).toMatchObject({ paymentPolicy: 'online_only', onlineSharePct: 30, reason: 'below_minimum_online_share' });
    const withQr = evaluateRideRollingOnlinePolicy({
      recentPaymentModes: ['company_qr', 'online', 'company_qr', 'company_qr', 'cash', 'cash', 'cash', 'cash', 'cash', 'cash'],
    });
    expect(withQr).toMatchObject({ paymentPolicy: 'standard', onlineSharePct: 40 });
    // Already online_only at 40% does not recover; needs >= 45%.
    expect(
      evaluateRideRollingOnlinePolicy({ recentPaymentModes: modes(4, 6), currentlyOnlineOnly: true }),
    ).toMatchObject({ paymentPolicy: 'online_only', onlineSharePct: 40, reason: 'below_recovery_threshold' });
    expect(
      evaluateRideRollingOnlinePolicy({ recentPaymentModes: modes(5, 5), currentlyOnlineOnly: true }),
    ).toMatchObject({ paymentPolicy: 'standard', onlineSharePct: 50, reason: 'recovered' });
    // Only the first windowRides (newest-first) are considered.
    const windowed = evaluateRideRollingOnlinePolicy({
      recentPaymentModes: ['online', 'online', 'online', 'cash', 'cash', ...Array(10).fill('cash')],
      config: { windowRides: 5, minSampleRides: 5, minOnlineSharePct: 70, recoveryHysteresisPct: 70 },
    });
    expect(windowed).toMatchObject({
      paymentPolicy: 'online_only',
      onlineSharePct: 60,
      rollingWindowRides: 5,
      windowRides: 5,
      minOnlineSharePct: 70,
      recoveryHysteresisPct: 70,
    });
    const configurableEnv = evaluateRideRollingOnlinePolicy({
      recentPaymentModes: ['online', 'online', 'cash', 'cash', 'cash'],
      env: {
        [RIDE_ONLINE_POLICY_ENV.windowRides]: '5',
        [RIDE_ONLINE_POLICY_ENV.minSampleRides]: '5',
        [RIDE_ONLINE_POLICY_ENV.minOnlineSharePct]: '60',
      },
    });
    expect(configurableEnv.paymentPolicy).toBe('online_only');
    // Unknown/invalid modes are ignored for the rolling ratio.
    expect(
      evaluateRideRollingOnlinePolicy({ recentPaymentModes: ['online', 'bogus', 'wallet'], config: { windowRides: 10, minSampleRides: 2 } }),
    ).toMatchObject({ completedRideCount: 1, onlineRideCount: 1, rollingWindowRides: 1 });
  });

  it('resolves soft/hard dues caps by class and honours validated caps overrides', () => {
    expect(resolveRideDuesCaps('BIKE')).toEqual({ softPaise: 10000, hardPaise: 15000 });
    expect(resolveRideDuesCaps('AUTO')).toEqual({ softPaise: 10000, hardPaise: 15000 });
    expect(resolveRideDuesCaps('CAB_MINI')).toEqual({ softPaise: 25000, hardPaise: 35000 });
    expect(resolveRideDuesCaps('CAB_SUV')).toEqual({ softPaise: 25000, hardPaise: 35000 });
    expect(resolveRideDuesCaps('cab_prime', { softPaise: 5000, hardPaise: 9000 })).toEqual({
      softPaise: 5000,
      hardPaise: 9000,
    });
    // Invalid overrides fall back safely to the locked class defaults.
    expect(resolveRideDuesCaps('BIKE', { softPaise: -1, hardPaise: 100 })).toEqual({
      softPaise: 10000,
      hardPaise: 15000,
    });
    expect(resolveRideDuesCaps('BIKE', { softPaise: 9000, hardPaise: 5000 })).toEqual({
      softPaise: 10000,
      hardPaise: 15000,
    });
    expect(resolveRideDuesCaps('BIKE', { softPaise: 5000 })).toEqual({ softPaise: 5000, hardPaise: 15000 });
    expect(() => resolveRideDuesCaps('TRUCK')).toThrow(BadRequestException);
  });

  it('evaluates the shared compliance gate (FULL/ONLINE_ONLY, caps, slab abuse lock, cooldown)', () => {
    const now = new Date('2026-12-20T07:00:00.000Z');
    expect(
      evaluateRideCompliancePolicy({
        vehicleClass: 'CAB_MINI',
        paymentMode: 'cash',
        compliance: { paymentPolicy: 'FULL', duesPaise: 0 },
        now,
      }),
    ).toMatchObject({
      allowed: true,
      effectivePaymentPolicy: 'standard',
      paymentPolicyLabel: 'FULL',
      onlineOnly: false,
      caps: { softPaise: 25000, hardPaise: 35000 },
      warnings: [],
      blockers: [],
    });
    const onlineOnlyCash = evaluateRideCompliancePolicy({
      vehicleClass: 'CAB_MINI',
      paymentMode: 'cash',
      compliance: { paymentPolicy: 'ONLINE_ONLY', duesPaise: 0 },
      now,
    });
    expect(onlineOnlyCash.allowed).toBe(false);
    expect(onlineOnlyCash.blockers.map((b) => b.code)).toEqual(['ONLINE_ONLY_CASH_BLOCKED']);
    expect(onlineOnlyCash.paymentPolicyLabel).toBe('ONLINE_ONLY');
    // ONLINE_ONLY allows online/company QR.
    expect(
      evaluateRideCompliancePolicy({
        vehicleClass: 'CAB_MINI',
        paymentMode: 'company_qr',
        compliance: { paymentPolicy: 'online_only' },
        now,
      }).allowed,
    ).toBe(true);
    // Override and slab/abuse lock both block cash even when stored policy is FULL/standard.
    expect(
      evaluateRideCompliancePolicy({
        vehicleClass: 'BIKE',
        paymentMode: 'cash',
        compliance: { paymentPolicy: 'standard', onlineOnlyOverride: true },
        now,
      }).blockers.map((b) => b.code),
    ).toEqual(['ONLINE_ONLY_CASH_BLOCKED']);
    expect(
      evaluateRideCompliancePolicy({
        vehicleClass: 'BIKE',
        paymentMode: 'cash',
        compliance: { paymentPolicy: 'standard', slabOverrideRateBps: 1500 },
        now,
      }).blockers.map((b) => b.code),
    ).toEqual(['ONLINE_ONLY_CASH_BLOCKED']);

    // Soft warning vs hard block by class.
    const soft = evaluateRideCompliancePolicy({
      vehicleClass: 'BIKE',
      paymentMode: 'online',
      compliance: { duesPaise: 10000 },
      now,
    });
    expect(soft).toMatchObject({ allowed: true, softWarning: true });
    expect(soft.warnings[0]).toContain('10000');
    const hard = evaluateRideCompliancePolicy({
      vehicleClass: 'BIKE',
      paymentMode: 'online',
      compliance: { duesPaise: 15000 },
      now,
    });
    expect(hard.allowed).toBe(false);
    expect(hard.blockers.map((b) => b.code)).toEqual(['DUES_HARD_CAP_EXCEEDED']);

    // Blocked state + cooldown.
    const blocked = evaluateRideCompliancePolicy({
      vehicleClass: 'CAB_MINI',
      paymentMode: 'cash',
      compliance: {
        paymentPolicy: 'online_only',
        duesPaise: 35000,
        blocked: true,
        blockReason: 'fraud',
        cooldownUntil: new Date(now.getTime() + 60_000),
        cooldownReason: 'abuse',
      },
      now,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.blockers.map((b) => b.code)).toEqual([
      'COMPLIANCE_BLOCKED',
      'DUES_HARD_CAP_EXCEEDED',
      'ONLINE_ONLY_CASH_BLOCKED',
      'COOLDOWN_ACTIVE',
    ]);
    expect(blocked.cooldownActive).toBe(true);
    expect(
      evaluateRideCompliancePolicy({
        vehicleClass: 'CAB_MINI',
        compliance: { cooldownUntil: new Date(now.getTime() - 60_000) },
        now,
      }).allowed,
    ).toBe(true);
    expect(() => evaluateRideCompliancePolicy({ vehicleClass: 'TRUCK' })).toThrow(BadRequestException);
  });
});
