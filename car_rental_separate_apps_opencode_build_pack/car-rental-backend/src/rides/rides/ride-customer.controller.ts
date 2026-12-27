import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Optional,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { IsIn, IsNumber, IsOptional, IsString } from 'class-validator';
import { createHmac, randomBytes } from 'node:crypto';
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
import {
  RideEngagementScheduleRequestDto,
} from '../contracts/ride-engagement.dto';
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
import { RideNearbyStatsService } from './ride-nearby-stats.service';
import { RideTrackingService } from '../trip/ride-tracking.service';
import { RidePaymentService } from '../finance/ride-payment.service';
import { RideTripService } from '../trip/ride-trip.service';
import { RideDisputeService } from '../disputes/ride-dispute.service';
import { RideZonesService } from '../zones/ride-zones.service';

export class RidePoolConsentDto {
  @IsOptional()
  @IsString()
  requestId?: string;

  @IsOptional()
  @IsString()
  decision?: string;
}

class RideReissueOtpDto {
  @IsOptional()
  @IsIn(['pickup', 'drop'])
  stage?: 'pickup' | 'drop';
}

class RideTestUpiDto {
  @IsOptional()
  @IsString()
  upiId?: string;
}

export class ZoneDemandRequestDto {
  @IsOptional()
  @IsString()
  pincode?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsNumber()
  lat?: number;

  @IsOptional()
  @IsNumber()
  lng?: number;
}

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
    private readonly nearbyStatsService: RideNearbyStatsService,
    private readonly tracking: RideTrackingService,
    private readonly paymentService: RidePaymentService,
    private readonly disputeService: RideDisputeService,
    private readonly tripService: RideTripService,
    @Optional() private readonly zonesService?: RideZonesService,
  ) {}

  @Post('zone-requests')
  @HttpCode(200)
  requestZoneDemand(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Body() dto: ZoneDemandRequestDto,
  ) {
    if (!this.zonesService) {
      throw new BadRequestException('Zone demand service unavailable');
    }
    return this.zonesService.recordZoneDemandRequest(customer, dto);
  }

  @Post()
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(RideIdempotencyInterceptor)
  create(@CurrentRideCustomer() customer: RideCustomerPrincipal, @Body() dto: RideCreateRequestDto) {
    return this.createService.createRide(customer, dto);
  }

  @Post('schedule')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(RideIdempotencyInterceptor)
  schedule(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Body() dto: RideEngagementScheduleRequestDto,
  ) {
    return this.createService.scheduleRide(customer, dto);
  }

  @Post(':id/otp/reissue')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 5, ttl: 600000 } })
  reissueOtp(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') id: string,
    @Body() body: RideReissueOtpDto,
  ) {
    return this.createService.reissueOtp(customer, id, body?.stage);
  }

  @Get()
  list(@CurrentRideCustomer() customer: RideCustomerPrincipal, @Query() query: PageQueryDto) {
    return this.createService.listMyRides(customer, query);
  }

  @Get('nearby-stats')
  @Header('Cache-Control', 'no-store')
  nearbyStats(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Query('lat') lat?: string,
    @Query('lng') lng?: string,
    @Query('rideId') rideId?: string,
    @Query('vehicleClasses') vehicleClasses?: string,
  ) {
    const parsedClasses = vehicleClasses
      ? vehicleClasses.split(',').map((s) => s.trim()).filter(Boolean)
      : undefined;
    return this.nearbyStatsService.getNearbyStats(customer.companyId, lat, lng, {
      rideId,
      vehicleClasses: parsedClasses,
    });
  }

  @Get('last-route')
  @Header('Cache-Control', 'no-store')
  lastRoute(@CurrentRideCustomer() customer: RideCustomerPrincipal) {
    return this.createService.getLastRoute(customer);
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

  @Post(':id/pool/consent')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  respondPoolConsent(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') id: string,
    @Body() dto: RidePoolConsentDto,
  ) {
    return this.tripService.respondPoolConsent(customer, id, dto ?? {});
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

  /**
   * Sandbox-only helper for local/test-mode Razorpay UPI testing (no UPI app popup).
   * Strictly disabled in production or whenever live Razorpay keys are active.
   * Fires a real HMAC-SHA256 signed webhook into `/webhook/rides/payment`.
   */
  @Post(':id/payment/test-upi')
  @HttpCode(202)
  async payWithTestUpi(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') id: string,
    @Body() body: RideTestUpiDto,
  ) {
    const isProd = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
    const keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
    const webhookSecret = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
    if (isProd || !keyId.startsWith('rzp_test_') || !webhookSecret) {
      throw new ForbiddenException('Test UPI payment is only allowed in Razorpay test mode.');
    }

    const upiId = String(body?.upiId || 'success@razorpay').trim().toLowerCase();
    const isSuccess = upiId === 'success@razorpay';
    const isFailure = upiId === 'failure@razorpay';
    if (!isSuccess && !isFailure) {
      throw new BadRequestException('Use success@razorpay or failure@razorpay for sandbox test UPI.');
    }

    const order: any = await this.paymentService.createPaymentOrder(customer, id, {} as any);
    const providerOrderId = String(order?.providerOrderId || order?.checkout?.orderId || '').trim();
    const amountPaise = Number(order?.amountPaise || 0);
    if (!providerOrderId || !amountPaise) {
      throw new BadRequestException('Unable to prepare Razorpay test order for this ride.');
    }

    const eventType = isSuccess ? 'payment.captured' : 'payment.failed';
    const paymentId = `pay_testupi_${randomBytes(6).toString('hex')}`;
    const eventId = `evt_testupi_${randomBytes(6).toString('hex')}`;
    const rawBody = JSON.stringify({
      entity: 'event',
      account_id: process.env.RAZORPAY_MERCHANT_ID || 'acc_test',
      event: eventType,
      contains: ['payment'],
      payload: {
        payment: {
          entity: {
            id: paymentId,
            entity: 'payment',
            amount: amountPaise,
            currency: 'INR',
            status: isSuccess ? 'captured' : 'failed',
            order_id: providerOrderId,
            method: 'upi',
            vpa: upiId,
            captured: isSuccess,
            notes: {
              rideId: id,
              companyId: customer.companyId,
              paymentId: String(order?.paymentId || ''),
              intentId: String(order?.intentId || ''),
            },
            created_at: Math.floor(Date.now() / 1000),
          },
        },
      },
      created_at: Math.floor(Date.now() / 1000),
    });

    const signature = createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
    const port = Number(process.env.PORT || 4000);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    let res: Response;
    try {
      res = await fetch(`http://127.0.0.1:${port}/webhook/rides/payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': signature,
          'x-razorpay-event-id': eventId,
        },
        body: rawBody,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    return {
      ok: res.ok,
      eventType,
      eventId,
      paymentId,
      providerOrderId,
      amountPaise,
      upiId,
      webhookStatus: res.status,
      webhookResponse: text,
    };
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
