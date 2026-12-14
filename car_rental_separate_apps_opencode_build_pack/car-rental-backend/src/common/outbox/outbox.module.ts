import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { OutboxEvent, OutboxEventSchema } from './outbox-event.schema';
import { OutboxService } from './outbox.service';
import { OutboxController } from './outbox.controller';
import { TenantWebhook, TenantWebhookSchema } from '../../settings/schemas/tenant-webhook.schema';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: OutboxEvent.name, schema: OutboxEventSchema },
      { name: TenantWebhook.name, schema: TenantWebhookSchema },
    ]),
  ],
  providers: [OutboxService],
  controllers: [OutboxController],
  exports: [OutboxService],
})
export class OutboxModule {}
