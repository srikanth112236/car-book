import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RidePenaltyAppealDto, RidePenaltyListQueryDto } from '../contracts/rider-ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideRider,
  RideRiderBearerGuard,
  type RideRiderPrincipal,
} from '../security/ride-rider-auth';
import { RidePenaltyService } from './ride-penalty.service';

/**
 * Local Rides rider penalty + appeal endpoints (Phase 6.3).
 *
 * GET  /api/v1/rider/rides/penalties             - own driver penalties + appeal state
 * POST /api/v1/rider/rides/penalties/{id}/appeal - file an appeal (applied -> appealed)
 *
 * Rider-namespace bearer only + RIDES_ENABLED; appeal requires Idempotency-Key.
 */
@ApiTags('rides-rider')
@ApiBearerAuth('riderBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideRiderBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 240, ttl: 60000 } })
@Controller('rider/rides')
export class RidePenaltyRiderController {
  constructor(private readonly penalties: RidePenaltyService) {}

  @Get('penalties')
  list(@CurrentRideRider() rider: RideRiderPrincipal, @Query() query: RidePenaltyListQueryDto) {
    return this.penalties.listRiderPenalties(rider, query as Record<string, any>);
  }

  @Post('penalties/:id/appeal')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  appeal(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RidePenaltyAppealDto,
  ) {
    return this.penalties.appealPenalty(rider, id, dto as Record<string, any>);
  }
}
