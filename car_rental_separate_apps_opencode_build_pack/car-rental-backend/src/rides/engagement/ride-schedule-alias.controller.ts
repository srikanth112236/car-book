import {
  Body,
  Controller,
  Header,
  HttpCode,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideEngagementScheduleRequestDto } from '../contracts/ride-engagement.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideCustomer,
  RideCustomerBearerGuard,
  type RideCustomerPrincipal,
} from '../security/ride-customer-auth';
import { RideCreateService } from '../rides/ride-create.service';

/**
 * Compatibility alias for the requested `POST /api/v1/rides/schedule` path.
 * The canonical rides-contract route is `POST /api/v1/portal/rides/schedule`
 * (customer-bearer namespace isolation); both call the same service.
 */
@ApiTags('rides-customer')
@ApiBearerAuth('customerBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideCustomerBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('rides')
export class RideScheduleAliasController {
  constructor(private readonly createService: RideCreateService) {}

  @Post('schedule')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(RideIdempotencyInterceptor)
  schedule(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Body() dto: RideEngagementScheduleRequestDto,
  ) {
    return this.createService.scheduleRide(customer, dto);
  }
}
