import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CompanySettingsDocument = HydratedDocument<CompanySettings>;

@Schema({ timestamps: true })
export class CompanySettings {
  @Prop({ required: true, unique: true, index: true }) companyId: string;
  @Prop() companyName?: string;
  @Prop() logoUrl?: string;
  @Prop() website?: string;
  @Prop() address?: string;
  @Prop() city?: string;
  @Prop() state?: string;
  @Prop() pincode?: string;
  @Prop() contactEmail?: string;
  @Prop() contactPhone?: string;
  @Prop() taxId?: string;
  @Prop() gstin?: string;
  @Prop() stateCode?: string;
  /** Rental models offered by the business (self-drive, chauffeur, CaaS, etc.). */
  @Prop({ type: [String], default: [] }) rentalModels?: string[];
  @Prop({ default: false }) gstEnabled?: boolean;
  @Prop({ default: 0 }) taxRate?: number;
  @Prop({ default: 'INR' }) currency?: string;
  /** Display-only currency for this tenant; ledger/payments stay in currency. */
  @Prop() displayCurrency?: string;
  @Prop({ default: 'en-IN' }) locale?: string;
  @Prop({ default: 'Asia/Kolkata' }) timezone?: string;
  @Prop({ type: Object, default: {} }) bookingRules?: Record<string, any>;
  @Prop({ default: 499 }) doorstepFee?: number;
  @Prop({ type: Object, default: {} }) cancellationPolicy?: Record<string, any>;
  @Prop({ type: Object, default: {} }) rewardRules?: Record<string, any>;
  @Prop({ type: Object, default: {} }) referralRules?: Record<string, any>;
  @Prop({ type: Object, default: {} }) paymentSettings?: Record<string, any>;
  @Prop({ type: Object, default: {} }) notificationSettings?: Record<string, any>;
  @Prop({ type: Object, default: {} }) approvals?: Record<string, any>;
  @Prop({ type: Object, default: {} }) integrations?: Record<string, any>;
  @Prop({ type: Object, default: {} }) leadScoringRules?: Record<string, any>;
  /** Empty = every asset class is allowed. */
  @Prop({ type: [String], default: [] }) enabledAssetClasses?: string[];
}

export const CompanySettingsSchema = SchemaFactory.createForClass(CompanySettings);
