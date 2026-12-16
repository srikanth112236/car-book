import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TenantDocument = HydratedDocument<Tenant>;

@Schema({ timestamps: true })
export class Tenant {
  @Prop({ required: true }) name: string;
  @Prop({ required: true, unique: true, lowercase: true, trim: true }) slug: string;
  @Prop({ required: true, unique: true, index: true }) companyId: string;
  @Prop({ index: true }) accountId?: string;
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
  onboardingCompletedAt?: Date;

  @Prop({ default: 1, min: 1, max: 20 })
  onboardingStep: number;

  @Prop({ type: Object, default: {} })
  onboardingChecklist: Record<string, any>;

  @Prop({ type: Object, default: {} })
  onboardingDraft?: Record<string, any>;

  @Prop({ default: false })
  onboardingSkipped?: boolean;

  @Prop()
  onboardingStartedAt?: Date;

  @Prop({ default: 1 })
  onboardingVersion?: number;

  /** Set once the first-run workspace setup splash has been shown. */
  @Prop()
  setupSplashSeenAt?: Date;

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

  // SuperAdmin per-tenant entitlement overrides. Undefined inherits the plan.
  @Prop({ type: Object, default: {} })
  limitOverrides?: Record<string, number>;

  @Prop({ type: Object, default: {} })
  featureOverrides?: Record<string, boolean>;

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
  customTrialMonthlyRevenueCapINR?: number;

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

  // Cost governance (M11)
  @Prop({ type: [String], default: [] }) costTags?: string[];
  @Prop() costCenter?: string;
  @Prop({ default: 0, min: 0 }) budgetMonthlyINR?: number;
  @Prop({ default: 80, min: 1, max: 100 }) budgetAlertPercent?: number;
}

export const TenantSchema = SchemaFactory.createForClass(Tenant);
