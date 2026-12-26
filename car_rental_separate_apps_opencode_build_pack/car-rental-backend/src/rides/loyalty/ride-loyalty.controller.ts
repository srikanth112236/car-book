import { Controller, Get, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideCustomer,
  RideCustomerBearerGuard,
  type RideCustomerPrincipal,
} from '../security/ride-customer-auth';
import {
  CurrentRideRider,
  RideRiderBearerGuard,
  type RideRiderPrincipal,
} from '../security/ride-rider-auth';
import { RideLoyaltyService } from './ride-loyalty.service';

/**
 * Customer loyalty streaks/tier/perks snapshot (P2.5).
 * GET /api/v1/portal/rewards/loyalty
 */
@ApiTags('rides-loyalty')
@ApiBearerAuth('customerBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideCustomerBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('portal/rewards')
export class RideLoyaltyCustomerController {
  constructor(private readonly loyalty: RideLoyaltyService) {}

  @Get('loyalty')
  @RequireRideFlag(RIDES_FEATURE_FLAGS.loyaltyStreaks)
  getLoyalty(@CurrentRideCustomer() customer: RideCustomerPrincipal) {
    return this.loyalty.getCustomerSnapshot(customer);
  }
}

/**
 * Captain loyalty streaks/tier/perks snapshot (P2.5).
 * GET /api/v1/rider/rides/loyalty
 */
@ApiTags('rides-loyalty')
@ApiBearerAuth('riderBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideRiderBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('rider/rides')
export class RideLoyaltyRiderController {
  constructor(private readonly loyalty: RideLoyaltyService) {}

  @Get('loyalty')
  @RequireRideFlag(RIDES_FEATURE_FLAGS.loyaltyStreaks)
  getLoyalty(@CurrentRideRider() rider: RideRiderPrincipal) {
    return this.loyalty.getCaptainSnapshot(rider);
  }
}
