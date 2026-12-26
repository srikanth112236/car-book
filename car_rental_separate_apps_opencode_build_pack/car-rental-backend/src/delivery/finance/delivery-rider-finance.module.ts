import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PushModule } from '../../push/push.module';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { RewardsCoreModule } from '../rewards/rewards-core.module';
import { CaptainKycModule } from '../../captain-kyc/captain-kyc.module';
import { Rider, RiderSchema } from '../riders/schemas/rider.schema';
import { RiderBearerGuard } from '../riders/rider-bearer.guard';
import { RiderFinanceController } from './rider-finance.controller';
import { RiderPayoutAdminController, RiderPenaltyAdminController } from './rider-finance-admin.controller';
import { RiderLedgerService } from './rider-ledger.service';
import { RiderMilestonesService } from './rider-milestones.service';
import { RiderPayoutService } from './rider-payout.service';
import { RiderPenaltyService } from './rider-penalty.service';
import {
  RiderLedgerEntry,
  RiderLedgerEntrySchema,
} from './schemas/rider-ledger-entry.schema';
import { RiderPenalty, RiderPenaltySchema } from './schemas/rider-penalty.schema';
import { RiderPayout, RiderPayoutSchema } from './schemas/rider-payout.schema';

/**
 * Rider finance module (Chunk 5.9): append-only ledger, earnings summary,
 * payout batches/reconciliation/CSV, penalties and appeal workflow.
 *
 * Does not import DeliveryJobsModule/DeliveryRidersModule so
 * DeliveryJobsModule can import this module for the delivered-job earning hook
 * without a circular dependency; RiderBearerGuard only needs global
 * JwtModule/ConfigModule.
 */
@Module({
  imports: [
    DeliveryIdempotencyModule,
    RewardsCoreModule,
    PushModule,
    CaptainKycModule,
    MongooseModule.forFeature([
      { name: RiderLedgerEntry.name, schema: RiderLedgerEntrySchema },
      { name: RiderPenalty.name, schema: RiderPenaltySchema },
      { name: RiderPayout.name, schema: RiderPayoutSchema },
      { name: Rider.name, schema: RiderSchema },
    ]),
  ],
  controllers: [
    RiderFinanceController,
    RiderPenaltyAdminController,
    RiderPayoutAdminController,
  ],
  providers: [
    RiderLedgerService,
    RiderPenaltyService,
    RiderPayoutService,
    RiderMilestonesService,
    RiderBearerGuard,
  ],
  exports: [RiderLedgerService, RiderPenaltyService, RiderPayoutService, MongooseModule],
})
export class DeliveryRiderFinanceModule {}
