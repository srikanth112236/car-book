import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RiderComplianceStateDocument = HydratedDocument<RiderComplianceState>;

/**
 * Rider compliance state (Phase 2.3 schema; Phase 3.2 balances; Phase 3.4
 * rolling online ratio, policy overrides, cooldown).
 *
 * One row per (companyId, riderId):
 * - paymentPolicy is the effective policy exposed by DTOs (`standard` = FULL,
 *   `online_only` = ONLINE_ONLY); rollingPaymentPolicy is the underlying 40%
 *   rolling rule result so admin overrides can be cleared back to it.
 * - materialized ledger balances live on payablePaise/duesPaise/signedBalancePaise
 *   (updated atomically by MobilityLedgerService).
 * - slabOverrideRateBps / onlineOnlyOverride / cooldownUntil feed the shared
 *   dispatch eligibility gate at offer and accept time and lock the completion
 *   commission rate to the overridden slab.
 *
 * Index names/keys MUST match `src/rides/schemas/rides-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'rider_compliance_states' })
export class RiderComplianceState {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true, enum: ['standard', 'online_only'], default: 'standard' }) paymentPolicy: string;
  /** Underlying rolling 40% rule policy before admin overrides (standard|online_only). */
  @Prop({ enum: ['standard', 'online_only'], default: 'standard' }) rollingPaymentPolicy: string;
  @Prop({ default: 0, min: 0, max: 100 }) onlineSharePct: number;
  @Prop({ default: 0, min: 0 }) rollingWindowRides: number;
  /** Newest-first payment modes sampled for the rolling window (window config bounded). */
  @Prop({ type: [String], default: [] }) recentPaymentModes: string[];
  @Prop() policyReason?: string;
  @Prop({ type: Date }) policyEvaluatedAt?: Date;
  @Prop({ default: 0, min: 0 }) duesPaise: number;
  @Prop({ default: 0, min: 0 }) payablePaise: number;
  /** Signed materialized balance: positive = payable, negative = dues. */
  @Prop({ default: 0 }) signedBalancePaise: number;
  @Prop({ type: Object, default: {} }) duesCaps: Record<string, any>;
  @Prop({ min: 0, max: 10000 }) slabOverrideRateBps?: number;
  @Prop({ default: false }) onlineOnlyOverride: boolean;
  @Prop({ type: Date }) overrideAppliedAt?: Date;
  @Prop({ type: Date }) overrideClearedAt?: Date;
  @Prop() overrideReason?: string;
  @Prop() overrideAppliedBy?: string;
  @Prop({ type: Date }) cooldownUntil?: Date;
  @Prop({ type: Date }) cooldownStartedAt?: Date;
  @Prop() cooldownReason?: string;
  @Prop({ default: false }) blocked: boolean;
  @Prop() blockReason?: string;
  @Prop() updatedBy?: string;
  @Prop() reason?: string;
  @Prop({ default: 0, min: 0 }) version: number;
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
