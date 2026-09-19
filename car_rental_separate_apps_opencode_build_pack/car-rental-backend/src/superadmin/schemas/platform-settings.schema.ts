import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PlatformSettingsDocument = HydratedDocument<PlatformSettings>;

@Schema({ timestamps: true })
export class PlatformSettings {
  @Prop({ default: 'global_config', unique: true, index: true })
  configKey: string;

  // Free Trial Resource Quotas
  @Prop({ default: 10, min: 1 })
  trialBookingLimit: number;

  @Prop({ default: 10, min: 1 })
  defaultTrialBookingLimit: number;

  @Prop({ default: 3, min: 1 })
  trialVehicleLimit: number;

  @Prop({ default: 3, min: 1 })
  defaultTrialVehicleLimit: number;

  @Prop({ default: 2, min: 1 })
  trialDriverLimit: number;

  @Prop({ default: 2, min: 1 })
  defaultTrialDriverLimit: number;

  @Prop({ default: 1, min: 1 })
  trialBranchLimit: number;

  @Prop({ default: 1, min: 1 })
  defaultTrialBranchLimit: number;

  @Prop({ default: 2, min: 1 })
  trialStaffLimit: number;

  @Prop({ default: 2, min: 1 })
  defaultTrialStaffLimit: number;

  @Prop({ default: 25, min: 1 })
  defaultTrialCustomerLimit: number;

  @Prop({ default: 30, min: 1 })
  defaultTrialLeadLimit: number;

  @Prop({ default: 50000, min: 0 })
  defaultTrialMonthlyRevenueCapINR: number;

  @Prop({ default: 7, min: 1 })
  trialDurationDays: number;

  @Prop({ default: true })
  trialFeeRequired: boolean;

  @Prop({ default: 11, min: 0 })
  trialFeeAmountINR: number;

  @Prop({ default: 'test_only', enum: ['disabled', 'test_only', 'enabled'] })
  trialMarketingAllowed: string;

  @Prop({ default: 'sample_only', enum: ['disabled', 'sample_only', 'enabled'] })
  trialExportAllowed: string;

  // Expiration & Lockout Policies
  @Prop({ default: 7, min: 1 })
  warningNoticeDays: number;

  @Prop({ default: 7, min: 1 })
  expiryWarningDays: number;

  @Prop({ default: 3, min: 0 })
  gracePeriodDays: number;

  @Prop({ default: 3, min: 0 })
  freezeGraceDays: number;

  @Prop({ default: 14, min: 1 })
  autoLockoutSuspensionDays: number;

  @Prop({ default: true })
  enableDailyExpiryAlertCron: boolean;

  @Prop({ default: true })
  allowDataExportInFreezeMode: boolean;

  // Feature, Channel & Discount Gating
  @Prop({ default: false })
  allowPromotionsInTrial: boolean;

  @Prop({ default: false })
  allowWhatsAppDispatchGlobally: boolean;

  @Prop({ default: true })
  allowCustomDiscountsInTrial: boolean;

  @Prop({ default: true })
  allowCustomerPortalInTrial: boolean;

  @Prop({ default: false })
  allowOnlinePaymentGatewayInTrial: boolean;

  @Prop({
    type: [String],
    default: ['/saas', '/auth', '/settings/export', '/tenant-support', '/users/profile', '/users/me'],
  })
  whitelistedRoutes: string[];

  @Prop({
    type: [String],
    default: ['pay', 'export', 'support', 'logout', 'view'],
  })
  whitelistedActions: string[];

  @Prop()
  updatedBy?: string;
}

export const PlatformSettingsSchema = SchemaFactory.createForClass(PlatformSettings);
