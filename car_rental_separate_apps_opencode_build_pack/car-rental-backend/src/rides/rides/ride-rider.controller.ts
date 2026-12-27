import { IsBoolean, IsIn, IsNumber, IsOptional, IsString } from 'class-validator';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Optional,
  Param,
  Patch,
  Post,
  Put,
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
  RideNsfCarryOverRequestDto,
  RideOfferDeclineDto,
  RideOtpVerifyDto,
  RidePaymentModeSelectDto,
  RidePaymentQrRequestDto,
  RidePayoutInstantRequestDto,
  RidePayoutScheduleRequestDto,
  RideShiftPlanUpsertDto,
  RideStatementQueryDto,
  RiderLinkedAccountOnboardDto,
} from '../contracts/rider-ride.dto';
import { RideTripService } from '../trip/ride-trip.service';
import { RidePaymentService } from '../finance/ride-payment.service';
import { RideFinanceSummaryService } from '../finance/ride-finance-summary.service';
import { RideLinkedAccountService } from '../finance/ride-linked-account.service';
import { RidePayoutRequestService } from '../finance/ride-payout-request.service';
import { RideStatementService } from '../finance/ride-statement.service';
import { RideShiftService } from '../scheduling/ride-shift.service';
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
import { RideZonesService } from '../zones/ride-zones.service';
import { RideCancelService } from './ride-cancel.service';
import { toRideAssignmentDto } from './ride-view';

class RentalPreferenceDto {
  @IsBoolean()
  acceptsHourlyRentals: boolean;
}

class RidePoolRequestDto {
  @IsOptional()
  @IsString()
  coRiderRideId?: string;

  @IsOptional()
  @IsString()
  pickupLabel?: string;

  @IsOptional()
  @IsString()
  dropLabel?: string;

  @IsOptional()
  @IsNumber()
  seats?: number;

  @IsOptional()
  @IsNumber()
  detourKm?: number;

  @IsOptional()
  @IsNumber()
  coRiderFarePaise?: number;
}

class RentalHandoverDto {
  @IsIn(['owner_delivers', 'customer_pickup'])
  handoverMode: 'owner_delivers' | 'customer_pickup';
}

class RentalStartOdometerDto {
  @IsNumber()
  startKm: number;
}

class RentalEndOdometerDto {
  @IsNumber()
  endKm: number;
}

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
    private readonly payoutRequestService: RidePayoutRequestService,
    private readonly statementService: RideStatementService,
    private readonly shiftService: RideShiftService,
    @Optional() private readonly zonesService?: RideZonesService,
  ) {}

  @Get('nearby-demand')
  nearbyDemand(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Query('lat') lat?: string,
    @Query('lng') lng?: string,
  ) {
    if (!this.zonesService) {
      return { zones: [] };
    }
    const parsedLat = lat !== undefined && lat !== '' ? Number(lat) : undefined;
    const parsedLng = lng !== undefined && lng !== '' ? Number(lng) : undefined;
    return this.zonesService.getNearbyDemandForRider(rider.companyId, {
      lat: parsedLat !== undefined && Number.isFinite(parsedLat) ? parsedLat : undefined,
      lng: parsedLng !== undefined && Number.isFinite(parsedLng) ? parsedLng : undefined,
    });
  }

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

  @Get('history')
  history(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Query() query: PageQueryDto,
  ) {
    return this.riderService.listRideHistory(rider, query);
  }

  @Get('heatmap')
  demandHeatmap(@CurrentRideRider() rider: RideRiderPrincipal) {
    return this.riderService.getDemandHeatmap(rider);
  }

  @Get('scheduled')
  scheduledRides(@CurrentRideRider() rider: RideRiderPrincipal) {
    return this.riderService.listScheduledForCaptain(rider);
  }

  @Get('shift/suggestions')
  shiftSuggestions(@CurrentRideRider() rider: RideRiderPrincipal) {
    return this.shiftService.getSuggestions(rider);
  }

  @Get('shift/plan')
  shiftPlan(@CurrentRideRider() rider: RideRiderPrincipal) {
    return this.shiftService.getPlan(rider);
  }

  @Put('shift/plan')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  saveShiftPlan(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Body() dto: RideShiftPlanUpsertDto,
  ) {
    return this.shiftService.upsertPlan(rider, dto);
  }

  @Get('rental-preference')
  getRentalPreference(@CurrentRideRider() rider: RideRiderPrincipal) {
    return this.tripService.getRentalPreference(rider);
  }

  @Patch('rental-preference')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  setRentalPreference(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Body() dto: RentalPreferenceDto,
  ) {
    return this.tripService.setRentalPreference(rider, dto);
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

  @Get('finance/statement')
  financeStatement(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Query() query: RideStatementQueryDto,
  ) {
    return this.statementService.getStatement(rider, query);
  }

  @Get('finance/payouts')
  financePayouts(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Query() query: PageQueryDto,
  ) {
    return this.payoutRequestService.listPayouts(rider, query);
  }

  @Post('finance/payouts/instant')
  @HttpCode(201)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.instantPayout)
  @UseInterceptors(RideIdempotencyInterceptor)
  instantPayout(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Body() dto: RidePayoutInstantRequestDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.payoutRequestService.requestInstantPayout(rider, dto, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
  }

  @Post('finance/payouts/schedule')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  payoutSchedule(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Body() dto: RidePayoutScheduleRequestDto,
  ) {
    return this.payoutRequestService.setSchedule(rider, dto);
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

  @Post(':id/stops/:index/arrive')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  arriveStop(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Param('index') index: string,
  ) {
    return this.tripService.advanceStop(rider, id, index, 'arrive');
  }

  @Post(':id/stops/:index/depart')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  departStop(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Param('index') index: string,
  ) {
    return this.tripService.advanceStop(rider, id, index, 'depart');
  }

  @Post(':id/pool/request')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  requestPool(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RidePoolRequestDto,
  ) {
    return this.tripService.requestPoolCoRider(rider, id, dto ?? {});
  }

  @Post(':id/pool/cancel')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  cancelPool(@CurrentRideRider() rider: RideRiderPrincipal, @Param('id') id: string) {
    return this.tripService.cancelPoolRequest(rider, id);
  }

  @Post(':id/rental/handover')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  setRentalHandover(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RentalHandoverDto,
  ) {
    return this.tripService.setRentalHandover(rider, id, dto);
  }

  @Post(':id/rental/start-odometer')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  recordRentalStartOdometer(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RentalStartOdometerDto,
  ) {
    return this.tripService.recordRentalStartOdometer(rider, id, dto);
  }

  @Post(':id/rental/end-odometer')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  recordRentalEndOdometer(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RentalEndOdometerDto,
  ) {
    return this.tripService.recordRentalEndOdometer(rider, id, dto);
  }

  @Get(':id/payment')
  getPaymentStatus(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
  ) {
    return this.paymentService.getRiderPaymentStatus(rider, id);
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

  @Post(':id/nsf-carry-over')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  logNsfCarryOver(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideNsfCarryOverRequestDto,
  ) {
    return this.paymentService.logNsfCarryOver(rider, id, dto ?? {});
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
