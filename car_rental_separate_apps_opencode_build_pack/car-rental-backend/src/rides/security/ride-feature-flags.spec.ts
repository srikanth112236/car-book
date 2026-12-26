import { ExecutionContext, ServiceUnavailableException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RIDE_ERROR_CODES, RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import {
  RIDE_FEATURE_FLAG_KEY,
  RequireRideFlag,
  RidesFeatureGuard,
  isRideFeatureEnabled,
  parseRideFlag,
  resolveRideFeatureFlags,
} from './rides-feature-flags';
import { RideRiderBearerGuard } from './ride-rider-auth';
import { RiderBearerGuard } from '../../delivery/riders/rider-bearer.guard';

const ALL_FLAG_KEYS = Object.values(RIDES_FEATURE_FLAGS);

class SampleController {
  @RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
  flagged() {}

  unflagged() {}

  @RequireRideFlag('RIDES_UNKNOWN_FLAG')
  unknownFlag() {}
}

@RequireRideFlag(RIDES_FEATURE_FLAGS.cashMode)
class CashController {
  handler() {}

  @RequireRideFlag(RIDES_FEATURE_FLAGS.pass)
  passHandler() {}
}

function ctxFor(handler: unknown, cls: unknown): ExecutionContext {
  return { getHandler: () => handler, getClass: () => cls } as unknown as ExecutionContext;
}

describe('local rides feature flags + guard (Phase 0.5)', () => {
  const saved: Record<string, string | undefined> = {};
  const guard = new RidesFeatureGuard(new Reflector());

  beforeEach(() => {
    for (const key of ALL_FLAG_KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ALL_FLAG_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it('parses only recognized truthy values as enabled and defaults everything off', () => {
    expect(['1', 'true', 'TRUE', ' yes ', 'On'].map(parseRideFlag)).toEqual([true, true, true, true, true]);
    expect(['0', 'false', 'no', 'off', '', 'invalid', null, undefined, 2, {}].map(parseRideFlag)).toEqual(
      new Array(10).fill(false),
    );
    expect(resolveRideFeatureFlags({})).toEqual({
      ridesEnabled: false,
      cashMode: false,
      splitSettlement: false,
      pass: false,
      passAutopay: false,
      instantPayout: false,
      referrals: false,
      scheduled: false,
      splitFare: false,
      combinedParcel: false,
      advances: false,
      supportSla: false,
      loyaltyStreaks: false,
    });
  });

  it('resolves each env flag independently', () => {
    const flags = resolveRideFeatureFlags({
      RIDES_ENABLED: 'true',
      RIDES_CASH_MODE_ENABLED: 'false',
      RIDES_SPLIT_SETTLEMENT_ENABLED: '1',
      RIDES_PASS_ENABLED: 'yes',
      RIDES_INSTANT_PAYOUT_ENABLED: 'maybe',
    });
    expect(flags).toEqual({
      ridesEnabled: true,
      cashMode: false,
      splitSettlement: true,
      pass: true,
      passAutopay: false,
      instantPayout: false,
      referrals: false,
      scheduled: false,
      splitFare: false,
      combinedParcel: false,
      advances: false,
      supportSla: false,
      loyaltyStreaks: false,
    });
    expect(isRideFeatureEnabled(RIDES_FEATURE_FLAGS.ridesEnabled, { RIDES_ENABLED: 'on' })).toBe(true);
    expect(isRideFeatureEnabled(RIDES_FEATURE_FLAGS.cashMode, { RIDES_ENABLED: 'true' })).toBe(false);
    expect(isRideFeatureEnabled('NOT_A_FLAG', { RIDES_ENABLED: 'true' })).toBe(false);
  });

  it('allows handlers without flag metadata and denies disabled flags with 503 RIDES_DISABLED', () => {
    expect(guard.canActivate(ctxFor(SampleController.prototype.unflagged, SampleController))).toBe(true);

    expect(() => guard.canActivate(ctxFor(SampleController.prototype.flagged, SampleController))).toThrow(
      ServiceUnavailableException,
    );
    try {
      guard.canActivate(ctxFor(SampleController.prototype.flagged, SampleController));
    } catch (error) {
      const response = (error as ServiceUnavailableException).getResponse() as Record<string, any>;
      expect(response.code).toBe('RIDES_DISABLED');
      expect(response.flag).toBe(RIDES_FEATURE_FLAGS.ridesEnabled);
      expect(response.message).toContain(RIDE_ERROR_CODES.RIDES_DISABLED.message);
    }
  });

  it('allows flagged routes when enabled and reads env at call time', () => {
    process.env.RIDES_ENABLED = 'true';
    expect(guard.canActivate(ctxFor(SampleController.prototype.flagged, SampleController))).toBe(true);
    delete process.env.RIDES_ENABLED;
    expect(() => guard.canActivate(ctxFor(SampleController.prototype.flagged, SampleController))).toThrow(
      ServiceUnavailableException,
    );
  });

  it('honours class-level flags with method-level overrides and denies unknown flags', () => {
    // Class CashController requires RIDES_CASH_MODE_ENABLED; cash is off by default.
    expect(() => guard.canActivate(ctxFor(CashController.prototype.handler, CashController))).toThrow(
      ServiceUnavailableException,
    );
    process.env.RIDES_CASH_MODE_ENABLED = 'true';
    expect(guard.canActivate(ctxFor(CashController.prototype.handler, CashController))).toBe(true);

    // Method-level RIDES_PASS_ENABLED overrides the class cash flag.
    process.env.RIDES_PASS_ENABLED = 'true';
    expect(guard.canActivate(ctxFor(CashController.prototype.passHandler, CashController))).toBe(true);
    process.env.RIDES_PASS_ENABLED = 'false';
    expect(() => guard.canActivate(ctxFor(CashController.prototype.passHandler, CashController))).toThrow(
      ServiceUnavailableException,
    );

    // Unknown flag metadata is always denied.
    expect(() => guard.canActivate(ctxFor(SampleController.prototype.unknownFlag, SampleController))).toThrow(
      ServiceUnavailableException,
    );
    expect(RIDE_FEATURE_FLAG_KEY).toBe('rideFeatureFlag');
  });

  it('reuses the existing rider bearer guard for the rides rider namespace', () => {
    expect(RideRiderBearerGuard).toBe(RiderBearerGuard);
  });
});
