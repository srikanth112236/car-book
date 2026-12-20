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
import { Public } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideCancelRequestDto } from '../contracts/ride.dto';
import { RideOfferDeclineDto } from '../contracts/rider-ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideRider,
  RideRiderBearerGuard,
  type RideRiderPrincipal,
} from '../security/ride-rider-auth';
import { RideAcceptService } from '../dispatch/ride-accept.service';
import { RideRiderService } from '../dispatch/ride-rider.service';
import { RideCancelService } from './ride-cancel.service';
import { toRideAssignmentDto } from './ride-view';

/**
 * Local Rides rider workspace controller (Phase 2.3).
 * GET  /api/v1/rider/rides/offers
 * POST /api/v1/rider/rides/offers/:id/accept (atomic three-layer lock)
 * POST /api/v1/rider/rides/offers/:id/decline
 * GET  /api/v1/rider/rides/active
 * POST /api/v1/rider/rides/:id/cancel
 * Rider-namespace bearer only + RIDES_ENABLED; mutations require Idempotency-Key.
 */
@ApiTags('rides-rider')
@ApiBearerAuth('riderBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideRiderBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Controller('rider/rides')
export class RideRiderController {
  constructor(
    private readonly acceptService: RideAcceptService,
    private readonly riderService: RideRiderService,
    private readonly cancelService: RideCancelService,
  ) {}

  @Get('offers')
  listOffers(@CurrentRideRider() rider: RideRiderPrincipal) {
    return this.riderService.listOffers(rider);
  }

  @Post('offers/:id/accept')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  async accept(@CurrentRideRider() rider: RideRiderPrincipal, @Param('id') id: string) {
    const result = await this.acceptService.acceptOffer({
      companyId: rider.companyId,
      riderId: rider.riderId,
      offerId: id,
      ...(rider.deviceId ? { deviceId: rider.deviceId } : {}),
    });
    return toRideAssignmentDto(result.assignment, result.ride, {
      leaseToken: result.lease.token,
      leaseExpiresAt: result.lease.expiresAt,
    });
  }

  @Post('offers/:id/decline')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  decline(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideOfferDeclineDto,
  ) {
    return this.riderService.declineOffer(rider, id, dto);
  }

  @Get('active')
  active(@CurrentRideRider() rider: RideRiderPrincipal) {
    return this.riderService.getActiveRide(rider);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  cancel(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideCancelRequestDto,
  ) {
    return this.cancelService.cancelByRider(rider, id, dto);
  }
}
