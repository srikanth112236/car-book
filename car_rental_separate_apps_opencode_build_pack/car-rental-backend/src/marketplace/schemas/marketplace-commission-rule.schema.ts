import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MarketplaceCommissionRuleDocument = HydratedDocument<MarketplaceCommissionRule>;

/**
 * Commission rule resolved at quote time and snapshotted onto the booking.
 * Later rule edits never change an existing booking's snapshot.
 */
@Schema({ timestamps: true, collection: 'marketplace_commission_rules' })
export class MarketplaceCommissionRule {
  @Prop({ required: true, index: true }) ruleId: string;
  @Prop({ required: true, index: true }) ownerCompanyId: string;
  /** When set, the rule applies to one seller only. Tenant defaults omit it. */
  @Prop({ index: true }) sellerId?: string;
  @Prop({ index: true }) tenantId?: string;
  @Prop() categoryCode?: string;

  @Prop({ default: 'percent', enum: ['percent', 'flat', 'tiered'] }) type: string;
  @Prop({ default: 0, min: 0 }) value: number;
  @Prop({ type: [Object], default: [] }) tiers?: Record<string, any>[];
  @Prop({ default: 0, min: 0 }) capAmount?: number;
  @Prop({ default: 0, min: 0 }) minAmount?: number;

  @Prop() effectiveFrom?: Date;
  @Prop() effectiveTo?: Date;
  @Prop({ default: true }) active: boolean;
  @Prop() createdBy?: string;
}

export const MarketplaceCommissionRuleSchema = SchemaFactory.createForClass(MarketplaceCommissionRule);
MarketplaceCommissionRuleSchema.index({ ownerCompanyId: 1, sellerId: 1, active: 1 });
MarketplaceCommissionRuleSchema.index({ ownerCompanyId: 1, tenantId: 1, active: 1 });
