import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DriverPayrollDocument = HydratedDocument<DriverPayroll>;

/**
 * Server-side monthly driver payroll ledger.
 * Driver earnings are never derived from browser storage.
 */
@Schema({ timestamps: true, collection: 'driverpayrolls' })
export class DriverPayroll {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) driverId: string;
  /** Calendar month in YYYY-MM format. */
  @Prop({ required: true, index: true }) month: string;

  @Prop({ default: 0, min: 0 }) baseSalary: number;
  @Prop({ default: 0, min: 0 }) hourlyRate: number;
  @Prop({ default: 0, min: 0 }) tripHours: number;
  @Prop({ default: 0, min: 0 }) tripPay: number;
  @Prop({ default: 0, min: 0 }) allowances: number;
  @Prop({ default: 0, min: 0 }) overtimeHours: number;
  @Prop({ default: 0, min: 0 }) overtimeRate: number;
  @Prop({ default: 0, min: 0 }) overtimePay: number;
  @Prop({ default: 0, min: 0 }) bonus: number;
  @Prop({ default: 0, min: 0 }) deductions: number;
  @Prop({ default: 0, min: 0 }) netPay: number;

  @Prop({
    default: 'pending',
    enum: ['draft', 'pending', 'approved', 'paid', 'cancelled'],
    index: true,
  })
  status: string;

  @Prop() paidAt?: Date;
  @Prop() approvedAt?: Date;
  @Prop() reference?: string;
  @Prop() notes?: string;
  @Prop() generatedBy?: string;
  @Prop() approvedBy?: string;
  @Prop() paidBy?: string;
  @Prop({ default: 'not_started', enum: ['not_started', 'processing', 'paid', 'failed'] })
  payoutStatus?: string;
  @Prop() payoutProvider?: string;
  @Prop() payoutReference?: string;
  @Prop() payoutInitiatedAt?: Date;
  @Prop() payoutCompletedAt?: Date;
  @Prop() payoutError?: string;
}

export const DriverPayrollSchema = SchemaFactory.createForClass(DriverPayroll);
DriverPayrollSchema.index({ companyId: 1, driverId: 1, month: 1 }, { unique: true });
DriverPayrollSchema.index({ companyId: 1, month: 1, status: 1 });
