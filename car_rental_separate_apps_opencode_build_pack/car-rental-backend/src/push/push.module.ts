import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PushController } from './push.controller';
import { SuperadminPushController } from './superadmin-push.controller';
import {
  PushSubscription,
  PushSubscriptionSchema,
} from './schemas/push-subscription.schema';
import { WebPushService } from './web-push.service';
import { MessagingModule } from '../messaging/messaging.module';
import { SuperAdminGuard } from '../common/guards/superadmin.guard';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PushSubscription.name, schema: PushSubscriptionSchema },
    ]),
    MessagingModule,
  ],
  providers: [WebPushService, SuperAdminGuard],
  controllers: [PushController, SuperadminPushController],
  exports: [WebPushService],
})
export class PushModule {}
