import {
  Body,
  Controller,
  Get,
  Headers,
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
  RideAdvanceAcceptRequestDto,
  RideAdvanceCreateOfferRequestDto,
  RideAdvanceRepayRequestDto,
} from '../contracts/ride-advance.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideRider,
  RideRiderBearerGuard,
  type RideRiderPrincipal,
} from '../security/ride-rider-auth';
import { RideAdvanceService } from './ride-advance.service';

/**
 * Local Rides captain earnings-linked advances endpoints (P2.3).
 *
 * GET  /rider/rides/advances                         - eligibility + offer preview + history
 * POST /rider/rides/advances/offer                   - create/replay locked offer terms
 * GET  /rider/rides/advances/:advanceId              - single advance + ledger reconciliation
 * POST /rider/rides/advances/:advanceId/accept       - explicit consent + disbursement
 * POST /rider/rides/advances/:advanceId/repay        - repay next/specific installment
 *
 * Rider bearer only; gated by RIDES_RIDER_ADVANCES_ENABLED. No advance is
 * disbursed without literal `consentGranted: true` and the recorded disclosure
 * version; provider failures leave the offer unchanged and fail closed.
 */
@ApiTags('rides-advances')
@ApiBearerAuth('riderBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideRiderBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 180, ttl: 60000 } })
@Controller('rider/rides/advances')
export class RideAdvanceController {
  constructor(private readonly advances: RideAdvanceService) {}

  @Get()
  @RequireRideFlag(RIDES_FEATURE_FLAGS.advances)
  overview(@CurrentRideRider() rider: RideRiderPrincipal) {
    return this.advances.getOverview(rider);
  }

  @Post('offer')
  @HttpCode(201)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.advances)
  @UseInterceptors(RideIdempotencyInterceptor)
  createOffer(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Body() dto: RideAdvanceCreateOfferRequestDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.advances.createOffer(rider, dto ?? {}, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
  }

  @Get(':advanceId')
  @RequireRideFlag(RIDES_FEATURE_FLAGS.advances)
  get(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('advanceId') advanceId: string,
  ) {
    return this.advances.getAdvance(rider, advanceId);
  }

  @Post(':advanceId/accept')
  @HttpCode(200)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.advances)
  @UseInterceptors(RideIdempotencyInterceptor)
  accept(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('advanceId') advanceId: string,
    @Body() dto: RideAdvanceAcceptRequestDto,
  ) {
    return this.advances.acceptOffer(rider, advanceId, dto ?? {});
  }

  @Post(':advanceId/repay')
  @HttpCode(200)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.advances)
  @UseInterceptors(RideIdempotencyInterceptor)
  repay(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('advanceId') advanceId: string,
    @Body() dto: RideAdvanceRepayRequestDto,
  ) {
    return this.advances.repayInstallment(rider, advanceId, dto ?? {});
  }
}
