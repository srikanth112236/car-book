import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CustomerCashbackWalletDocument = HydratedDocument<CustomerCashbackWallet>;

/**
 * Customer monthly cashback wallet (collection `customer_cashback_wallets`).
 * One wallet per customer per IST month; installments are applied server-side
 * on up to maxRides subsequent rides.
 */
@Schema({ timestamps: true, collection: 'customer_cashback_wallets' })
export class CustomerCashbackWallet {
  @Prop({ required: true }) walletId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) customerId: string;
  @Prop({ required: true }) monthKey: string;
  @Prop() sourceRuleId?: string;
  @Prop() tierCode?: string;
  @Prop() grantId?: string;
  @Prop({ default: false }) passActive: boolean;
  @Prop({ default: 5, min: 1 }) maxRides: number;
  @Prop({ default: 0, min: 0 }) totalCashbackPaise: number;
  @Prop({ type: [Number], default: [] }) installmentsPaise: number[];
  @Prop({ default: 0, min: 0 }) ridesRemaining: number;
  @Prop({ default: 0, min: 0 }) usedPaise: number;
  @Prop({ default: 0, min: 0 }) settledPaise: number;
  @Prop({ type: [Object], default: [] }) redemptions: Record<string, any>[];
  @Prop({
    required: true,
    enum: ['locked', 'active', 'exhausted', 'settled', 'expired'],
    default: 'locked',
  })
  status: string;
  @Prop({ type: Date }) unlockedAt?: Date;
  @Prop({ type: Date }) expiresAt?: Date;
  @Prop({ type: Date }) settledAt?: Date;
  @Prop() note?: string;
  @Prop({ default: 0, min: 0 }) version: number;
}

export const CustomerCashbackWalletSchema =
  SchemaFactory.createForClass(CustomerCashbackWallet);

CustomerCashbackWalletSchema.index(
  { companyId: 1, customerId: 1, monthKey: 1 },
  { unique: true, name: 'ux_customer_cashback_wallets_month' },
);
CustomerCashbackWalletSchema.index(
  { companyId: 1, customerId: 1, status: 1 },
  { name: 'ix_customer_cashback_wallets_customer_status' },
);
