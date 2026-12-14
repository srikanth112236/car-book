import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SuperadminTeamDocument = HydratedDocument<SuperadminTeam>;

@Schema({ timestamps: true })
export class SuperadminTeam {
  @Prop({ required: true }) name: string;
  @Prop({ required: true, unique: true, lowercase: true, trim: true }) email: string;
  @Prop({ required: true, enum: ['SUPERADMIN', 'SUPPORT_ENGINEER', 'BILLING_MANAGER', 'SALES_PARTNER'] })
  role: string;

  @Prop({ default: 'percentage', enum: ['percentage', 'flat'] })
  commissionType: string;

  @Prop({ default: 10 })
  commissionValue: number; // e.g. 10% or ₹500/mo

  @Prop({ type: [String], default: [] })
  referredTenantIds: string[]; // List of tenant Mongo IDs referred by this person

  @Prop({ type: [String], default: [] })
  assignedTenantIds: string[]; // Support engineers: tenants whose tickets they may access

  @Prop({ default: 'active', enum: ['active', 'inactive'] })
  status: string;

  @Prop() phone?: string;
  @Prop({ default: 'pending', enum: ['pending', 'verified', 'rejected'] }) kycStatus?: string;
  @Prop() kycDocumentRef?: string;
  @Prop() kycSubmittedAt?: Date;
  @Prop() kycVerifiedAt?: Date;
  @Prop() kycVerifiedBy?: string;
  @Prop({ default: 90, min: 0 }) clawbackDays?: number;
  @Prop() payoutMethod?: string;
  @Prop() payoutDetails?: string;
  @Prop() payoutBankAccount?: string;
  @Prop() payoutUpiId?: string;
  @Prop() payoutAccountName?: string;
  @Prop() payoutIfsc?: string;
  @Prop({ default: 'bronze', enum: ['bronze', 'silver', 'gold', 'platinum'] }) partnerTier?: string;
  @Prop({ default: 0 }) clawbackTotal?: number;
  @Prop({
    type: [
      {
        amount: Number,
        reason: String,
        referralTenantId: String,
        recordedBy: String,
        recordedAt: Date,
      },
    ],
    default: [],
  })
  clawbackRecords?: Record<string, any>[];

  @Prop({ uppercase: true, trim: true })
  promoCode?: string;
}

export const SuperadminTeamSchema = SchemaFactory.createForClass(SuperadminTeam);
