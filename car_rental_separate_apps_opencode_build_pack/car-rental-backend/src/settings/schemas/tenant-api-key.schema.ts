import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TenantApiKeyDocument = HydratedDocument<TenantApiKey>;

@Schema({ timestamps: true, collection: 'tenant-api-keys' })
export class TenantApiKey {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true, unique: true }) prefix: string;
  @Prop({ required: true }) keyHash: string;
  @Prop({ type: [String], default: ['read'] }) scopes: string[];
  @Prop({ default: true }) active: boolean;
  @Prop() createdBy?: string;
  @Prop() lastUsedAt?: Date;
  @Prop({ default: 0 }) usageCount?: number;
  @Prop() lastUsedIp?: string;
  @Prop() lastUsedPath?: string;
  @Prop() lastUsedMethod?: string;
  /** Rotation grace: the old key stays valid until this instant. */
  @Prop() expiresAt?: Date;
  @Prop() rotatedFromId?: string;
  @Prop() replacementId?: string;
}

export const TenantApiKeySchema = SchemaFactory.createForClass(TenantApiKey);
TenantApiKeySchema.index({ companyId: 1, active: 1 });
