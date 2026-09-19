import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TenantDocument = HydratedDocument<Tenant>;

@Schema({ timestamps: true })
export class Tenant {
  @Prop({ required: true }) name: string;
  @Prop({ required: true, unique: true, lowercase: true, trim: true }) slug: string;
  @Prop({ required: true, unique: true, index: true }) companyId: string;
  @Prop({ required: true, lowercase: true, trim: true }) adminEmail: string;
  @Prop({ required: true }) adminUserId: string;

  @Prop({
    default: 'trial_pending_payment',
    enum: ['trial_pending_payment', 'trial_active', 'active', 'past_due', 'suspended', 'trial_expired', 'expired_wiped', 'frozen'],
  })
  status: string;

  @Prop({ default: 'single', enum: ['single', 'multi'] })
  locationAccessMode: string;

  @Prop({ default: 1 })
  locationLimit: number;

  @Prop({ default: false })
  trialFeePaid: boolean;

  @Prop({ default: false })
  onboardingCompleted: boolean;

  @Prop()
  trialExpiresAt?: Date;

  @Prop()
  gracePeriodStartedAt?: Date;

  @Prop()
  dataWipedAt?: Date;

  @Prop()
  currentPlanId?: string;

  @Prop()
  subscriptionExpiresAt?: Date;

  // SuperAdmin Dynamic Quota & Expiry Overrides
  @Prop()
  customTrialBookingLimit?: number;

  @Prop()
  customTrialVehicleLimit?: number;

  @Prop()
  customTrialDriverLimit?: number;

  @Prop()
  customTrialBranchLimit?: number;

  @Prop()
  customTrialStaffLimit?: number;

  @Prop()
  lastExpiryAlertSentAt?: Date;

  @Prop({ default: false })
  isFrozenOverride?: boolean;

  @Prop({ default: false })
  isLockoutBypassed?: boolean;

  // Phase 5 harden: removed — never store plaintext initialTempPassword.

  @Prop()
  referredByPartnerId?: string;

  @Prop({ uppercase: true, trim: true })
  referralPromoCode?: string;
}

export const TenantSchema = SchemaFactory.createForClass(Tenant);
