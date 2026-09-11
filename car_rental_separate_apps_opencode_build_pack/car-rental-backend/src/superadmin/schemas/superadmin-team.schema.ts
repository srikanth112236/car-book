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

  @Prop({ default: 'active', enum: ['active', 'inactive'] })
  status: string;

  @Prop() phone?: string;

  @Prop({ uppercase: true, trim: true })
  promoCode?: string;
}

export const SuperadminTeamSchema = SchemaFactory.createForClass(SuperadminTeam);
