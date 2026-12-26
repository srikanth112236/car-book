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
  CurrentRideCustomer,
  RideCustomerBearerGuard,
  type RideCustomerPrincipal,
} from '../security/ride-customer-auth';
import { RideReferralService } from './referral.service';

/**
 * Customer referrals (P1.2).
 * GET  /api/v1/portal/rewards/referrals        - my code, share payload, invited/rewarded events
 * POST /api/v1/portal/rewards/referrals/apply  - attach a referrer code (idempotent)
 * POST /api/v1/portal/rewards/referrals/share  - code + wheelhouse://invite deep link
 */
@ApiTags('rides-pass')
@ApiBearerAuth('customerBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.referrals)
@UseGuards(RidesFeatureGuard, RideCustomerBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('portal/rewards/referrals')
export class RideReferralCustomerController {
  constructor(private readonly referrals: RideReferralService) {}

  @Get()
  getMine(@CurrentRideCustomer() customer: RideCustomerPrincipal) {
    return this.referrals.getSummary({
      companyId: customer.companyId,
      ownerType: 'customer',
      ownerId: customer.customerId,
    });
  }

  @Post('apply')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  apply(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Body() dto: RideReferralApplyRequestDto,
  ) {
    return this.referrals.applyReferral(
      { companyId: customer.companyId, refereeType: 'customer', refereeId: customer.customerId },
      dto,
      { actorId: customer.customerId },
    );
  }

  @Post('share')
  @HttpCode(200)
  share(@CurrentRideCustomer() customer: RideCustomerPrincipal) {
    return this.referrals.getShare({
      companyId: customer.companyId,
      ownerType: 'customer',
      ownerId: customer.customerId,
    });
  }
}
