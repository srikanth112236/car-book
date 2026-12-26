import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import {
  RideCombinedCreateRequestDto,
  RideCombinedQuoteRequestDto,
} from '../contracts/ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideCustomer,
  RideCustomerBearerGuard,
  type RideCustomerPrincipal,
} from '../security/ride-customer-auth';
import { RideCombinedService } from './ride-combined.service';

/**
 * Local Rides combined Ride + Parcel customer endpoints (P2.2).
 *
 * POST /portal/rides/combined/quote    - bundle ride + parcel quotes + breakdown
 * POST /portal/rides/combined          - create both legs + link + start combined dispatch
 * GET  /portal/rides/:id/combined      - combined status/steps/breakdown/tracking
 * POST /portal/rides/:id/combined/cancel - pre-pickup cancel under combined policy
 *
 * Customer bearer only; mutation/quote routes gated by RIDES_COMBINED_PARCEL_ENABLED.
 */
@ApiTags('rides-combined')
@ApiBearerAuth('customerBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideCustomerBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('portal/rides')
export class RideCombinedController {
  constructor(private readonly combined: RideCombinedService) {}

  @Post('combined/quote')
  @HttpCode(200)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.combinedParcel)
  quote(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Body() dto: RideCombinedQuoteRequestDto,
  ) {
    return this.combined.quote(customer, dto as Record<string, any>);
  }

  @Post('combined')
  @HttpCode(201)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.combinedParcel)
  @UseInterceptors(RideIdempotencyInterceptor)
  create(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Body() dto: RideCombinedCreateRequestDto,
  ) {
    return this.combined.create(customer, dto as Record<string, any>);
  }

  @Get(':id/combined')
  get(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') rideId: string,
  ) {
    return this.combined.getCombined(customer, rideId);
  }

  @Post(':id/combined/cancel')
  @HttpCode(200)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.combinedParcel)
  @UseInterceptors(RideIdempotencyInterceptor)
  cancel(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') rideId: string,
  ) {
    return this.combined.cancelCombined(customer, rideId);
  }
}
