import { Body, Controller, Headers, HttpCode, Optional, Post, Query, UseGuards, UseInterceptors } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideQuoteRequestDto } from '../contracts/ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { tryResolveRideCustomerFromAuthorization } from '../security/ride-customer-auth';
import { RideQuotesService } from './ride-quotes.service';

/**
 * Public Local Rides quote endpoint (Phase 1.4).
 * POST /api/v1/public/rides/quote -> 200 RideQuoteResponseDto with itemized
 * paise fare breakdown + HMAC signed single-use quote token (TTL 300s default,
 * max 600s). Optional ?companyId= narrows multi-tenant lookup.
 *
 * Phase 6.2: when a valid customer bearer token accompanies the public quote
 * request, the active WheelHouse Pass fee-waiver quota is evaluated and the
 * quote is bound to that customer (the public path without a token is
 * unchanged). Create-ride re-checks and consumes the entitlement atomically.
 */
@ApiTags('rides-public')
@UseGuards(RidesFeatureGuard)
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseInterceptors(RideContractHeadersInterceptor)
@Controller('public/rides')
export class RideQuoteController {
  constructor(
    private readonly quotes: RideQuotesService,
    private readonly jwt: JwtService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  @Public()
  @Throttle({ auth: { limit: 120, ttl: 60000 } })
  @Post('quote')
  @HttpCode(200)
  async createQuote(
    @Body() dto: RideQuoteRequestDto,
    @Query('companyId') companyId?: string,
    @Headers('authorization') authorization?: string,
  ) {
    const customer = await tryResolveRideCustomerFromAuthorization(
      authorization,
      this.jwt,
      this.config,
    );
    return this.quotes.createQuote(dto, {
      companyId: companyId || undefined,
      ...(customer ? { customer: { companyId: customer.companyId, customerId: customer.customerId } } : {}),
    });
  }
}
