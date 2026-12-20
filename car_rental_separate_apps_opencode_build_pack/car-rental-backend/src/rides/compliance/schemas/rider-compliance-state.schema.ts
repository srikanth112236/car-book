import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RiderComplianceStateDocument = HydratedDocument<RiderComplianceState>;

/**
 * Rider compliance state (Phase 2.3, collection `rider_compliance_states`).
 * One row per (companyId, riderId): payment policy (`standard` | `online_only`),
 * rolling online share, dues, optional audited overrides. Read by dispatch
 * eligibility (ONLINE_ONLY cash block, dues caps). Index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'rider_compliance_states' })
export class RiderComplianceState {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true, enum: ['standard', 'online_only'], default: 'standard' }) paymentPolicy: string;
  @Prop({ default: 0, min: 0, max: 100 }) onlineSharePct: number;
  @Prop({ default: 0, min: 0 }) rollingWindowRides: number;
  @Prop({ default: 0, min: 0 }) duesPaise: number;
  @Prop({ default: 0, min: 0 }) payablePaise: number;
  /** Signed materialized balance: positive = payable, negative = dues. */
  @Prop({ default: 0 }) signedBalancePaise: number;
  @Prop({ type: Object, default: {} }) duesCaps: Record<string, any>;
  @Prop({ min: 0, max: 10000 }) slabOverrideRateBps?: number;
  @Prop({ default: false }) onlineOnlyOverride: boolean;
  @Prop({ default: false }) blocked: boolean;
  @Prop() blockReason?: string;
  @Prop({ type: Date }) overrideClearedAt?: Date;
  @Prop() updatedBy?: string;
  @Prop() reason?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RiderComplianceStateSchema = SchemaFactory.createForClass(RiderComplianceState);

// Keep index names/keys in sync with rides-index-manifest.ts (`rider_compliance_states`).
RiderComplianceStateSchema.index(
  { companyId: 1, riderId: 1 },
  { unique: true, name: 'ux_rider_compliance_states_company_rider' },
);
RiderComplianceStateSchema.index(
  { companyId: 1, paymentPolicy: 1 },
  { name: 'ix_rider_compliance_states_company_policy' },
);
RiderComplianceStateSchema.index(
  { companyId: 1, updatedAt: -1 },
  { name: 'ix_rider_compliance_states_company_updated' },
);
