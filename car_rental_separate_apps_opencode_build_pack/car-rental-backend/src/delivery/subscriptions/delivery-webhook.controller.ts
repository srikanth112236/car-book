import {
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
  UseInterceptors,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  Public,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { RiderSubscriptionService } from './rider-subscription.service';

/**
 * Delivery signed payment webhook (Chunk 5.6).
 *
 * POST /webhook/delivery/payment
 * Version-neutral and mounted outside the /api/v1 prefix (see main.ts).
 * Raw body + X-Delivery-Signature + X-Delivery-Timestamp are verified through
 * the payment adapter; duplicate event ids are idempotent no-ops.
 */
@ApiTags('delivery-webhook')
@Controller({ path: 'webhook/delivery', version: VERSION_NEUTRAL })
export class DeliveryPaymentWebhookController {
  constructor(private readonly subscriptions: RiderSubscriptionService) {}

  @Public()
  @Post('payment')
  @HttpCode(200)
  @Throttle({ default: { limit: 300, ttl: 60000 } })
  async payment(
    @Req() req: any,
    @Headers('x-delivery-signature') signature?: string,
    @Headers('x-delivery-timestamp') timestamp?: string,
    @Headers('x-delivery-event-id') deliveryEventId?: string,
    @Headers('x-razorpay-signature') razorpaySignature?: string,
    @Headers('x-razorpay-event-id') razorpayEventId?: string,
  ) {
    const raw = req?.rawBody;
    const rawBody = Buffer.isBuffer(raw)
      ? raw
      : typeof raw === 'string'
        ? raw
        : JSON.stringify(req?.body ?? {});
    const eventId = String(razorpayEventId || deliveryEventId || '').trim();
    return this.subscriptions.handlePaymentWebhook({
      rawBody,
      signature: signature || razorpaySignature,
      timestamp,
      ...(eventId ? { eventId } : {}),
    });
  }
}

/**
 * Admin rider subscription history (manifest GET /admin/riders/{id}/subscriptions).
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/riders')
export class RiderSubscriptionAdminController {
  constructor(private readonly subscriptions: RiderSubscriptionService) {}

  @Get(':id/subscriptions')
  listSubscriptions(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.subscriptions.listAdminRiderSubscriptions(user, id);
  }
}
