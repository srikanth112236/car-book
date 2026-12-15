import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MetaWebhookController } from './meta-webhook.controller';
import { MetaWebhookService } from './meta-webhook.service';
import { MetaConnectionsController } from './meta-connections.controller';
import { MetaOAuthService } from './meta-oauth.service';
import { MetaConnection, MetaConnectionSchema } from './schemas/meta-connection.schema';
import { MetaLeadEvent, MetaLeadEventSchema } from './schemas/meta-lead-event.schema';
import {
  MetaOAuthSession,
  MetaOAuthSessionSchema,
} from './schemas/meta-oauth-session.schema';
import { CrmModule } from '../crm/crm.module';
import { AuditModule } from '../common/audit/audit.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MetaConnection.name, schema: MetaConnectionSchema },
      { name: MetaLeadEvent.name, schema: MetaLeadEventSchema },
      { name: MetaOAuthSession.name, schema: MetaOAuthSessionSchema },
    ]),
    CrmModule,
    AuditModule,
  ],
  controllers: [MetaWebhookController, MetaConnectionsController],
  providers: [MetaWebhookService, MetaOAuthService],
  exports: [MetaWebhookService, MetaOAuthService],
})
export class MetaWebhookModule {}
