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
import {
  RideCancelRequestDto,
  RideCreateRequestDto,
  RideDisputeRequestDto,
  RidePaymentOrderRequestDto,
} from '../contracts/ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideCustomer,
  RideCustomerBearerGuard,
  type RideCustomerPrincipal,
} from '../security/ride-customer-auth';
import { RideCreateService } from './ride-create.service';
import { RideCancelService } from './ride-cancel.service';
import { RideTrackingService } from '../trip/ride-tracking.service';
import { RidePaymentService } from '../finance/ride-payment.service';
import { RideDisputeService } from '../disputes/ride-dispute.service';

/**
 * Local Rides customer portal controller (Phase 2.3).
 * POST /api/v1/portal/rides (idempotent create from quote token),
 * GET  /api/v1/portal/rides, GET /api/v1/portal/rides/:id,
 * POST /api/v1/portal/rides/:id/cancel.
 * Customer bearer only + RIDES_ENABLED; all mutations require Idempotency-Key.
 */
@ApiTags('rides-customer')
@ApiBearerAuth('customerBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideCustomerBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 240, ttl: 60000 } })
@Controller('portal/rides')
export class RideCustomerController {
  constructor(
    private readonly createService: RideCreateService,
    private readonly cancelService: RideCancelService,
    private readonly tracking: RideTrackingService,
    private readonly paymentService: RidePaymentService,
    private readonly disputeService: RideDisputeService,
  ) {}

  @Post()
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  create(@CurrentRideCustomer() customer: RideCustomerPrincipal, @Body() dto: RideCreateRequestDto) {
    return this.createService.createRide(customer, dto);
  }

  @Get()
  list(@CurrentRideCustomer() customer: RideCustomerPrincipal, @Query() query: PageQueryDto) {
    return this.createService.listMyRides(customer, query);
  }

  @Get(':id')
  get(@CurrentRideCustomer() customer: RideCustomerPrincipal, @Param('id') id: string) {
    return this.createService.getMyRide(customer, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  cancel(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') id: string,
    @Body() dto: RideCancelRequestDto,
  ) {
    return this.cancelService.cancelByCustomer(customer, id, dto);
  }

  @Post(':id/share-link')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  createShareLink(@CurrentRideCustomer() customer: RideCustomerPrincipal, @Param('id') id: string) {
    return this.tracking.createShareLink(customer, id);
  }

  @Post(':id/payment/order')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  createPaymentOrder(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') id: string,
    @Body() dto: RidePaymentOrderRequestDto,
  ) {
    return this.paymentService.createPaymentOrder(customer, id, dto);
  }

  @Post(':id/dispute')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  openDispute(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') id: string,
    @Body() dto: RideDisputeRequestDto,
  ) {
    return this.disputeService.openDispute(customer, id, dto);
  }

  @Get(':id/payment')
  getPaymentStatus(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') id: string,
  ) {
    return this.paymentService.getCustomerPaymentStatus(customer, id);
  }

  @Get(':id/receipt')
  getReceipt(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') id: string,
  ) {
    return this.paymentService.getCustomerReceipt(customer, id);
  }
}
