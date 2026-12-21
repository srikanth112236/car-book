import { Controller, Get, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RIDE_PASS_DEFAULTS } from '../contracts/ride-money.rules';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import {
  RequireRideFlag,
  RidesFeatureGuard,
  isRideFeatureEnabled,
} from '../security/rides-feature-flags';
import {
  RIDE_PASS_PLAN_BOUNDS,
  RIDE_PASS_PLAN_ENV,
  RIDE_PASS_PLAN_ID_DEFAULT,
  RIDE_PASS_PLAN_NAME,
  resolveRidePassPlanConfig,
} from './ride-pass.rules';

/**
 * Local Rides admin pass plan configuration view (Phase 7.3).
 *
 * GET /api/v1/admin/rides/pass/config - read-only resolved plan config
 * (locked defaults + clamped RIDE_PASS_* env overrides), defaults, bounds and
 * env key map. There is deliberately no admin write path in v1: plan config
 * is environment-managed and snapshotted onto each pass row/order, so editing
 * requires changing environment variables and restarting/redeploying.
 */
@ApiTags('rides-admin')
@ApiBearerAuth()
@RequirePermissions('rides.settlements.manage')
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('admin/rides/pass')
export class RidePassAdminController {
  @Get('config')
  config() {
    const env = process.env;
    const plan = resolveRidePassPlanConfig(env);
    return {
      source: 'environment',
      editable: false,
      featureFlag: RIDES_FEATURE_FLAGS.pass,
      passEnabled: isRideFeatureEnabled(RIDES_FEATURE_FLAGS.pass, env),
      ridesEnabled: isRideFeatureEnabled(RIDES_FEATURE_FLAGS.ridesEnabled, env),
      plan,
      defaults: {
        planId: RIDE_PASS_PLAN_ID_DEFAULT,
        planName: RIDE_PASS_PLAN_NAME,
        currency: 'INR',
        billingPeriodMonths: 1,
        ...RIDE_PASS_DEFAULTS,
      },
      envKeys: { ...RIDE_PASS_PLAN_ENV },
      bounds: { ...RIDE_PASS_PLAN_BOUNDS },
      disclosure:
        'Plan config is environment-managed (RIDE_PASS_* variables) and read-only here. Changing values requires an environment update and restart/redeploy; existing pass snapshots keep their locked plan values. No admin write path exists in v1.',
    };
  }
}
