import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ExpenseDocument = HydratedDocument<Expense>;

export const EXPENSE_CATEGORIES = [
  'vehicle_servicing',
  'fuel_tolls',
  'fastag',
  'insurance',
  'hub_rent',
  'marketing',
  'vendor',
  'tyres',
  'breakdown',
] as const;

export const EXPENSE_STATUSES = ['Approved', 'Pending Audit', 'Reimbursed', 'Declined'] as const;

@Schema({ timestamps: true })
export class Expense {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ index: true })
  branchId?: string;

  @Prop({ required: true, index: true })
  expenseRef: string;

  @Prop()
  vehicleId?: string;

  @Prop()
  vehiclePlate?: string;

  @Prop({ required: true })
  title: string;

  @Prop({ required: true, enum: EXPENSE_CATEGORIES })
  category: string;

  @Prop({ required: true, min: 0 })
  amount: number;

  @Prop({ default: 'upi', enum: ['card', 'upi', 'netbanking', 'cash'] })
  paymentMode: string;

  @Prop()
  vendorName?: string;

  @Prop()
  invoiceRef?: string;

  @Prop({ default: 'Pending Audit', enum: EXPENSE_STATUSES })
  status: string;

  @Prop({ default: Date.now })
  date: Date;

  @Prop()
  notes?: string;

  @Prop()
  loggedByStaff?: string;

  @Prop()
  city?: string;

  @Prop()
  createdBy?: string;

  @Prop()
  decidedBy?: string;

  @Prop()
  decidedAt?: Date;

  @Prop()
  decisionReason?: string;

  @Prop()
  overrideReason?: string;
}

export const ExpenseSchema = SchemaFactory.createForClass(Expense);
ExpenseSchema.set('strict', 'throw');
ExpenseSchema.index({ companyId: 1, expenseRef: 1 }, { unique: true });
ExpenseSchema.index({ companyId: 1, date: -1 });
ExpenseSchema.index({ companyId: 1, vehicleId: 1, date: -1 });
ExpenseSchema.index({ companyId: 1, category: 1 });
