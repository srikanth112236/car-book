import { Body, Controller, Get, HttpCode, Post, Query, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideServiceabilityRequestDto } from '../contracts/ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideServiceabilityService } from './ride-serviceability.service';
import { RideZonesService } from './ride-zones.service';

/**
 * Public route/zone serviceability endpoint (Phase 1.5).
 * POST /api/v1/public/rides/serviceability -> 200 with
 * RideServiceabilityResponseDto (serviceable true/false + explicit reasonCode,
 * routing provider road distance/ETA labelled approximate vs road).
 * Optional ?companyId= narrows multi-tenant lookup.
 */
@ApiTags('rides-public')
@UseGuards(RidesFeatureGuard)
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseInterceptors(RideContractHeadersInterceptor)
@Controller('public/rides')
export class RideServiceabilityController {
  constructor(
    private readonly serviceability: RideServiceabilityService,
    private readonly zones: RideZonesService,
  ) {}

  @Public()
  @Throttle({ auth: { limit: 60, ttl: 60000 } })
  @Get('serviceability')
  checkPoint(
    @Query('companyId') companyId?: string,
    @Query('lat') lat?: string,
    @Query('lng') lng?: string,
    @Query('pincode') pincode?: string,
  ) {
    const parsedLat = lat !== undefined && lat !== '' ? Number(lat) : undefined;
    const parsedLng = lng !== undefined && lng !== '' ? Number(lng) : undefined;
    return this.zones.checkPublicServiceability({
      companyId: companyId || undefined,
      lat: parsedLat !== undefined && Number.isFinite(parsedLat) ? parsedLat : undefined,
      lng: parsedLng !== undefined && Number.isFinite(parsedLng) ? parsedLng : undefined,
      pincode: pincode || undefined,
    });
  }

  @Public()
  @Throttle({ auth: { limit: 60, ttl: 60000 } })
  @Post('serviceability')
  @HttpCode(200)
  check(@Body() dto: RideServiceabilityRequestDto, @Query('companyId') companyId?: string) {
    return this.serviceability.check(dto, { companyId: companyId || undefined });
  }
}
