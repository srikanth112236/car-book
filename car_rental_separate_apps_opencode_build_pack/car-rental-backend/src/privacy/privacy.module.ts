import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PrivacyController } from './privacy.controller';
import { PrivacyService } from './privacy.service';
import { PrivacySelfController } from './privacy-self.controller';
import { PrivacySelfService } from './privacy-self.service';
import { PrivacyRequest, PrivacyRequestSchema } from '../portal/schemas/privacy-request.schema';
import {
  PrivacyRetentionRun,
  PrivacyRetentionRunSchema,
} from './schemas/privacy-retention-run.schema';
import {
  PrivacyRetentionPolicy,
  PrivacyRetentionPolicySchema,
} from './schemas/privacy-retention-policy.schema';
import {
  PrivacyDeletionRequest,
  PrivacyDeletionRequestSchema,
} from './schemas/privacy-deletion-request.schema';
import { CaptainKycRecord, CaptainKycRecordSchema } from '../captain-kyc/schemas/captain-kyc-record.schema';
import { CaptainKycModule } from '../captain-kyc/captain-kyc.module';
import { Rider, RiderSchema } from '../delivery/riders/schemas/rider.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Upload, UploadSchema } from '../uploads/schemas/upload.schema';
import { PushModule } from '../push/push.module';
import { UploadsModule } from '../uploads/uploads.module';
import { AuditModule } from '../common/audit/audit.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PrivacyRequest.name, schema: PrivacyRequestSchema },
      { name: PrivacyRetentionRun.name, schema: PrivacyRetentionRunSchema },
      { name: PrivacyRetentionPolicy.name, schema: PrivacyRetentionPolicySchema },
      { name: PrivacyDeletionRequest.name, schema: PrivacyDeletionRequestSchema },
      { name: CaptainKycRecord.name, schema: CaptainKycRecordSchema },
      { name: Rider.name, schema: RiderSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Upload.name, schema: UploadSchema },
    ]),
    CaptainKycModule,
    PushModule,
    UploadsModule,
    AuditModule,
  ],
  controllers: [PrivacyController, PrivacySelfController],
  providers: [PrivacyService, PrivacySelfService],
  exports: [PrivacyService, PrivacySelfService],
})
export class PrivacyModule {}
