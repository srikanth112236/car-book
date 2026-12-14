import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { fieldEncryptionPlugin } from '../../common/security/field-encryption';

export type CustomerDocument = HydratedDocument<Customer>;

@Schema({ timestamps: true })
export class Customer {
  @Prop({ required: true, index: true }) companyId: string;
  /** Explicit link to the login account. Phone/email are fallbacks for legacy rows. */
  @Prop({ index: true }) userId?: string;
  @Prop({ index: true }) branchId?: string;
  @Prop() city?: string;
  @Prop({ required: true }) customerNumber: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) phone: string;
  @Prop() email?: string;
  @Prop() address?: string;
  @Prop() notes?: string;
  @Prop({ type: [String], default: [] }) tags: string[];
  @Prop({ default: 'active', enum: ['active', 'inactive', 'blocked', 'deleted'] }) status: string;
  @Prop() rewardAccountId?: string;
  @Prop() referralCode?: string;
  @Prop({ type: Object }) preferences?: Record<string, any>;
  @Prop({ type: Array }) savedAddresses?: Array<Record<string, any>>;
  @Prop({ type: Object }) corporateGst?: Record<string, any>;
  @Prop({ type: Object }) emergencyContact?: Record<string, any>;
  @Prop({ type: Object }) savedKyc?: Record<string, any>;
  @Prop({ type: [Object], default: [] }) savedPaymentMethods?: Array<Record<string, any>>;
  // Customer success (M12). Server-derived health, explicit churn capture.
  @Prop() lastBookingAt?: Date;
  @Prop() lastCompletedAt?: Date;
  @Prop({ default: 0 }) lifetimeValue?: number;
  @Prop({ default: 0 }) healthScore?: number;
  @Prop({ default: 'unknown', enum: ['healthy', 'watch', 'at-risk', 'churned', 'unknown'] })
  healthBand?: string;
  @Prop() healthUpdatedAt?: Date;
  @Prop({ enum: ['price', 'service', 'availability', 'competitor', 'no_need', 'payment_issue', 'other'] })
  churnReason?: string;
  @Prop() churnNote?: string;
  @Prop() churnedAt?: Date;
  @Prop({ default: true }) dpdpConsentGiven?: boolean;
  @Prop({ default: () => new Date() }) dpdpConsentAt?: Date;
}

export const CustomerSchema = SchemaFactory.createForClass(Customer);
CustomerSchema.plugin(fieldEncryptionPlugin, { objectFields: ['savedKyc'] });
CustomerSchema.index({ companyId: 1, phone: 1 });
CustomerSchema.index({ companyId: 1, customerNumber: 1 }, { unique: true });
