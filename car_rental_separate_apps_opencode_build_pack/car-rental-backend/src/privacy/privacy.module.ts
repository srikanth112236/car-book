import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PrivacyController } from './privacy.controller';
import { PrivacyService } from './privacy.service';
import { PrivacyRequest, PrivacyRequestSchema } from '../portal/schemas/privacy-request.schema';
import {
  PrivacyRetentionRun,
  PrivacyRetentionRunSchema,
} from './schemas/privacy-retention-run.schema';
import {
  PrivacyRetentionPolicy,
  PrivacyRetentionPolicySchema,
} from './schemas/privacy-retention-policy.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Upload, UploadSchema } from '../uploads/schemas/upload.schema';
import { UploadsModule } from '../uploads/uploads.module';
import { AuditModule } from '../common/audit/audit.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PrivacyRequest.name, schema: PrivacyRequestSchema },
      { name: PrivacyRetentionRun.name, schema: PrivacyRetentionRunSchema },
      { name: PrivacyRetentionPolicy.name, schema: PrivacyRetentionPolicySchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Upload.name, schema: UploadSchema },
    ]),
    UploadsModule,
    AuditModule,
  ],
  controllers: [PrivacyController],
  providers: [PrivacyService],
  exports: [PrivacyService],
})
export class PrivacyModule {}
