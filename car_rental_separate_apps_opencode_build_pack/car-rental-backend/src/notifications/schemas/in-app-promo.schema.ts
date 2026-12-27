import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type InAppPromoFormat =
  | 'story_strip'
  | 'floating_pill'
  | 'bottom_sheet'
  | 'route_sheet'
  | 'scratch_card'
  | 'reward_wheel'
  | 'countdown_hero'
  | 'interactive_slider'
  | 'streak_bar'
  | 'share_sheet'
  | 'confetti_modal';

export type InAppPromoTrigger =
  | 'app_open'
  | 'app_resume'
  | 'home_view'
  | 'fare_check'
  | 'post_ride';

export type InAppPromoEventType =
  | 'impression'
  | 'interact'
  | 'claim'
  | 'coupon_copy'
  | 'apply'
  | 'dismiss';

export type InAppPromoTemplateDocument = InAppPromoTemplate & Document;
export type InAppPromoEventDocument = InAppPromoEvent & Document;
export type InAppPromoClaimDocument = InAppPromoClaim & Document;
export type InAppPromoBroadcastLogDocument = InAppPromoBroadcastLog & Document;

@Schema({ collection: 'in_app_promo_templates', timestamps: true })
export class InAppPromoTemplate {
  @Prop({ required: true, unique: true, index: true })
  key!: string;

  @Prop({ required: true })
  name!: string;

  @Prop({
    type: String,
    required: true,
    enum: [
      'story_strip',
      'floating_pill',
      'bottom_sheet',
      'route_sheet',
      'scratch_card',
      'reward_wheel',
      'countdown_hero',
      'interactive_slider',
      'streak_bar',
      'share_sheet',
      'confetti_modal',
    ],
  })
  format!: InAppPromoFormat;

  @Prop({ type: String, required: true, default: 'customer', enum: ['customer'] })
  audience!: 'customer';

  @Prop({ required: true })
  title!: string;

  @Prop({ required: true })
  body!: string;

  @Prop({ default: 'Book now' })
  ctaLabel!: string;

  @Prop({ default: '/book' })
  deepLink!: string;

  @Prop({ default: '' })
  couponCode!: string;

  @Prop({ default: '' })
  imageUrl!: string;

  @Prop({ default: '#0F766E' })
  accentColor!: string;

  @Prop({
    type: String,
    required: true,
    default: 'app_open',
    enum: ['app_open', 'app_resume', 'home_view', 'fare_check', 'post_ride'],
  })
  trigger!: InAppPromoTrigger;

  /** Empty array means all R1 lifecycle segments. */
  @Prop({ type: [String], default: [] })
  segmentFilter!: string[];

  @Prop({ default: 100 })
  priority!: number;

  @Prop({ default: 24, min: 0 })
  cooldownHours!: number;

  @Prop({ default: 3, min: 1 })
  maxImpressionsPerUser!: number;

  /** Interactive payload (reward range, streak goal, slider config, wheel slices, etc.). */
  @Prop({ type: Object, default: {} })
  interactiveConfig!: Record<string, any>;

  /** Total claim cap (0 = unlimited). */
  @Prop({ default: 0, min: 0 })
  totalClaimsLimit!: number;

  @Prop({ default: 0, min: 0 })
  claimsCount!: number;

  @Prop({ type: Date, default: null })
  startsAt?: Date | null;

  @Prop({ type: Date, default: null })
  endsAt?: Date | null;

  /** Days of week (0=Sun..6=Sat). Empty array = every day. */
  @Prop({ type: [Number], default: [] })
  scheduleDays!: number[];

  /** Optional daily start window HH:mm in template timezone. */
  @Prop({ type: String, default: '' })
  windowStart!: string;

  /** Optional daily end window HH:mm in template timezone. */
  @Prop({ type: String, default: '' })
  windowEnd!: string;

  @Prop({ type: String, default: 'Asia/Kolkata' })
  timezone!: string;

  @Prop({ default: false, index: true })
  active!: boolean;

  @Prop({ default: false })
  isSystemSeed!: boolean;
}

@Schema({ collection: 'in_app_promo_events', timestamps: true })
export class InAppPromoEvent {
  @Prop({ required: true, index: true })
  templateId!: string;

  @Prop({ required: true, index: true })
  templateKey!: string;

  @Prop({ required: true, index: true })
  userId!: string;

  @Prop({ default: 'platform_global', index: true })
  companyId!: string;

  @Prop({
    type: String,
    required: true,
    enum: ['impression', 'interact', 'claim', 'coupon_copy', 'apply', 'dismiss'],
    index: true,
  })
  eventType!: InAppPromoEventType;

  @Prop({ type: Object, default: {} })
  meta!: Record<string, any>;
}

@Schema({ collection: 'in_app_promo_claims', timestamps: true })
export class InAppPromoClaim {
  @Prop({ required: true, index: true })
  templateId!: string;

  @Prop({ required: true, index: true })
  templateKey!: string;

  @Prop({ required: true, index: true })
  userId!: string;

  @Prop({ default: 'platform_global', index: true })
  companyId!: string;

  @Prop({ default: 0 })
  rewardAmountRs!: number;

  @Prop({ default: '' })
  couponCode!: string;

  @Prop({ type: String, default: 'claimed', enum: ['claimed', 'applied', 'expired'] })
  status!: 'claimed' | 'applied' | 'expired';

  @Prop({ type: Object, default: {} })
  rewardMeta!: Record<string, any>;
}

export const InAppPromoTemplateSchema = SchemaFactory.createForClass(InAppPromoTemplate);
export const InAppPromoEventSchema = SchemaFactory.createForClass(InAppPromoEvent);
export const InAppPromoClaimSchema = SchemaFactory.createForClass(InAppPromoClaim);

@Schema({ collection: 'in_app_promo_broadcast_logs', timestamps: true })
export class InAppPromoBroadcastLog {
  @Prop({ type: String, required: true, index: true })
  templateId!: string;

  @Prop({ type: String, required: true })
  templateKey!: string;

  @Prop({ type: String, default: '' })
  templateName!: string;

  @Prop({ type: String, default: '' })
  format!: string;

  @Prop({ type: String, default: 'all_customers' })
  scope!: string;

  @Prop({ type: Number, default: 0 })
  durationMinutes!: number;

  @Prop({ type: Number, default: 0 })
  delayMinutes!: number;

  @Prop({ type: Boolean, default: false })
  dryRun!: boolean;

  @Prop({ type: Date, default: null })
  firesAt?: Date | null;

  @Prop({ type: Date, default: null })
  expiresAt?: Date | null;
}

export const InAppPromoBroadcastLogSchema = SchemaFactory.createForClass(InAppPromoBroadcastLog);
InAppPromoBroadcastLogSchema.index({ createdAt: -1 });

InAppPromoEventSchema.index({ templateId: 1, userId: 1, eventType: 1, createdAt: -1 });
InAppPromoClaimSchema.index({ templateId: 1, userId: 1 }, { unique: true });
