import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RideFinanceModule } from '../finance/ride-finance.module';
import { RidePassModule } from '../pass/ride-pass.module';
import { RideSplitFareModule } from '../split/ride-split-fare.module';
import { RidePaymentWebhookService } from './ride-payment-webhook.service';
import { RideWebhookController } from './ride-webhook.controller';
import { RideWebhookEvent, RideWebhookEventSchema } from './schemas/ride-webhook-event.schema';

/**
 * Local Rides payment webhook pipeline module (Phase 4.3).
 *
 * Reuses the finance module's `RidePaymentService`/`RidePaymentIntentService`
 * for all payment-state and ledger mutations and owns the durable
 * `ride_webhook_events` dedupe/queue/DLQ store.
 */
@Module({
  imports: [
    RideFinanceModule,
    RidePassModule,
    RideSplitFareModule,
    MongooseModule.forFeature([
      { name: RideWebhookEvent.name, schema: RideWebhookEventSchema },
    ]),
  ],
  controllers: [RideWebhookController],
  providers: [RidePaymentWebhookService],
  exports: [RidePaymentWebhookService, MongooseModule],
})
export class RideWebhooksModule {}
