import {
  Controller,
  Get,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { PageQueryDto } from '../contracts/common.dto';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideCustomer,
  RideCustomerBearerGuard,
  type RideCustomerPrincipal,
} from '../security/ride-customer-auth';
import { CustomerCashbackService } from '../../delivery/rewards/customer-cashback.service';
import { CustomerDiscountService } from '../../delivery/rewards/customer-discount.service';

/**
 * Customer monthly cashback rewards endpoints (Phase 4).
 *
 * GET /api/v1/portal/rewards            - month progress, tier matrix, wallet, totals
 * GET /api/v1/portal/rewards/cashback   - paginated monthly wallet history
 *
 * Customer bearer only + RIDES_ENABLED; tenant/customer scoped from the JWT.
 */
@ApiTags('rides-pass')
@ApiBearerAuth('customerBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideCustomerBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 240, ttl: 60000 } })
@Controller('portal/rewards')
export class CustomerRewardsController {
  constructor(
    private readonly cashback: CustomerCashbackService,
    private readonly discount: CustomerDiscountService,
  ) {}

  @Get()
  async getRewards(@CurrentRideCustomer() customer: RideCustomerPrincipal) {
    const [legacy, discount] = await Promise.all([
      this.cashback.getSnapshot(customer),
      this.discount.getSnapshot(customer),
    ]);
    return { ...legacy, discount };
  }

  @Get('discounts')
  getDiscounts(@CurrentRideCustomer() customer: RideCustomerPrincipal) {
    return this.discount.getSnapshot(customer);
  }

  @Get('discounts/history')
  getDiscountHistory(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Query() query: PageQueryDto,
  ) {
    return this.discount.getDiscountHistory(customer, query);
  }

  @Get('cashback')
  getCashbackHistory(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Query() query: PageQueryDto,
  ) {
    return this.cashback.getCashbackHistory(customer, query);
  }
}
