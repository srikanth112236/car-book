import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MetaWebhookController } from './meta-webhook.controller';
import { MetaWebhookService } from './meta-webhook.service';
import { MetaConnectionsController } from './meta-connections.controller';
import { MetaConnection, MetaConnectionSchema } from './schemas/meta-connection.schema';
import { MetaLeadEvent, MetaLeadEventSchema } from './schemas/meta-lead-event.schema';
import { CrmModule } from '../crm/crm.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MetaConnection.name, schema: MetaConnectionSchema },
      { name: MetaLeadEvent.name, schema: MetaLeadEventSchema },
    ]),
    CrmModule,
  ],
  controllers: [MetaWebhookController, MetaConnectionsController],
  providers: [MetaWebhookService],
  exports: [MetaWebhookService],
})
export class MetaWebhookModule {}
