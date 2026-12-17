import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ServiceOfferingDocument = HydratedDocument<ServiceOffering>;

/**
 * Tenant service catalogue: one row per rental model the tenant can sell.
 *
 * P1 stores the 10 built-in models per tenant. `rentalModel` stays a plain
 * string so tenant-defined models (P5) can be added without a schema change.
 */
@Schema({ timestamps: true, collection: 'serviceofferings' })
export class ServiceOffering {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) rentalModel: string;
  @Prop({ required: true }) label: string;
  @Prop() hint?: string;
  /** True for tenant-defined services (built-in rows omit/false). */
  @Prop({ default: false }) custom: boolean;
  @Prop({ default: 'custom' }) mode: string;
  @Prop({ default: false }) enabled: boolean;
  /** Empty array = available at every branch. */
  @Prop({ type: [String], default: [] }) branchIds: string[];
  @Prop({ type: [String], default: [] }) assetClasses: string[];
  @Prop({ type: [String], default: [] }) tripTypes: string[];
  @Prop({ type: Object, default: {} }) defaults: Record<string, any>;
  @Prop({ type: [Object], default: [] }) customFields: Array<Record<string, any>>;
  @Prop({ default: 0 }) sortOrder: number;
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
}

export const ServiceOfferingSchema = SchemaFactory.createForClass(ServiceOffering);
ServiceOfferingSchema.index({ companyId: 1, rentalModel: 1 }, { unique: true });
