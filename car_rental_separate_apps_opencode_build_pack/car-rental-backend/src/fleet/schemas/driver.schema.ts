import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { fieldEncryptionPlugin } from '../../common/security/field-encryption';

export type DriverDocument = HydratedDocument<Driver>;

@Schema({ timestamps: true })
export class Driver {
  @Prop({ required: true, index: true }) companyId: string;
  /** Explicit link to the login account. E-mail/phone are fallbacks for legacy rows. */
  @Prop({ index: true }) userId?: string;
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
  @Prop() licenseClass?: string;
  @Prop() licenseExpiry?: Date;
  @Prop() badgeNumber?: string;
  @Prop() badgeExpiry?: Date;
  @Prop() medicalExpiry?: Date;
  @Prop() policeVerificationExpiry?: Date;
  @Prop({ type: [String], default: [] }) assetClasses?: string[];
  @Prop({ type: [Object], default: [] }) operatorCertifications?: any[];
  @Prop({ type: Object, default: {} }) compliance?: Record<string, any>;
  @Prop({ default: 0 }) drivingExperienceYears?: number;
  @Prop() assignedVehicleId?: string;
  @Prop({ default: 'Day Shift' }) preferredShift?: string;
  @Prop() shiftStart?: string;
  @Prop() shiftEnd?: string;
  @Prop() dutyStartedAt?: Date;
  @Prop() dutyEndedAt?: Date;
  @Prop({ default: 10, min: 1, max: 24 }) maxDutyHours?: number;

  @Prop() aadhaarNumber?: string;
  @Prop({ default: 'Cleared ✓' }) policeVerificationStatus?: string;
  @Prop() policeVerificationRef?: string;
  @Prop({ default: 'Passed' }) backgroundCheckStatus?: string;
  @Prop({ default: 'approved', enum: ['pending', 'approved', 'rejected'] })
  documentReviewStatus?: string;
  @Prop() documentReviewNote?: string;
  @Prop() documentReviewedBy?: string;
  @Prop() documentReviewedAt?: Date;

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
DriverSchema.plugin(fieldEncryptionPlugin);
DriverSchema.index({ companyId: 1, phone: 1 }, { unique: true });
DriverSchema.index({ companyId: 1, branchId: 1, status: 1 });
DriverSchema.index({ companyId: 1, branchIds: 1, status: 1 });

