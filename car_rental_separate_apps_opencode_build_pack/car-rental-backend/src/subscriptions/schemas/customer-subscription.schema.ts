import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { fieldEncryptionPlugin } from '../../common/security/field-encryption';

export type CustomerSubscriptionDocument = HydratedDocument<CustomerSubscription>;

@Schema({ timestamps: true })
export class CustomerSubscription {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ index: true })
  branchId?: string;

  @Prop({ required: true, index: true })
  customerId: string;

  @Prop()
  customerName?: string;

  @Prop()
  customerPhone?: string;

  @Prop()
  customerEmail?: string;

  @Prop({ required: true })
  planId: string;

  @Prop()
  planName?: string;

  @Prop({ required: true, default: 'Active', enum: ['Active', 'Paused', 'Cancelled', 'PendingSwap', 'PendingConfirmation', 'PendingReturn', 'Closed', 'ClosedWithDeduction'] })
  status: string;

  @Prop()
  currentVehicleId?: string;

  @Prop()
  currentVehicle?: string;

  @Prop({ default: 0 })
  swapsUsedThisMonth: number;

  @Prop({ default: 1 })
  durationMonths: number;

  @Prop()
  qrPassCode?: string;

  @Prop() qrExpiresAt?: Date;
  @Prop() qrUsedAt?: Date;

  @Prop({ default: true })
  kycVerified: boolean;

  @Prop({ default: false })
  assignedByAdmin: boolean;

  @Prop({ type: Array, default: [] })
  swapHistory: Array<{
    requestedAt: Date;
    processedAt?: Date;
    fromVehicleId?: string;
    toVehicleId: string;
    status: 'Pending' | 'Approved' | 'Completed' | 'Rejected';
    notes?: string;
    qrVerifiedAt?: Date;
  }>;

  @Prop({ required: true })
  currentPeriodStart: Date;

  @Prop({ required: true })
  currentPeriodEnd: Date;

  @Prop({ default: true })
  autoRenew: boolean;

  @Prop({ default: 'monthly', enum: ['monthly', 'annual'] })
  billingType: string;

  @Prop()
  monthlyFee?: number;

  @Prop()
  firstPaymentAmount?: number;

  @Prop()
  promoCode?: string;

  @Prop({ default: 0 })
  promoDiscount?: number;

  @Prop({ type: Object })
  promoSnapshot?: Record<string, any>;

  @Prop({ type: Object, default: {} })
  kycDocuments?: Record<string, any>;

  @Prop({ type: Object, default: {} })
  pickupHandover?: Record<string, any>;

  @Prop({ type: Object, default: {} })
  returnHandover?: Record<string, any>;

  @Prop({ default: 'pending', enum: ['pending', 'requested', 'submitted', 'verified', 'paid'] })
  paymentStatus: string;

  @Prop({ type: Object, default: {} })
  paymentDetails?: Record<string, any>;

  @Prop({ type: Object, default: {} })
  finalInvoice?: Record<string, any>;

  @Prop({ type: Object, default: {} })
  agreementSummary?: Record<string, any>;
}

export const CustomerSubscriptionSchema = SchemaFactory.createForClass(CustomerSubscription);
CustomerSubscriptionSchema.plugin(fieldEncryptionPlugin, { objectFields: ['kycDocuments'] });
CustomerSubscriptionSchema.index({ companyId: 1, customerId: 1 });
CustomerSubscriptionSchema.index({ companyId: 1, branchId: 1 });
