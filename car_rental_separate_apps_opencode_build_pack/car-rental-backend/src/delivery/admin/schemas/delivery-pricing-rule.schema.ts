import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { DELIVERY_VEHICLE_CLASSES } from '../../contracts/common.dto';

export type DeliveryPricingRuleDocument = HydratedDocument<DeliveryPricingRule>;

export interface WeightSlab {
  upToKg: number;
  fee: number;
}

export interface DeliveryCancellationRule {
  stage: 'before_assign' | 'after_assign_before_pickup' | 'after_pickup';
  feeType: 'none' | 'flat' | 'percent_base' | 'not_allowed';
  feeValue?: number;
}

/**
 * Configurable per-zone / per-vehicle-class pricing rule (Chunk 2.1,
 * collection `deliverypricingrules`). Rules are never deleted; quote snapshots
 * keep pricing immutable. Active windows must not overlap for the same
 * company + zone + vehicleClass (validated in the admin service; index in
 * delivery-index-manifest.ts).
 */
@Schema({ timestamps: true, collection: 'deliverypricingrules' })
export class DeliveryPricingRule {
  @Prop({ required: true }) ruleId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) zoneId: string;
  @Prop({ required: true, enum: DELIVERY_VEHICLE_CLASSES }) vehicleClass: string;
  @Prop({ required: true, default: 0, min: 0 }) baseFare: number;
  @Prop({ required: true, default: 0, min: 0 }) perKm: number;
  @Prop({ default: 1, min: 0, max: 40 }) minKm: number;
  @Prop({ type: [Object], default: [] }) weightSlabs: WeightSlab[];
  /** Volume slabs reuse the WeightSlab shape: `upToKg` holds up to cubic metres. */
  @Prop({ type: [Object], default: [] }) volumeSlabs: WeightSlab[];
  @Prop({ default: 0, min: 0 }) loadingFee: number;
  @Prop({ default: 0, min: 0 }) helperFee: number;
  @Prop({ default: 0, min: 0 }) waitingFeePerMin: number;
  @Prop({ default: 0, min: 0 }) fragileFee: number;
  @Prop({ default: 0, min: 0 }) coldChainFee: number;
  @Prop({ default: 0, min: 0 }) nightFee: number;
  @Prop({ default: 0, min: 0 }) platformFee: number;
  @Prop({ default: 0, min: 0, max: 100 }) taxPct: number;
  @Prop({ type: [Object], default: [] }) cancellationPolicy: DeliveryCancellationRule[];
  @Prop({ default: 0, min: 0, max: 100 }) commissionPct: number;
  @Prop() activeFrom?: Date;
  @Prop() activeTo?: Date;
  @Prop({ default: true }) active: boolean;
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
}

export const DeliveryPricingRuleSchema = SchemaFactory.createForClass(DeliveryPricingRule);
// Keep index names/keys in sync with delivery-index-manifest.ts (`deliverypricingrules`).
DeliveryPricingRuleSchema.index(
  { companyId: 1, zoneId: 1, vehicleClass: 1, active: 1 },
  { name: 'ix_deliverypricingrules_lookup' },
);
DeliveryPricingRuleSchema.index({ activeFrom: 1, activeTo: 1 }, { name: 'ix_deliverypricingrules_active_window' });
