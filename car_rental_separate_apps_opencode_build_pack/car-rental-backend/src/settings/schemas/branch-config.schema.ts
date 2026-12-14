import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type BranchConfigDocument = HydratedDocument<BranchConfig>;

/**
 * Branch-level overrides. Missing fields inherit from the parent branch chain
 * and then from CompanySettings. Effective values are resolved server-side.
 */
@Schema({ timestamps: true, collection: 'branchconfigs' })
export class BranchConfig {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) branchId: string;

  // Identity / tax
  @Prop() legalName?: string;
  @Prop() gstin?: string;
  @Prop() stateCode?: string;
  @Prop() taxRate?: number;
  @Prop() gstEnabled?: boolean;
  @Prop() taxInclusive?: boolean;

  // Operations
  @Prop() timezone?: string;
  @Prop() openTime?: string;
  @Prop() closeTime?: string;
  @Prop({ type: [Number], default: undefined }) weeklyOff?: number[];
  @Prop() turnaroundMinutes?: number;
  @Prop() maxTripsPerDriverPerDay?: number;
  @Prop() maxDutyHours?: number;

  // Classes / compliance
  @Prop({ type: [String], default: undefined }) allowedAssetClasses?: string[];
  @Prop() enforceCarCompliance?: boolean;
  @Prop() enforceNonCarCompliance?: boolean;
  @Prop() complianceOverrideReason?: string;
  @Prop() noShowPenaltyPercent?: number;
  @Prop() noShowFeeINR?: number;
  @Prop() overbookingCap?: number;

  // Finance
  @Prop() invoicePrefix?: string;
  @Prop() currency?: string;
  @Prop() locale?: string;
  @Prop({ type: Object, default: undefined }) defaultRateCardIds?: Record<string, string>;

  // Per-branch feature overrides (S6): merged by QuotaService.resolveFeature
  // between tenant overrides and the plan matrix.
  @Prop({ type: Object, default: undefined }) featureOverrides?: Record<string, boolean>;
}

export const BranchConfigSchema = SchemaFactory.createForClass(BranchConfig);
BranchConfigSchema.index({ companyId: 1, branchId: 1 }, { unique: true });
