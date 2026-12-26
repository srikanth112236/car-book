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
  RideCallSessionRequestDto,
  RideChatMessageRequestDto,
  RideRateRequestDto,
  RideSosRequestDto,
} from '../contracts/ride.dto';
import { RideSmoothDriverSignalRequestDto } from '../contracts/rider-ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideRider,
  RideRiderBearerGuard,
  type RideRiderPrincipal,
} from '../security/ride-rider-auth';
import { RideCommunicationService } from './ride-communication.service';
import { RideFeedbackService } from './ride-feedback.service';
import { RideSafetyService } from './ride-safety.service';

/**
 * Local Rides rider safety/communication controller (Phase 6.5).
 *
 * GET/POST /rider/rides/:id/chat
 * POST /rider/rides/:id/call-session, /sos, /smooth-driver-signals
 */
@ApiTags('rides-rider')
@ApiBearerAuth('riderBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideRiderBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 240, ttl: 60000 } })
@Controller('rider/rides')
export class RideSafetyRiderController {
  constructor(
    private readonly communication: RideCommunicationService,
    private readonly safety: RideSafetyService,
    private readonly feedback: RideFeedbackService,
  ) {}

  @Get(':id/chat')
  getChat(@CurrentRideRider() rider: RideRiderPrincipal, @Param('id') id: string) {
    return this.communication.getRiderThread(rider, id);
  }

  @Post(':id/chat')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  sendChat(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideChatMessageRequestDto,
  ) {
    return this.communication.sendRiderMessage(rider, id, dto);
  }

  @Post(':id/call-session')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  createCallSession(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideCallSessionRequestDto,
  ) {
    return this.communication.createRiderCallSession(rider, id, dto);
  }

  @Post(':id/sos')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  raiseSos(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideSosRequestDto,
  ) {
    return this.safety.raiseRiderSos(rider, id, dto);
  }

  @Post(':id/rate-customer')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  rateCustomer(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideRateRequestDto,
  ) {
    return this.feedback.rateCustomer(rider, id, dto);
  }

  @Post(':id/smooth-driver-signals')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  ingestSmoothDriverSignals(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideSmoothDriverSignalRequestDto,
  ) {
    return this.feedback.ingestSmoothDriverSignals(rider, id, dto);
  }
}
