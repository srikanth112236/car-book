import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryProvidersModule } from '../providers/delivery-providers.module';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import {
  DeliveryPaymentIntent,
  DeliveryPaymentIntentSchema,
} from './schemas/delivery-payment-intent.schema';
import { DeliveryLedgerEntry, DeliveryLedgerEntrySchema } from './schemas/delivery-ledger-entry.schema';
import { DeliveryPaymentService } from './delivery-payment.service';

@Module({
  imports: [
    DeliveryProvidersModule,
    MongooseModule.forFeature([
      { name: DeliveryPaymentIntent.name, schema: DeliveryPaymentIntentSchema },
      { name: DeliveryLedgerEntry.name, schema: DeliveryLedgerEntrySchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
    ]),
  ],
  providers: [DeliveryPaymentService],
  exports: [DeliveryPaymentService],
})
export class DeliveryPaymentModule {}
