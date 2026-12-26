import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryRiderFinanceModule } from '../finance/delivery-rider-finance.module';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryRealtimeModule } from '../realtime/delivery-realtime.module';
import { RideFinanceModule } from '../../rides/finance/ride-finance.module';
import { RideOffer, RideOfferSchema } from '../../rides/dispatch/schemas/ride-offer.schema';
import { FreeDayCreditService } from './free-day-credit.service';
import { MilestoneEngineService } from './milestone-engine.service';
import { MilestoneOutboxWorkerService } from './milestone-outbox.worker';
import { MilestoneReconcilerService } from './milestone-reconciler.service';
import { RewardProgramAdminController } from './reward-program-admin.controller';
import { RewardProgramAdminService } from './reward-program-admin.service';
import { RewardsCoreModule } from './rewards-core.module';
import { RideEngagementModule } from '../../rides/engagement/ride-engagement.module';
import { CaptainKycModule } from '../../captain-kyc/captain-kyc.module';
import { RiderRewardsController } from './rider-rewards.controller';
import { RiderRewardsSnapshotService } from './rider-rewards-snapshot.service';
import { SuperadminRewardsController } from './superadmin-rewards.controller';
import {
  CustomerCashbackWallet,
  CustomerCashbackWalletSchema,
} from './schemas/customer-cashback-wallet.schema';
import { MilestoneOutbox, MilestoneOutboxSchema } from './schemas/milestone-outbox.schema';
import { MilestoneProgress, MilestoneProgressSchema } from './schemas/milestone-progress.schema';
import { RewardGrant, RewardGrantSchema } from './schemas/reward-grant.schema';
import { RewardRule, RewardRuleSchema } from './schemas/reward-rule.schema';
import { FraudEvent, FraudEventSchema } from '../fraud/schemas/fraud-event.schema';

/**
 * Kwiqdo rewards module.
 *
 * Phase 1: admin/superadmin configuration + simulation + grants/budget.
 * Phase 2: runtime commission slab resolver + free-day credit wallet/activation
 * + captain commission/free-day APIs.
 * Phase 3: captain milestone engine + outbox worker + reconciler + rewards
 * snapshot/history APIs.
 * Phase 4 will add the customer cashback wallet engine.
 */
@Module({
  imports: [
    DeliveryIdempotencyModule,
    RewardsCoreModule,
    RideEngagementModule,
    CaptainKycModule,
    RideFinanceModule,
    DeliveryRiderFinanceModule,
    DeliveryRealtimeModule,
    MongooseModule.forFeature([
      { name: RewardRule.name, schema: RewardRuleSchema },
      { name: MilestoneProgress.name, schema: MilestoneProgressSchema },
      { name: MilestoneOutbox.name, schema: MilestoneOutboxSchema },
      { name: RewardGrant.name, schema: RewardGrantSchema },
      { name: CustomerCashbackWallet.name, schema: CustomerCashbackWalletSchema },
      { name: RideOffer.name, schema: RideOfferSchema },
      { name: FraudEvent.name, schema: FraudEventSchema },
    ]),
  ],
  controllers: [
    RewardProgramAdminController,
    SuperadminRewardsController,
    RiderRewardsController,
  ],
  providers: [
    RewardProgramAdminService,
    FreeDayCreditService,
    MilestoneEngineService,
    MilestoneOutboxWorkerService,
    MilestoneReconcilerService,
    RiderRewardsSnapshotService,
  ],
  exports: [
    RewardProgramAdminService,
    FreeDayCreditService,
    MilestoneEngineService,
    MilestoneOutboxWorkerService,
    MilestoneReconcilerService,
    RiderRewardsSnapshotService,
    RewardsCoreModule,
    MongooseModule,
  ],
})
export class DeliveryRewardsModule {}
