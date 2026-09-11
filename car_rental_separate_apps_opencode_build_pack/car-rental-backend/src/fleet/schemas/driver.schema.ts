import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DriverDocument = HydratedDocument<Driver>;

@Schema({ timestamps: true })
export class Driver {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ type: [String], default: [] }) branchIds: string[];
  @Prop() branchId?: string;
  @Prop() city?: string;
  @Prop() location?: string;
  @Prop() hub?: string;

  @Prop({ required: true }) name: string;
  @Prop({ required: true }) phone: string;
  @Prop() email?: string;
  @Prop() dob?: string;
  @Prop() gender?: string;
  @Prop() address?: string;
  @Prop() photo?: string;

  @Prop() emergencyContactName?: string;
  @Prop() emergencyContactPhone?: string;

  @Prop() licenseNumber?: string;
  @Prop() licenseType?: string;
  @Prop() licenseExpiry?: Date;
  @Prop({ default: 0 }) drivingExperienceYears?: number;
  @Prop({ default: 'Day Shift' }) preferredShift?: string;

  @Prop() aadhaarNumber?: string;
  @Prop({ default: 'Cleared ✓' }) policeVerificationStatus?: string;
  @Prop() policeVerificationRef?: string;
  @Prop({ default: 'Passed' }) backgroundCheckStatus?: string;

  @Prop({ default: 'Available', enum: ['Available', 'Assigned', 'On Duty', 'Off Duty', 'On Leave', 'Leave', 'Inactive', 'deleted'] })
  status: string;

  @Prop({ default: true }) availability?: boolean;
  @Prop({ default: 5.0 }) rating?: number;

  @Prop() payStructure?: string;
  @Prop({ default: 0 }) baseSalary?: number;
  @Prop({ default: 0 }) hourlyRate?: number;
  @Prop() bankAccountNumber?: string;
  @Prop() ifscCode?: string;

  @Prop() notes?: string;
  @Prop() temporaryPassword?: string;
  @Prop() username?: string;
  @Prop({ type: [Object], default: [] }) documents?: any[];
  @Prop() licenseDocUrl?: string;
  @Prop() aadhaarDocUrl?: string;
  @Prop() pccDocUrl?: string;
  @Prop() badgeDocUrl?: string;
}

export const DriverSchema = SchemaFactory.createForClass(Driver);
DriverSchema.index({ companyId: 1, phone: 1 }, { unique: true });

