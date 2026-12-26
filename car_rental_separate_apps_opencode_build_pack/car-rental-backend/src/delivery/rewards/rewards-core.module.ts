import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RideFinancial, RideFinancialSchema } from '../../rides/finance/schemas/ride-financial.schema';
import {
  RiderLedgerEntry,
  RiderLedgerEntrySchema,
} from '../finance/schemas/rider-ledger-entry.schema';
import { Ride, RideSchema } from '../../rides/rides/schemas/ride.schema';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { CustomerCashbackService } from './customer-cashback.service';
import { CustomerDiscountService } from './customer-discount.service';
import { CommissionSlabService } from './commission-slab.service';
import { MilestoneOutboxService } from './milestone-outbox.service';
import { RewardsRealtimePublisherService } from './rewards-realtime-publisher.service';
import { RewardsPushService } from './rewards-push.service';
import { RewardNotificationsService } from './reward-notifications.service';
import { RidesRealtimeModule } from '../../rides/realtime/rides-realtime.module';
import { PushModule } from '../../push/push.module';
import { DeliveryProvidersModule } from '../providers/delivery-providers.module';
import {
  CommissionSlabConfig,
  CommissionSlabConfigSchema,
} from './schemas/commission-slab-config.schema';
import {
  CustomerCashbackWallet,
  CustomerCashbackWalletSchema,
} from './schemas/customer-cashback-wallet.schema';
import {
  CustomerDiscountUsage,
  CustomerDiscountUsageSchema,
} from './schemas/customer-discount-usage.schema';
import {
  FreeDayActivation,
  FreeDayActivationSchema,
} from './schemas/free-day-activation.schema';
import { FreeDayCredit, FreeDayCreditSchema } from './schemas/free-day-credit.schema';
import { MilestoneOutbox, MilestoneOutboxSchema } from './schemas/milestone-outbox.schema';
import { RewardGrant, RewardGrantSchema } from './schemas/reward-grant.schema';
import { RewardProgram, RewardProgramSchema } from './schemas/reward-program.schema';
import { RewardRule, RewardRuleSchema } from './schemas/reward-rule.schema';
import {
  RewardNotificationLog,
  RewardNotificationLogSchema,
} from './schemas/reward-notification-log.schema';
import { CustomerPass, CustomerPassSchema } from '../../rides/pass/schemas/customer-pass.schema';
import {
  ReferralEvent,
  ReferralEventSchema,
} from '../../rides/referrals/schemas/referral-event.schema';

/**
 * Low-level rewards runtime providers (Phase 2/3). Kept free of controllers and
 * finance-module imports so RideFinanceModule, RideSafetyModule,
 * DeliveryRiderFinanceModule and DeliveryRewardsModule can all depend on
 * CommissionSlabService / MilestoneOutboxService without circular module graphs.
 */
@Module({
  imports: [
    RidesRealtimeModule,
    PushModule,
    DeliveryProvidersModule,
    MongooseModule.forFeature([
      { name: RewardProgram.name, schema: RewardProgramSchema },
      { name: RewardRule.name, schema: RewardRuleSchema },
      { name: RewardNotificationLog.name, schema: RewardNotificationLogSchema },
      { name: RewardGrant.name, schema: RewardGrantSchema },
      { name: CommissionSlabConfig.name, schema: CommissionSlabConfigSchema },
      { name: FreeDayCredit.name, schema: FreeDayCreditSchema },
      { name: FreeDayActivation.name, schema: FreeDayActivationSchema },
      { name: CustomerCashbackWallet.name, schema: CustomerCashbackWalletSchema },
      { name: CustomerDiscountUsage.name, schema: CustomerDiscountUsageSchema },
      { name: CustomerPass.name, schema: CustomerPassSchema },
      { name: ReferralEvent.name, schema: ReferralEventSchema },
      { name: MilestoneOutbox.name, schema: MilestoneOutboxSchema },
      { name: Ride.name, schema: RideSchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
      { name: RideFinancial.name, schema: RideFinancialSchema },
      { name: RiderLedgerEntry.name, schema: RiderLedgerEntrySchema },
    ]),
  ],
  providers: [
    CommissionSlabService,
    MilestoneOutboxService,
    CustomerCashbackService,
    CustomerDiscountService,
    RewardsRealtimePublisherService,
    RewardsPushService,
    RewardNotificationsService,
  ],
  exports: [
    CommissionSlabService,
    MilestoneOutboxService,
    CustomerCashbackService,
    CustomerDiscountService,
    RewardsRealtimePublisherService,
    RewardsPushService,
    RewardNotificationsService,
    MongooseModule,
  ],
})
export class RewardsCoreModule {}
