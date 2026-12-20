import {
  Body,
  Controller,
  Get,
  Headers,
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
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { PageQueryDto } from '../contracts/common.dto';
import {
  RiderPlanPurchaseDto,
  RiderSubscriptionCancelDto,
} from '../contracts/rider.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  type DeliveryRiderPrincipal,
  RiderBearerGuard,
} from '../riders/rider-bearer.guard';
import { RiderSubscriptionService } from './rider-subscription.service';

/**
 * Rider subscription purchase / current / cancel / invoices APIs (Chunk 5.6).
 *
 * - POST /api/v1/rider/subscription/plans/:code/purchase (201, Idempotency-Key)
 * - GET  /api/v1/rider/subscription/current
 * - POST /api/v1/rider/subscription/cancel (200, Idempotency-Key)
 * - GET  /api/v1/rider/subscription/invoices
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider/subscription')
export class RiderSubscriptionController {
  constructor(private readonly subscriptions: RiderSubscriptionService) {}

  @Post('plans/:code/purchase')
  @HttpCode(201)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async purchase(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('code') code: string,
    @Body() dto: RiderPlanPurchaseDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.subscriptions.purchase(rider, code, dto, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
  }

  @Get('current')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async current(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.subscriptions.getCurrent(rider);
  }

  @Post('cancel')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async cancel(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: RiderSubscriptionCancelDto,
  ) {
    return this.subscriptions.cancel(rider, dto);
  }

  @Get('invoices')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async invoices(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Query() query: PageQueryDto,
  ) {
    return this.subscriptions.listInvoices(rider, query);
  }
}
