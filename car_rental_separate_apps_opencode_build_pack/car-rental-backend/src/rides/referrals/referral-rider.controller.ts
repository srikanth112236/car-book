import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideReferralApplyRequestDto } from '../contracts/rider-ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideRider,
  RideRiderBearerGuard,
  type RideRiderPrincipal,
} from '../security/ride-rider-auth';
import { RideReferralService } from './referral.service';

/**
 * Captain referrals (P1.2).
 * GET  /api/v1/rider/rides/referrals        - my code, share payload, invited/rewarded events
 * POST /api/v1/rider/rides/referrals/apply  - attach a referrer code (idempotent)
 * POST /api/v1/rider/rides/referrals/share  - code + wheelhouse-captain://invite deep link
 */
@ApiTags('rides-rider')
@ApiBearerAuth('riderBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.referrals)
@UseGuards(RidesFeatureGuard, RideRiderBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('rider/rides/referrals')
export class RideReferralRiderController {
  constructor(private readonly referrals: RideReferralService) {}

  @Get()
  getMine(@CurrentRideRider() rider: RideRiderPrincipal) {
    return this.referrals.getSummary({
      companyId: rider.companyId,
      ownerType: 'captain',
      ownerId: rider.riderId,
    });
  }

  @Post('apply')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  apply(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Body() dto: RideReferralApplyRequestDto,
  ) {
    return this.referrals.applyReferral(
      { companyId: rider.companyId, refereeType: 'captain', refereeId: rider.riderId },
      dto,
      { actorId: rider.riderId },
    );
  }

  @Post('share')
  @HttpCode(200)
  share(@CurrentRideRider() rider: RideRiderPrincipal) {
    return this.referrals.getShare({
      companyId: rider.companyId,
      ownerType: 'captain',
      ownerId: rider.riderId,
    });
  }
}
