import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  PRIVACY_DELETION_REQUEST_STATUSES,
  PRIVACY_SUBJECT_TYPES,
  type PrivacyDeletionRequestStatus,
  type PrivacySubjectType,
} from '../privacy-self.constants';

export type PrivacyDeletionRequestDocument = HydratedDocument<PrivacyDeletionRequest>;

/**
 * Data-subject deletion request (collection `privacy_deletion_requests`).
 * Retains only category/reason codes and statuses — no raw PII payloads.
 * Indexes MUST stay in sync with delivery-index-manifest.ts.
 */
@Schema({ timestamps: true, collection: 'privacy_deletion_requests' })
export class PrivacyDeletionRequest {
  @Prop({ required: true }) requestId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, type: String, enum: PRIVACY_SUBJECT_TYPES }) subjectType: PrivacySubjectType;
  @Prop({ required: true }) subjectId: string;
  @Prop({
    required: true,
    type: String,
    enum: PRIVACY_DELETION_REQUEST_STATUSES,
    default: 'received',
  })
  status: PrivacyDeletionRequestStatus;
  @Prop({ type: Date, required: true, default: () => new Date() }) requestedAt: Date;
  @Prop({ type: Date, default: null }) completedAt: Date | null;
  @Prop({ type: [String], default: [] }) retainedCategories: string[];
  @Prop({ type: [String], default: [] }) erasedCategories: string[];
  @Prop({ type: [String], default: [] }) reasonCodes: string[];
  @Prop({ default: 0, min: 0 }) version: number;
  @Prop() note?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const PrivacyDeletionRequestSchema = SchemaFactory.createForClass(PrivacyDeletionRequest);

// Keep names/keys in sync with delivery-index-manifest.ts (`privacydeletionrequests`).
PrivacyDeletionRequestSchema.index(
  { requestId: 1 },
  { unique: true, name: 'ux_privacydeletionrequests_request_id' },
);
PrivacyDeletionRequestSchema.index(
  { companyId: 1, subjectType: 1, subjectId: 1, requestedAt: -1 },
  { name: 'ix_privacydeletionrequests_company_subject' },
);
PrivacyDeletionRequestSchema.index(
  { companyId: 1, status: 1, requestedAt: -1 },
  { name: 'ix_privacydeletionrequests_company_status' },
);
