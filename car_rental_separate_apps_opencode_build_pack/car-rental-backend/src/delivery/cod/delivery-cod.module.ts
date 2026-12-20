import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { DeliveryCodService } from './delivery-cod.service';
import {
  DeliveryCodAdminController,
  DeliveryCodPublicController,
  RiderCodController,
} from './delivery-cod.controller';
import { CodCollection, CodCollectionSchema } from './schemas/cod-collection.schema';
import { CodRemittance, CodRemittanceSchema } from './schemas/cod-remittance.schema';

/**
 * COD + UPI QR fallback + collection ledger + remittance reconciliation
 * (Chunk 6.5). All routes are gated by DELIVERY_COD_ENABLED (default false).
 */
@Module({
  imports: [
    DeliveryIdempotencyModule,
    MongooseModule.forFeature([
      { name: CodCollection.name, schema: CodCollectionSchema },
      { name: CodRemittance.name, schema: CodRemittanceSchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
    ]),
  ],
  controllers: [RiderCodController, DeliveryCodPublicController, DeliveryCodAdminController],
  providers: [DeliveryCodService],
  exports: [DeliveryCodService],
})
export class DeliveryCodModule {}
