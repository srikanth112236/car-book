import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RiderComplianceState, RiderComplianceStateSchema } from '../compliance/schemas/rider-compliance-state.schema';
import { Rider, RiderSchema } from '../../delivery/riders/schemas/rider.schema';
import { RideFinanceModule } from '../finance/ride-finance.module';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RideAdvanceController } from './ride-advance.controller';
import { PushModule } from '../../push/push.module';
import { RidesAdvanceProviderService } from './ride-advance-provider';
import { RideAdvanceService } from './ride-advance.service';
import { RiderAdvance, RiderAdvanceSchema } from './schemas/rider-advance.schema';

/**
 * Local Rides captain earnings-linked advances (P2.3): `rider_advances`,
 * partner/lender provider boundary, explicit consent gate, installment
 * schedule, payout-deduction/UPI-mandate repayment and ledger reconciliation.
 */
@Module({
  imports: [
    RideIdempotencyModule,
    RideFinanceModule,
    PushModule,
    MongooseModule.forFeature([
      { name: RiderAdvance.name, schema: RiderAdvanceSchema },
      { name: Rider.name, schema: RiderSchema },
      { name: RiderComplianceState.name, schema: RiderComplianceStateSchema },
    ]),
  ],
  controllers: [RideAdvanceController],
  providers: [RidesAdvanceProviderService, RideAdvanceService],
  exports: [RidesAdvanceProviderService, RideAdvanceService, MongooseModule],
})
export class RideAdvanceModule {}
