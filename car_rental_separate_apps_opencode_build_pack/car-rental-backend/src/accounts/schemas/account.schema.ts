import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AccountDocument = HydratedDocument<Account>;

/**
 * Owner-level roll-up above workspaces. One account can own several
 * businesses/workspaces; each workspace keeps its own hard tenant boundary.
 */
@Schema({ timestamps: true, collection: 'accounts' })
export class Account {
  @Prop({ required: true, unique: true, index: true })
  accountId: string;

  @Prop({ required: true, index: true })
  ownerUserId: string;

  @Prop({ required: true })
  name: string;

  @Prop({ lowercase: true, trim: true })
  billingEmail?: string;

  @Prop() billingContactName?: string;
  @Prop() billingContactPhone?: string;
  @Prop() billingAddress?: string;
  @Prop({ uppercase: true, trim: true }) gstin?: string;
  @Prop({ default: 'INR' }) currency?: string;
  @Prop({ default: 'monthly', enum: ['monthly', 'quarterly', 'yearly', 'custom'] }) billingCycle?: string;

  @Prop({ default: 'active', enum: ['active', 'suspended', 'closed'] })
  status: string;
}

export const AccountSchema = SchemaFactory.createForClass(Account);
AccountSchema.index({ ownerUserId: 1, status: 1 });
