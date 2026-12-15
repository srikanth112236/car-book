import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MetaConnectionDocument = HydratedDocument<MetaConnection>;

@Schema({ timestamps: true, collection: 'metaconnections' })
export class MetaConnection {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) pageId: string;
  @Prop({ index: true }) formId?: string;
  @Prop({ default: true }) active: boolean;
  @Prop() name?: string;
  @Prop() createdBy?: string;
  @Prop() pageName?: string;
  @Prop() formName?: string;
  /** Encrypted page access token from OAuth; never returned by the API. */
  @Prop() pageAccessTokenEnc?: string;
  @Prop() tokenExpiresAt?: Date;
  @Prop({ default: 'missing', enum: ['connected', 'missing', 'needs_reauth'] })
  tokenStatus?: string;
  @Prop() oauthUserId?: string;
  @Prop() oauthUserName?: string;
  @Prop() connectedAt?: Date;
  @Prop() lastSyncAt?: Date;
  @Prop() lastLeadAt?: Date;
  @Prop({ default: 0 }) leadCount?: number;
  @Prop({ default: false }) webhookSubscribed?: boolean;
  /** Meta field name -> CRM lead mapping (name/phone/email/city/notes). */
  @Prop({ type: Object, default: {} }) fieldMap?: Record<string, string>;
}

export const MetaConnectionSchema = SchemaFactory.createForClass(MetaConnection);
MetaConnectionSchema.index({ pageId: 1, formId: 1 });
MetaConnectionSchema.index({ companyId: 1, active: 1 });
