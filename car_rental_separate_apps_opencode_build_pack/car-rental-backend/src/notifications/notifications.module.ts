import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AppNotification, AppNotificationSchema } from './schemas/notification.schema';import { FollowUp, FollowUpSchema } from '../crm/schemas/followup.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { FLEET_RIDE_MODEL, Ride, RideSchema } from '../fleet/schemas/ride.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Invoice, InvoiceSchema } from '../finance/schemas/invoice.schema';
import {
  CustomerSubscription,
  CustomerSubscriptionSchema,
} from '../subscriptions/schemas/customer-subscription.schema';
import { RewardTxn, RewardTxnSchema } from '../rewards/schemas/reward-txn.schema';
import {
  NotificationTemplate,
  NotificationTemplateSchema,
} from './schemas/notification-template.schema';
import {
  RetentionConfig,
  RetentionConfigSchema,
} from './schemas/retention-config.schema';
import {
  RetentionDecisionLog,
  RetentionDecisionLogSchema,
} from './schemas/retention-decision-log.schema';
import { RetentionEngineService } from './retention-engine.service';
import {
  InAppPromoBroadcastLog,
  InAppPromoBroadcastLogSchema,
  InAppPromoClaim,
  InAppPromoClaimSchema,
  InAppPromoEvent,
  InAppPromoEventSchema,
  InAppPromoTemplate,
  InAppPromoTemplateSchema,
} from './schemas/in-app-promo.schema';
import { InAppPromosService } from './in-app-promos.service';
import {
  PortalInAppPromosController,
  SuperadminInAppPromosController,
} from './in-app-promos.controller';
import { NotificationTemplateService } from './notification-template.service';
import { NotificationTemplatesController } from './notification-templates.controller';
import { SuperadminNotificationTemplatesController } from './superadmin-notification-templates.controller';
import { SuperadminNotificationOpsController } from './superadmin-notification-ops.controller';
import { SuperAdminGuard } from '../common/guards/superadmin.guard';
import { AuditModule } from '../common/audit/audit.module';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { RealtimeController } from './realtime.controller';
import { TasksService } from './tasks.service';
import { RealtimeGateway } from './realtime.gateway';
import {
  EmailProvider,
  InAppProvider,
  PushProvider,
  SmsProvider,
  WhatsappProvider,
} from './channels/channel.providers';
import { RewardsModule } from '../rewards/rewards.module';
import { PushModule } from '../push/push.module';
import { MessagingModule } from '../messaging/messaging.module';
import { NotificationPreferencesController } from './notification-preferences.controller';

import { EmailCredentialsService } from './email-credentials.service';

@Module({
  imports: [
    RewardsModule,
    PushModule,
    MessagingModule,
    AuditModule,
    MongooseModule.forFeature([
      { name: AppNotification.name, schema: AppNotificationSchema },
      { name: NotificationTemplate.name, schema: NotificationTemplateSchema },
      { name: RetentionConfig.name, schema: RetentionConfigSchema },
      { name: RetentionDecisionLog.name, schema: RetentionDecisionLogSchema },
      { name: InAppPromoTemplate.name, schema: InAppPromoTemplateSchema },
      { name: InAppPromoEvent.name, schema: InAppPromoEventSchema },
      { name: InAppPromoClaim.name, schema: InAppPromoClaimSchema },
      { name: InAppPromoBroadcastLog.name, schema: InAppPromoBroadcastLogSchema },
      { name: FollowUp.name, schema: FollowUpSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: FLEET_RIDE_MODEL, schema: RideSchema },
      { name: User.name, schema: UserSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Invoice.name, schema: InvoiceSchema },
      { name: CustomerSubscription.name, schema: CustomerSubscriptionSchema },
      { name: RewardTxn.name, schema: RewardTxnSchema },
    ]),
  ],
  providers: [
    NotificationsService,
    NotificationTemplateService,
    SuperAdminGuard,
    EmailCredentialsService,
    TasksService,
    RetentionEngineService,
    InAppPromosService,
    RealtimeGateway,
    InAppProvider,
    EmailProvider,
    SmsProvider,
    WhatsappProvider,
    PushProvider,
  ],
  controllers: [
    NotificationsController,
    NotificationPreferencesController,
    RealtimeController,
    NotificationTemplatesController,
    SuperadminNotificationTemplatesController,
    SuperadminNotificationOpsController,
    SuperadminInAppPromosController,
    PortalInAppPromosController,
  ],
  exports: [
    NotificationsService,
    NotificationTemplateService,
    EmailCredentialsService,
    RealtimeGateway,
    TasksService,
    RetentionEngineService,
    InAppPromosService,
  ],
})
export class NotificationsModule {}
