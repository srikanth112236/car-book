import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  RIDE_ADVANCE_REPAYMENT_METHODS,
  RIDE_ADVANCE_STATUSES,
} from '../ride-advance.rules';

export type RiderAdvanceDocument = HydratedDocument<RiderAdvance>;

/**
 * Captain earnings-linked advance (P2.3, collection `rider_advances`).
 *
 * One row covers the offer, explicit consent snapshot, disbursement,
 * installment repayment schedule, outstanding balance and repayment history.
 * `open` stays true while the row is offered/active/overdue so the unique
 * partial index `(companyId, riderId, open)` allows at most one open advance
 * per captain; terminal rows unset/set it false for history listing.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`rider_advances`).
 */
@Schema({ timestamps: true, collection: 'rider_advances' })
export class RiderAdvance {
  @Prop({ required: true }) advanceId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;

  @Prop({ required: true, enum: RIDE_ADVANCE_STATUSES, default: 'offered' })
  status: string;
  @Prop({ default: true }) open: boolean;
  @Prop({ default: 'INR' }) currency: string;

  @Prop({ required: true, min: 1 }) principalPaise: number;
  @Prop({ required: true, min: 0 }) feeBps: number;
  @Prop({ required: true, min: 0 }) feePaise: number;
  @Prop({ required: true, min: 1 }) totalRepayablePaise: number;
  @Prop({ default: 0, min: 0 }) repaidPaise: number;
  @Prop({ required: true, min: 0 }) outstandingPaise: number;
  @Prop({ required: true, min: 1 }) installmentCount: number;
  @Prop({ required: true, min: 1 }) intervalDays: number;
  @Prop({ required: true, enum: RIDE_ADVANCE_REPAYMENT_METHODS, default: 'payout_deduction' })
  repaymentMethod: string;

  @Prop({ required: true, type: Date }) expiresAt: Date;
  @Prop({ type: Date }) acceptedAt?: Date;
  @Prop({ type: Date }) repaidAt?: Date;
  @Prop({ type: Date }) expiredAt?: Date;
  @Prop({ type: Date }) nextInstallmentDueAt?: Date;

  @Prop({ type: [Object], default: [] }) installments: Record<string, any>[];
  @Prop({ type: [Object], default: [] }) repayments: Record<string, any>[];
  @Prop({ type: Object, default: {} }) consent: Record<string, any>;
  @Prop({ type: [Object], default: [] }) disclosures: Record<string, any>[];
  @Prop({ type: Object, default: {} }) eligibilitySnapshot: Record<string, any>;

  @Prop() provider?: string;
  @Prop() providerReference?: string;
  @Prop() disbursementStatus?: string;
  @Prop({ type: Object }) mandate?: Record<string, any>;
  @Prop({ default: false }) live: boolean;
  @Prop({ default: false }) devMode: boolean;
  @Prop() disclosure?: string;
  @Prop({ type: Object, default: {} }) ledgerEntryIds: Record<string, any>;

  // Short-lived atomic claim lock so concurrent accepts cannot double-disburse.
  @Prop() acceptLockToken?: string;
  @Prop({ type: Date }) acceptLockExpiresAt?: Date;

  @Prop({ default: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RiderAdvanceSchema = SchemaFactory.createForClass(RiderAdvance);

// Keep index names/keys in sync with rides-index-manifest.ts (`rider_advances`).
RiderAdvanceSchema.index(
  { advanceId: 1 },
  { unique: true, name: 'ux_rider_advances_advance_id' },
);
RiderAdvanceSchema.index(
  { companyId: 1, riderId: 1, open: 1 },
  {
    unique: true,
    name: 'ux_rider_advances_company_rider_open',
    partialFilterExpression: { open: true },
  },
);
RiderAdvanceSchema.index(
  { companyId: 1, riderId: 1, createdAt: -1 },
  { name: 'ix_rider_advances_company_rider_created' },
);
RiderAdvanceSchema.index(
  { companyId: 1, status: 1, nextInstallmentDueAt: 1 },
  { name: 'ix_rider_advances_company_status_due' },
);
