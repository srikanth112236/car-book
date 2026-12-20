import {
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { RidePaymentWebhookService } from './ride-payment-webhook.service';

/**
 * Local Rides payment webhook controller (Phase 4.3).
 *
 * POST /webhook/rides/payment
 * Version-neutral and mounted outside the `/api/v1` prefix (see main.ts, where
 * `/webhook/*` raw body capture is configured). The signature is verified over
 * the exact raw bytes before JSON parsing; dedupe happens on insert and the
 * response is a fast 202 acknowledgement while processing continues on the
 * durable `ride_webhook_events` queue.
 */
@ApiTags('rides-webhook')
@Controller({ path: 'webhook/rides', version: VERSION_NEUTRAL })
export class RideWebhookController {
  constructor(private readonly webhooks: RidePaymentWebhookService) {}

  @Public()
  @Post('payment')
  @HttpCode(202)
  @Throttle({ default: { limit: 600, ttl: 60000 } })
  payment(
    @Req() req: any,
    @Headers('x-razorpay-signature') razorpaySignature?: string,
    @Headers('x-razorpay-event-id') razorpayEventId?: string,
    @Headers('x-rides-signature') ridesSignature?: string,
    @Headers('x-rides-timestamp') ridesTimestamp?: string,
    @Headers('x-rides-event-id') ridesEventId?: string,
  ) {
    const raw = req?.rawBody;
    const rawBody = Buffer.isBuffer(raw)
      ? raw
      : typeof raw === 'string'
        ? raw
        : JSON.stringify(req?.body ?? {});
    const eventId = String(razorpayEventId || ridesEventId || '').trim();
    return this.webhooks.ingest({
      rawBody,
      ...(razorpaySignature ? { razorpaySignature } : {}),
      ...(ridesSignature ? { ridesSignature } : {}),
      ...(ridesTimestamp ? { timestamp: ridesTimestamp } : {}),
      ...(eventId ? { eventId } : {}),
    });
  }
}
