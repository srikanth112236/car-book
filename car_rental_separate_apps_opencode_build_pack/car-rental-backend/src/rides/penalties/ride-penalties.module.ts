import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RideFinanceModule } from '../finance/ride-finance.module';
import { PushModule } from '../../push/push.module';
import { RiderComplianceState, RiderComplianceStateSchema } from '../compliance/schemas/rider-compliance-state.schema';
import { RidePenalty, RidePenaltySchema } from './schemas/ride-penalty.schema';
import { RidePenaltyService } from './ride-penalty.service';
import { RidePenaltyRiderController } from './ride-penalty.rider.controller';
import { RidePenaltyAdminController } from './ride-penalty.admin.controller';

/**
 * Local Rides driver penalties + appeal module (Phase 6.3): `ride_penalties`
 * collection, append-only ledger debit/reversal integration, compliance
 * cooldown, rider appeal and admin resolution endpoints.
 */
@Module({
  imports: [
    RideIdempotencyModule,
    RideFinanceModule,
    PushModule,
    MongooseModule.forFeature([
      { name: RidePenalty.name, schema: RidePenaltySchema },
      { name: RiderComplianceState.name, schema: RiderComplianceStateSchema },
    ]),
  ],
  controllers: [RidePenaltyRiderController, RidePenaltyAdminController],
  providers: [RidePenaltyService],
  exports: [RidePenaltyService, MongooseModule],
})
export class RidePenaltiesModule {}
