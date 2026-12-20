import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Rider, RiderSchema } from '../../delivery/riders/schemas/rider.schema';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RideFinancial, RideFinancialSchema } from '../finance/schemas/ride-financial.schema';
import { RiderComplianceState, RiderComplianceStateSchema } from './schemas/rider-compliance-state.schema';
import { RideComplianceService } from './ride-compliance.service';
import { RideComplianceAdminController } from './ride-compliance.admin.controller';

@Module({
  imports: [
    RideIdempotencyModule,
    MongooseModule.forFeature([
      { name: RiderComplianceState.name, schema: RiderComplianceStateSchema },
      { name: RideFinancial.name, schema: RideFinancialSchema },
      { name: Rider.name, schema: RiderSchema },
    ]),
  ],
  controllers: [RideComplianceAdminController],
  providers: [RideComplianceService],
  exports: [RideComplianceService, MongooseModule],
})
export class RideComplianceModule {}
