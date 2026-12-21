import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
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
  RidePreferencesUpdateDto,
  RideRateRequestDto,
  RideSosRequestDto,
} from '../contracts/ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideCustomer,
  RideCustomerBearerGuard,
  type RideCustomerPrincipal,
} from '../security/ride-customer-auth';
import { RideCommunicationService } from './ride-communication.service';
import { RideFeedbackService } from './ride-feedback.service';
import { RidePreferencesService } from './ride-preferences.service';
import { RideSafetyService } from './ride-safety.service';

/**
 * Local Rides customer safety/communication/preferences controller (Phase 6.5).
 *
 * GET/PATCH /portal/rides/preferences
 * POST /portal/rides/:id/rate, GET/POST /portal/rides/:id/chat
 * POST /portal/rides/:id/call-session, POST /portal/rides/:id/sos
 *
 * Registered before the main customer controller so the literal
 * `/portal/rides/preferences` path resolves before `/portal/rides/:id`.
 */
@ApiTags('rides-customer')
@ApiBearerAuth('customerBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideCustomerBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 240, ttl: 60000 } })
@Controller('portal/rides')
export class RideSafetyCustomerController {
  constructor(
    private readonly communication: RideCommunicationService,
    private readonly safety: RideSafetyService,
    private readonly preferences: RidePreferencesService,
    private readonly feedback: RideFeedbackService,
  ) {}

  @Get('preferences')
  getPreferences(@CurrentRideCustomer() customer: RideCustomerPrincipal) {
    return this.preferences.getPreferences(customer);
  }

  @Patch('preferences')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  updatePreferences(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Body() dto: RidePreferencesUpdateDto,
  ) {
    return this.preferences.updatePreferences(customer, dto);
  }

  @Post(':id/rate')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  rate(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') id: string,
    @Body() dto: RideRateRequestDto,
  ) {
    return this.feedback.rateRide(customer, id, dto);
  }

  @Get(':id/chat')
  getChat(@CurrentRideCustomer() customer: RideCustomerPrincipal, @Param('id') id: string) {
    return this.communication.getCustomerThread(customer, id);
  }

  @Post(':id/chat')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  sendChat(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') id: string,
    @Body() dto: RideChatMessageRequestDto,
  ) {
    return this.communication.sendCustomerMessage(customer, id, dto);
  }

  @Post(':id/call-session')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  createCallSession(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') id: string,
    @Body() dto: RideCallSessionRequestDto,
  ) {
    return this.communication.createCustomerCallSession(customer, id, dto);
  }

  @Post(':id/sos')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  raiseSos(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') id: string,
    @Body() dto: RideSosRequestDto,
  ) {
    return this.safety.raiseCustomerSos(customer, id, dto);
  }
}
