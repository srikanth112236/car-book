import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryFraudModule } from '../fraud/delivery-fraud.module';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { UploadsModule } from '../../uploads/uploads.module';
import { DeliveryProofService } from './delivery-proof.service';
import { DeliveryProofAdminController, RiderProofController } from './delivery-proof.controller';
import { ProofMedia, ProofMediaSchema } from './schemas/proof-media.schema';

/**
 * Proof-of-delivery media pipeline module (Chunk 6.2): private uploads,
 * watermark/hash metadata, duplicate image detection, role-scoped reads and
 * orphan storage cleanup.
 */
@Module({
  imports: [
    DeliveryIdempotencyModule,
    UploadsModule,
    DeliveryFraudModule,
    MongooseModule.forFeature([
      { name: ProofMedia.name, schema: ProofMediaSchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
    ]),
  ],
  controllers: [RiderProofController, DeliveryProofAdminController],
  providers: [DeliveryProofService],
  exports: [DeliveryProofService, MongooseModule],
})
export class DeliveryProofModule {}
