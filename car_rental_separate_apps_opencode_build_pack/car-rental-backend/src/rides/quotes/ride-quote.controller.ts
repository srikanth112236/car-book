import { Body, Controller, HttpCode, Post, Query, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideQuoteRequestDto } from '../contracts/ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideQuotesService } from './ride-quotes.service';

/**
 * Public Local Rides quote endpoint (Phase 1.4).
 * POST /api/v1/public/rides/quote -> 200 RideQuoteResponseDto with itemized
 * paise fare breakdown + HMAC signed single-use quote token (TTL 300s default,
 * max 600s). Optional ?companyId= narrows multi-tenant lookup.
 */
@ApiTags('rides-public')
@UseGuards(RidesFeatureGuard)
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseInterceptors(RideContractHeadersInterceptor)
@Controller('public/rides')
export class RideQuoteController {
  constructor(private readonly quotes: RideQuotesService) {}

  @Public()
  @Throttle({ auth: { limit: 120, ttl: 60000 } })
  @Post('quote')
  @HttpCode(200)
  createQuote(@Body() dto: RideQuoteRequestDto, @Query('companyId') companyId?: string) {
    return this.quotes.createQuote(dto, { companyId: companyId || undefined });
  }
}
