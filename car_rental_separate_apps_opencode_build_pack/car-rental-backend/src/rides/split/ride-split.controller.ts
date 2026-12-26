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
import {
  RideSplitCreateRequestDto,
  RideSplitPayRequestDto,
} from '../contracts/ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideCustomer,
  RideCustomerBearerGuard,
  type RideCustomerPrincipal,
} from '../security/ride-customer-auth';
import { RideSplitFareService } from './ride-split-fare.service';

/**
 * Local Rides split-fare customer endpoints (P2.1).
 *
 * POST /portal/rides/:id/split                              - create split plan + invites
 * GET  /portal/rides/:id/split                              - owner split status
 * POST /portal/rides/:id/split/invites/:inviteId/pay        - invitee share payment order
 * GET  /portal/rides/:id/split/invites/:inviteId            - invitee share payment status
 * POST /portal/rides/:id/split/inviter/pay                  - inviter remainder order (incl. top-ups)
 * POST /portal/rides/:id/split/cancel                       - cancel pending split + refund captured shares
 *
 * Customer bearer only; gated by RIDES_SPLIT_FARE_ENABLED. No raw invitee
 * phone numbers are stored or returned (SHA-256 hashes + capability tokens only).
 */
@ApiTags('rides-split')
@ApiBearerAuth('customerBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideCustomerBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 240, ttl: 60000 } })
@Controller('portal/rides')
export class RideSplitController {
  constructor(private readonly splitFare: RideSplitFareService) {}

  @Post(':id/split')
  @HttpCode(201)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.splitFare)
  @UseInterceptors(RideIdempotencyInterceptor)
  create(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') rideId: string,
    @Body() dto: RideSplitCreateRequestDto,
  ) {
    return this.splitFare.createSplit(customer, rideId, dto);
  }

  @Get(':id/split')
  get(@CurrentRideCustomer() customer: RideCustomerPrincipal, @Param('id') rideId: string) {
    return this.splitFare.getSplit(customer, rideId);
  }

  @Post(':id/split/invites/:inviteId/pay')
  @HttpCode(201)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.splitFare)
  @UseInterceptors(RideIdempotencyInterceptor)
  payInvite(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') rideId: string,
    @Param('inviteId') inviteId: string,
    @Body() dto: RideSplitPayRequestDto,
  ) {
    return this.splitFare.payInvite(customer, rideId, inviteId, dto ?? {});
  }

  @Get(':id/split/invites/:inviteId')
  getInvite(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') rideId: string,
    @Param('inviteId') inviteId: string,
    @Query('inviteToken') inviteToken?: string,
  ) {
    return this.splitFare.getInviteStatus(customer, rideId, inviteId, inviteToken);
  }

  @Post(':id/split/inviter/pay')
  @HttpCode(201)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.splitFare)
  @UseInterceptors(RideIdempotencyInterceptor)
  payInviter(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') rideId: string,
  ) {
    return this.splitFare.payInviter(customer, rideId);
  }

  @Post(':id/split/cancel')
  @HttpCode(200)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.splitFare)
  @UseInterceptors(RideIdempotencyInterceptor)
  cancel(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') rideId: string,
  ) {
    return this.splitFare.cancelSplit(customer, rideId);
  }
}
