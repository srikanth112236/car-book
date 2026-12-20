import { Controller, Get, HttpCode, Param, Post, Query, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import type { PageQueryDto } from '../contracts/common.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  RiderBearerGuard,
  type DeliveryRiderPrincipal,
} from '../riders/rider-bearer.guard';
import { DeliveryNotificationService } from './delivery-notification.service';

/**
 * Rider notification inbox APIs (Chunk 5.10).
 *
 * GET  /api/v1/rider/notifications
 * POST /api/v1/rider/notifications/read-all   (200, Idempotency-Key required)
 * POST /api/v1/rider/notifications/:id/read   (200, Idempotency-Key required)
 *
 * Rider-namespace bearer only; rows are scoped to the token company + rider.
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider')
export class RiderNotificationController {
  constructor(private readonly notifications: DeliveryNotificationService) {}

  @Get('notifications')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async list(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Query() query: PageQueryDto,
  ) {
    return this.notifications.listRiderNotifications(rider, query);
  }

  @Post('notifications/read-all')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async markAll(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.notifications.markAllRiderNotificationsRead(rider);
  }

  @Post('notifications/:id/read')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async markRead(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
  ) {
    return this.notifications.markRiderNotificationRead(rider, id);
  }
}
