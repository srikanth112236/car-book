import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryJobsModule } from '../jobs/delivery-jobs.module';
import { DeliveryProvidersModule } from '../providers/delivery-providers.module';
import { RtoCase, RtoCaseSchema } from './schemas/rto-case.schema';
import {
  DeliveryPolicyAdminController,
  RiderPolicyController,
} from './delivery-policy.controller';
import { DeliveryEdgeCasePolicyService } from './delivery-policy.service';

@Module({
  imports: [
    DeliveryIdempotencyModule,
    DeliveryJobsModule,
    DeliveryProvidersModule,
    MongooseModule.forFeature([{ name: RtoCase.name, schema: RtoCaseSchema }]),
  ],
  controllers: [RiderPolicyController, DeliveryPolicyAdminController],
  providers: [DeliveryEdgeCasePolicyService],
  exports: [DeliveryEdgeCasePolicyService, MongooseModule],
})
export class DeliveryPolicyModule {}
