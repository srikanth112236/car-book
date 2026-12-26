import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PushModule } from '../../push/push.module';
import { RewardsCoreModule } from '../../delivery/rewards/rewards-core.module';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import { Rider, RiderSchema } from '../../delivery/riders/schemas/rider.schema';
import { Customer, CustomerSchema } from '../../crm/schemas/customer.schema';
import { FreeDayCredit, FreeDayCreditSchema } from '../../delivery/rewards/schemas/free-day-credit.schema';
import { EngagementPushLog, EngagementPushLogSchema } from './schemas/engagement-push-log.schema';
import { EngagementMuteRule, EngagementMuteRuleSchema } from './schemas/engagement-mute-rule.schema';
import {
  EngagementTemplateConfig,
  EngagementTemplateConfigSchema,
} from './schemas/engagement-template-config.schema';
import { InAppNotification, InAppNotificationSchema } from './schemas/in-app-notification.schema';
import { SmsFallbackLog, SmsFallbackLogSchema } from './schemas/sms-fallback-log.schema';
import { EngagementFeedbackController } from './engagement-feedback.controller';
import { NotificationsInboxController } from './notifications-inbox.controller';
import { AdminEngagementController } from './admin-engagement.controller';
import { AdminNotificationOpsController } from './admin-notification-ops.controller';
import { RideEngagementService } from './ride-engagement.service';
import { EngagementPushService } from './engagement-push.service';
import { EngagementPushSchedulerService } from './engagement-push-scheduler.service';
import { NotificationDailySchedulerService } from './notification-daily-scheduler.service';
import { CustomerPass, CustomerPassSchema } from '../pass/schemas/customer-pass.schema';
import {
  CustomerDiscountUsage,
  CustomerDiscountUsageSchema,
} from '../../delivery/rewards/schemas/customer-discount-usage.schema';
import {
  RiderAvailability,
  RiderAvailabilitySchema,
} from '../../delivery/riders/schemas/rider-availability.schema';

/**
 * Engagement APIs + channel router + scheduler (Phases 2-3): feedback +
 * auto-mute, unified inbox, admin template toggles + channel-split metrics,
 * inbox -> FCM -> strict SMS fallback dispatch and IST cron-like scheduler.
 */
@Module({
  imports: [
    PushModule,
    RewardsCoreModule,
    MongooseModule.forFeature([
      { name: EngagementPushLog.name, schema: EngagementPushLogSchema },
      { name: EngagementMuteRule.name, schema: EngagementMuteRuleSchema },
      { name: EngagementTemplateConfig.name, schema: EngagementTemplateConfigSchema },
      { name: InAppNotification.name, schema: InAppNotificationSchema },
      { name: SmsFallbackLog.name, schema: SmsFallbackLogSchema },
      { name: Ride.name, schema: RideSchema },
      { name: Rider.name, schema: RiderSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: FreeDayCredit.name, schema: FreeDayCreditSchema },
      { name: CustomerPass.name, schema: CustomerPassSchema },
      { name: CustomerDiscountUsage.name, schema: CustomerDiscountUsageSchema },
      { name: RiderAvailability.name, schema: RiderAvailabilitySchema },
    ]),
  ],
  controllers: [
    EngagementFeedbackController,
    NotificationsInboxController,
    AdminEngagementController,
    AdminNotificationOpsController,
  ],
  providers: [
    RideEngagementService,
    EngagementPushService,
    EngagementPushSchedulerService,
    NotificationDailySchedulerService,
  ],
  exports: [
    RideEngagementService,
    EngagementPushService,
    EngagementPushSchedulerService,
    NotificationDailySchedulerService,
    MongooseModule,
  ],
})
export class RideEngagementModule {}
