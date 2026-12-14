import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ApprovalRequest, ApprovalRequestSchema } from './approval-request.schema';
import { ApprovalsService } from './approvals.service';
import { ApprovalsController } from './approvals.controller';
import { NotificationsModule } from '../../notifications/notifications.module';
import { PushModule } from '../../push/push.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: ApprovalRequest.name, schema: ApprovalRequestSchema }]),
    NotificationsModule,
    PushModule,
  ],
  providers: [ApprovalsService],
  controllers: [ApprovalsController],
  exports: [ApprovalsService],
})
export class ApprovalsModule {}
