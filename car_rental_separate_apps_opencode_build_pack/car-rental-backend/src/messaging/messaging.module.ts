import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  MessagingSettings,
  MessagingSettingsSchema,
} from './schemas/messaging-settings.schema';
import {
  PlatformMessagingConfig,
  PlatformMessagingConfigSchema,
} from './schemas/platform-messaging-config.schema';
import {
  AppNotification,
  AppNotificationSchema,
} from '../notifications/schemas/notification.schema';
import { MessagingSettingsService } from './messaging-settings.service';
import { MessagingReceiptsService } from './messaging-receipts.service';
import { PlatformMessagingService } from './platform-messaging.service';
import {
  MessagingController,
  MessagingReceiptsController,
} from './messaging-receipts.controller';
import { AuditModule } from '../common/audit/audit.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MessagingSettings.name, schema: MessagingSettingsSchema },
      { name: PlatformMessagingConfig.name, schema: PlatformMessagingConfigSchema },
      { name: AppNotification.name, schema: AppNotificationSchema },
    ]),
    AuditModule,
  ],
  controllers: [MessagingController, MessagingReceiptsController],
  providers: [MessagingSettingsService, MessagingReceiptsService, PlatformMessagingService],
  exports: [MessagingSettingsService, MessagingReceiptsService, PlatformMessagingService],
})
export class MessagingModule {}
