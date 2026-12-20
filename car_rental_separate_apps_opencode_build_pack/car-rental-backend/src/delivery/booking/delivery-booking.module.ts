import { Module } from '@nestjs/common';
import { DeliveryQuoteModule } from '../quotes/delivery-quote.module';
import { DeliveryJobsModule } from '../jobs/delivery-jobs.module';
import { DeliveryPaymentModule } from '../payments/delivery-payment.module';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryTrackingTokenService } from '../tracking/delivery-tracking-token.service';
import { DeliveryBookingLockModule } from './delivery-booking-lock.module';
import { DeliveryCodModule } from '../cod/delivery-cod.module';
import { DeliveryFraudModule } from '../fraud/delivery-fraud.module';
import { DeliveryBookingController } from './delivery-booking.controller';
import { DeliveryBookingService } from './delivery-booking.service';

@Module({
  imports: [
    DeliveryQuoteModule,
    DeliveryJobsModule,
    DeliveryBookingLockModule,
    DeliveryPaymentModule,
    DeliveryIdempotencyModule,
    DeliveryCodModule,
    DeliveryFraudModule,
  ],
  providers: [DeliveryBookingService, DeliveryTrackingTokenService],
  controllers: [DeliveryBookingController],
  exports: [DeliveryBookingService, DeliveryTrackingTokenService],
})
export class DeliveryBookingModule {}
