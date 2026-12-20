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
import { DeliveryKycService } from './delivery-kyc.service';

/**
 * Delivery KYC provider result webhook (Chunk 8.2).
 *
 * POST /webhook/delivery/kyc
 * Version-neutral and mounted outside /api/v1 (see main.ts). Raw body plus
 * X-Delivery-Signature (+ X-Delivery-Timestamp) or the KYC mirror headers
 * X-KYC-Signature / X-KYC-Event-Id are verified through the configured
 * KycProvider adapter; duplicate event ids are idempotent no-ops.
 */
@ApiTags('delivery-webhook')
@Controller({ path: 'webhook/delivery', version: VERSION_NEUTRAL })
export class DeliveryKycController {
  constructor(private readonly kyc: DeliveryKycService) {}

  @Public()
  @Post('kyc')
  @HttpCode(200)
  @Throttle({ default: { limit: 300, ttl: 60000 } })
  async kycWebhook(
    @Req() req: any,
    @Headers('x-delivery-signature') signature?: string,
    @Headers('x-delivery-timestamp') timestamp?: string,
    @Headers('x-delivery-event-id') deliveryEventId?: string,
    @Headers('x-kyc-signature') kycSignature?: string,
    @Headers('x-kyc-event-id') kycEventId?: string,
  ) {
    const raw = req?.rawBody;
    const rawBody = Buffer.isBuffer(raw)
      ? raw
      : typeof raw === 'string'
        ? raw
        : JSON.stringify(req?.body ?? {});
    const eventId = String(kycEventId || deliveryEventId || '').trim();
    return this.kyc.handleWebhook({
      rawBody,
      signature: signature || kycSignature,
      timestamp,
      ...(eventId ? { eventId } : {}),
    });
  }
}
