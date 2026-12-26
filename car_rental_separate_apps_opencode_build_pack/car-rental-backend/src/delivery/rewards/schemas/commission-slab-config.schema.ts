import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CommissionSlabConfigDocument = HydratedDocument<CommissionSlabConfig>;

export interface CommissionSlabTierRecord {
  fromRide: number;
  toRide: number | null;
  rateBps: number;
}

/** Versioned, effective-dated commission slab config (collection `commission_slab_configs`). */
@Schema({ timestamps: true, collection: 'commission_slab_configs' })
export class CommissionSlabConfig {
  @Prop({ required: true }) configId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, min: 1 }) version: number;
  @Prop({
    required: true,
    enum: ['marginal_per_ride', 'whole_day_retroactive'],
    default: 'marginal_per_ride',
  })
  mode: string;
  @Prop({ type: [Object], required: true, default: [] })
  slabs: CommissionSlabTierRecord[];
  @Prop({ required: true, type: Date }) effectiveFrom: Date;
  @Prop({ type: Date }) effectiveTo?: Date;
  @Prop({ default: true }) active: boolean;
  @Prop() notes?: string;
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
}

export const CommissionSlabConfigSchema = SchemaFactory.createForClass(CommissionSlabConfig);

CommissionSlabConfigSchema.index(
  { companyId: 1, version: 1 },
  { unique: true, name: 'ux_commission_slab_configs_company_version' },
);
CommissionSlabConfigSchema.index(
  { companyId: 1, active: 1, effectiveFrom: -1 },
  { name: 'ix_commission_slab_configs_active' },
);
