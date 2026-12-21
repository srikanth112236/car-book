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
import { PageQueryDto } from '../contracts/common.dto';
import { RideCancelRequestDto } from '../contracts/ride.dto';
import {
  RideArrivalDto,
  RideCashCollectionConfirmDto,
  RideOfferDeclineDto,
  RideOtpVerifyDto,
  RidePaymentModeSelectDto,
  RidePaymentQrRequestDto,
  RiderLinkedAccountOnboardDto,
} from '../contracts/rider-ride.dto';
import { RideTripService } from '../trip/ride-trip.service';
import { RidePaymentService } from '../finance/ride-payment.service';
import { RideFinanceSummaryService } from '../finance/ride-finance-summary.service';
import { RideLinkedAccountService } from '../finance/ride-linked-account.service';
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
@Throttle({ default: { limit: 240, ttl: 60000 } })
@Controller('rider/rides')
export class RideRiderController {
  constructor(
    private readonly acceptService: RideAcceptService,
    private readonly riderService: RideRiderService,
    private readonly cancelService: RideCancelService,
    private readonly tripService: RideTripService,
    private readonly paymentService: RidePaymentService,
    private readonly financeSummaryService: RideFinanceSummaryService,
    private readonly linkedAccountService: RideLinkedAccountService,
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

  @Get('finance/summary')
  financeSummary(@CurrentRideRider() rider: RideRiderPrincipal) {
    return this.financeSummaryService.getFinanceSummary(rider);
  }

  @Get('ledger')
  ledger(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Query() query: PageQueryDto,
  ) {
    return this.financeSummaryService.listLedger(rider, query);
  }

  @Get('linked-account')
  getLinkedAccount(@CurrentRideRider() rider: RideRiderPrincipal) {
    return this.linkedAccountService.getMyLinkedAccount(rider);
  }

  @Post('linked-account')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  onboardLinkedAccount(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Body() dto: RiderLinkedAccountOnboardDto,
  ) {
    return this.linkedAccountService.onboard(rider, dto);
  }

  @Post(':id/arrived-pickup')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  arrivedPickup(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideArrivalDto,
  ) {
    return this.tripService.arrivePickup(rider, id, dto);
  }

  @Post(':id/pickup-verify')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  pickupVerify(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideOtpVerifyDto,
  ) {
    return this.tripService.verifyPickupOtp(rider, id, dto);
  }

  @Post(':id/arrived-drop')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  arrivedDrop(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideArrivalDto,
  ) {
    return this.tripService.arriveDrop(rider, id, dto);
  }

  @Post(':id/drop-verify')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  dropVerify(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideOtpVerifyDto,
  ) {
    return this.tripService.verifyDropOtp(rider, id, dto);
  }

  @Post(':id/payment-mode')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  selectPaymentMode(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RidePaymentModeSelectDto,
  ) {
    return this.paymentService.selectPaymentMode(rider, id, dto);
  }

  @Post(':id/payment-qr')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  createPaymentQr(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RidePaymentQrRequestDto,
  ) {
    return this.paymentService.createPaymentQr(rider, id, dto);
  }

  @Post(':id/cash-collected')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  confirmCashCollected(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideCashCollectionConfirmDto,
  ) {
    return this.paymentService.confirmCashCollected(rider, id, dto ?? {});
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
